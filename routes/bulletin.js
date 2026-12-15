// Aushänge (Schwarzes Brett) — der Weg der Betreuung zu ALLEN Eltern auf einmal.
//
//   * Schreiben darf, wer das Recht hat (rechte.js, darfAushang). Lesen alle; ein Aushang „nur fürs Team"
//     erreicht Eltern nicht — weder in der Liste noch als Meldung noch im Zähler.
//   * Art 'krankheit': Hinweis auf eine Erkrankung in der Gruppe. Ohne Namen — das Formular bietet dafür
//     gar kein Feld an, der Text nennt nur die Krankheit.
//   * Lesestand: Wer das Brett öffnet, hat gesehen (bulletin_gelesen.gelesen_am). Verlangt der Aushang eine
//     Bestätigung, tippt ein Elternteil „Zur Kenntnis genommen" (bestaetigt_am). Gezählt wird je FAMILIE:
//     Hat ein Elternteil gelesen, weiß es die Familie. Ein inhaltlich geänderter Aushang gilt wieder als
//     ungelesen — nur was NACH der letzten Änderung gelesen wurde, zählt.
//   * Wer nur hineinschaut und speichert, löst nichts aus: Zähler und Lesestand hängen an `updated_at`,
//     deshalb wird bei Gleichstand gar nicht erst geschrieben.
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { broadcast } = require('../sse');
const push = require('../push');
const { logAudit } = require('../audit');
const { berlinHeute, istDatum } = require('../zeit');
const rechte = require('../rechte');

const router = express.Router();
const JETZT = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const ARTEN = ['info', 'krankheit'];

const darfSchreiben = rechte.nur(rechte.darfAushang);

function getSeenAt(db, userId, topic) {
  const row = db.prepare('SELECT seen_at FROM user_seen WHERE user_id = ? AND topic = ?').get(userId, topic);
  return row ? row.seen_at : '2000-01-01 00:00:00';
}

// Wen ein Aushang erreicht: alle — oder nur das Team.
const empfaenger = (db, entry) => (entry.nur_team ? rechte.teamIds(db) : rechte.alleIds(db, 'aushang'));
// Lesestand und Bestätigung zählen FAMILIEN — also deren Eltern. Wer nur Bezugsperson ist, liest mit, ohne gezählt zu werden.
const elternFamilie = (db, user) => rechte.elternFamilien(db, user)[0] || null;

// Abgelaufene Aushänge entfernen. ORTSZEIT, nicht `toISOString()`: Das wäre das UTC-Datum, und zwischen
// Mitternacht und zwei Uhr (Sommerzeit) ist das noch der Vortag.
function cleanExpired(db) {
  const today = berlinHeute();
  const ab = db.prepare("SELECT id, title FROM bulletin_entries WHERE auto_delete_date IS NOT NULL AND auto_delete_date != '' AND auto_delete_date < ?").all(today);
  if (!ab.length) return;
  db.prepare("DELETE FROM bulletin_entries WHERE auto_delete_date IS NOT NULL AND auto_delete_date != '' AND auto_delete_date < ?").run(today);
  require('../reste').nachLoeschen(db, 'bulletin_entries');
  // Welche jetzt ablaufen, steht im Protokoll — sonst verschwänden sie spurlos
  logAudit(db, { userId: null, username: 'System', action: 'bulletin_ablauf',
    details: `${ab.length} ${ab.length === 1 ? 'Aushang' : 'Aushänge'} nach Ablauf entfernt: ` + ab.map(a => `„${a.title}"`).join(', ') });
}

const MIT_AUTOR = `SELECT b.*, COALESCE(u.name, 'Gelöschtes Konto') AS author_name, u.id AS author_id
  FROM bulletin_entries b LEFT JOIN users u ON b.created_by = u.id`;
const einer = (db, id) => db.prepare(`${MIT_AUTOR} WHERE b.id = ?`).get(id);

/**
 * Lesestand eines Aushangs je Familie — für das Team.
 * { familien, gelesen, bestaetigt, offen: [Namen der Familien, die noch fehlen] }
 * „Fehlt" heißt: nicht bestätigt, wenn eine Bestätigung verlangt ist — sonst: nicht gesehen.
 */
function lesestand(db, entry, familien) {
  const zeilen = db.prepare(`SELECT u.familie_id AS fid,
      MAX(CASE WHEN g.gelesen_am >= ? THEN 1 ELSE 0 END) AS gelesen,
      MAX(CASE WHEN g.bestaetigt_am >= ? THEN 1 ELSE 0 END) AS bestaetigt
    FROM bulletin_gelesen g JOIN users u ON u.id = g.user_id
    WHERE g.entry_id = ? AND u.role = 'eltern' AND COALESCE(u.active, 1) = 1 GROUP BY u.familie_id`).all(entry.updated_at, entry.updated_at, entry.id);
  const je = new Map(zeilen.map(z => [z.fid, z]));
  let gelesen = 0, bestaetigt = 0; const offen = [];
  for (const f of familien) {
    const z = je.get(f.id) || { gelesen: 0, bestaetigt: 0 };
    if (z.gelesen || z.bestaetigt) gelesen++;
    if (z.bestaetigt) bestaetigt++;
    if (entry.bestaetigen ? !z.bestaetigt : !(z.gelesen || z.bestaetigt)) offen.push(f.name);
  }
  return { familien: familien.length, gelesen, bestaetigt, offen };
}

/** Hat die Familie dieses Elternteils den Aushang (in seiner heutigen Fassung) bestätigt — und wer? */
function bestaetigungDerFamilie(db, entry, user) {
  const fid = elternFamilie(db, user);
  if (!fid) return null;
  const z = db.prepare(`SELECT u.name, g.bestaetigt_am FROM bulletin_gelesen g JOIN users u ON u.id = g.user_id
    WHERE g.entry_id = ? AND u.familie_id = ? AND g.bestaetigt_am >= ? ORDER BY g.bestaetigt_am LIMIT 1`).get(entry.id, fid, entry.updated_at);
  return z ? { von: z.name, am: z.bestaetigt_am } : null;
}

// Alle Aushänge, die dieses Konto sehen darf
router.get('/', authenticate, (req, res) => {
  const db = getDb();
  cleanExpired(db);
  const team = rechte.istTeam(req.user);
  const entries = db.prepare(`${MIT_AUTOR} ${team ? '' : 'WHERE COALESCE(b.nur_team, 0) = 0'} ORDER BY b.created_at DESC`).all();

  const uid = req.user.id;
  const since = getSeenAt(db, uid, 'bulletin');
  const familien = team ? rechte.familienMitKonto(db) : null;
  const darfBestaetigen = !team && !!elternFamilie(db, req.user);
  for (const e of entries) {
    e.is_unread = e.updated_at > since && (e.updated_by ?? e.created_by) !== uid;
    if (team) { if (!e.nur_team) e.lesestand = lesestand(db, e, familien); }
    else if (e.bestaetigen) {
      e.bestaetigt = bestaetigungDerFamilie(db, e, req.user);
      e.darf_bestaetigen = darfBestaetigen;   // nur Eltern — Bezugspersonen sehen den Knopf nicht
    }
  }
  res.json({ entries });
});

// „Gesehen": Das Brett wurde geöffnet. EIN Aufruf für beides, was daran hängt:
//   * der persönliche Zähler am Menü fällt (user_seen) — für jedes Konto;
//   * bei Eltern gilt jeder sichtbare Aushang als gelesen (der Lesestand zählt Familien; das Team
//     erzeugt keine Lesevermerke).
router.post('/gelesen', authenticate, (req, res) => {
  const db = getDb();
  db.prepare(`INSERT INTO user_seen (user_id, topic, seen_at) VALUES (?, 'bulletin', ${JETZT})
    ON CONFLICT(user_id, topic) DO UPDATE SET seen_at = ${JETZT}`).run(req.user.id);
  if (!rechte.istEltern(req.user) || !elternFamilie(db, req.user)) return res.json({ success: true });
  const ids = db.prepare('SELECT id FROM bulletin_entries WHERE COALESCE(nur_team, 0) = 0').all().map(r => r.id);
  const merken = db.prepare(`INSERT INTO bulletin_gelesen (entry_id, user_id, gelesen_am) VALUES (?, ?, ${JETZT})
    ON CONFLICT(entry_id, user_id) DO UPDATE SET gelesen_am = ${JETZT}`);
  for (const id of ids) merken.run(id, req.user.id);
  if (ids.length) broadcast('bulletin-gelesen', req.headers['x-tab-id']);
  res.json({ success: true });
});

// „Zur Kenntnis genommen" — nur Eltern, nur bei Aushängen, die das verlangen.
router.post('/:id/bestaetigen', authenticate, (req, res) => {
  const db = getDb();
  if (!rechte.istEltern(req.user) || !elternFamilie(db, req.user)) return res.status(403).json({ error: 'Bestätigen können nur Eltern.' });
  const entry = db.prepare('SELECT * FROM bulletin_entries WHERE id = ? AND COALESCE(nur_team, 0) = 0').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Aushang nicht gefunden' });
  if (!entry.bestaetigen) return res.status(400).json({ error: 'Dieser Aushang braucht keine Bestätigung.' });
  db.prepare(`INSERT INTO bulletin_gelesen (entry_id, user_id, gelesen_am, bestaetigt_am) VALUES (?, ?, ${JETZT}, ${JETZT})
    ON CONFLICT(entry_id, user_id) DO UPDATE SET gelesen_am = ${JETZT}, bestaetigt_am = ${JETZT}`).run(entry.id, req.user.id);
  broadcast('bulletin-gelesen', req.headers['x-tab-id']);
  res.json({ success: true, bestaetigt: bestaetigungDerFamilie(db, entry, req.user) });
});

// Eingabe prüfen und vereinheitlichen. `alt` = bestehender Aushang beim Ändern (fehlendes Feld = unverändert).
function felder(body, alt) {
  const b = body || {};
  const wert = (k, vorgabe) => (b[k] !== undefined ? b[k] : (alt ? alt[k] : vorgabe));
  const title = String(wert('title', '') || '').trim();
  if (!title) return { fehler: 'Überschrift ist ein Pflichtfeld' };
  if (title.length > 200) return { fehler: 'Die Überschrift ist zu lang (höchstens 200 Zeichen).' };
  const text = String(wert('text', '') || '');
  if (text.length > 20000) return { fehler: 'Der Text ist zu lang (höchstens 20 000 Zeichen).' };
  const art = String(wert('art', 'info') || 'info');
  if (!ARTEN.includes(art)) return { fehler: 'Unbekannte Art des Aushangs.' };
  const event_date = wert('event_date', null) || null;
  const auto_delete_date = wert('auto_delete_date', null) || null;
  for (const [d, name] of [[event_date, 'Datum'], [auto_delete_date, 'Ablaufdatum']]) {
    if (d && !istDatum(d)) return { fehler: `${name}: erwartet ein gültiges Datum.` };
  }
  const nur_team = wert('nur_team', 0) ? 1 : 0;
  // Eine Bestätigung der Eltern zu verlangen ergibt nur Sinn, wenn Eltern den Aushang sehen.
  const bestaetigen = (wert('bestaetigen', 0) && !nur_team) ? 1 : 0;
  return { title, text, art, event_date, auto_delete_date, nur_team, bestaetigen };
}

// Aushang anlegen
router.post('/', authenticate, darfSchreiben, (req, res) => {
  const db = getDb();
  const f = felder(req.body, null);
  if (f.fehler) return res.status(400).json({ error: f.fehler });

  const result = db.prepare(`
    INSERT INTO bulletin_entries (created_by, updated_by, title, text, art, bestaetigen, nur_team, event_date, auto_delete_date, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${JETZT}, ${JETZT})
  `).run(req.user.id, req.user.id, f.title, f.text, f.art, f.bestaetigen, f.nur_team, f.event_date, f.auto_delete_date);
  const entry = einer(db, result.lastInsertRowid);

  broadcast('bulletin', req.headers['x-tab-id']);
  res.status(201).json({ entry });

  push.notifyUsers(db, empfaenger(db, entry), 'bulletin', {
    title: entry.art === 'krankheit' ? 'Hinweis: Erkrankung in der Gruppe' : (entry.nur_team ? 'Aushang fürs Team' : 'Neuer Aushang'),
    body: entry.title + (entry.bestaetigen ? ' — bitte bestätigen' : ''),
    url: '/#/bulletin',
    ziel: { art: 'aushang', id: entry.id },
  }, req.user.id);
});

// Aushang ändern
router.put('/:id', authenticate, darfSchreiben, (req, res) => {
  const db = getDb();
  const entry = db.prepare('SELECT * FROM bulletin_entries WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Aushang nicht gefunden' });
  const f = felder(req.body, entry);
  if (f.fehler) return res.status(400).json({ error: f.fehler });

  // NULL und "" gelten als dasselbe. Unverändert → nichts schreiben (siehe Kopf).
  const gleich = (a, b) => (a == null ? '' : String(a)) === (b == null ? '' : String(b));
  const FELDER = ['title', 'text', 'art', 'bestaetigen', 'nur_team', 'event_date', 'auto_delete_date'];
  if (FELDER.every(k => gleich(entry[k], f[k]))) return res.json({ entry: einer(db, entry.id), unchanged: true });

  // Nur eine Änderung am INHALT setzt den Lesestand zurück und meldet sich. Wer bloß das Ablaufdatum
  // verschiebt, soll nicht alle Familien noch einmal bestätigen lassen.
  const inhaltlich = ['title', 'text', 'art', 'bestaetigen', 'nur_team', 'event_date'].some(k => !gleich(entry[k], f[k]));
  db.prepare(`UPDATE bulletin_entries SET title = ?, text = ?, art = ?, bestaetigen = ?, nur_team = ?, event_date = ?, auto_delete_date = ?
    ${inhaltlich ? `, updated_at = ${JETZT}, updated_by = ?` : ''} WHERE id = ?`)
    .run(...[f.title, f.text, f.art, f.bestaetigen, f.nur_team, f.event_date, f.auto_delete_date, ...(inhaltlich ? [req.user.id] : []), entry.id]);
  const updated = einer(db, entry.id);

  broadcast('bulletin', req.headers['x-tab-id']);
  res.json({ entry: updated });
  if (!inhaltlich) return;

  push.notifyUsers(db, empfaenger(db, updated), 'bulletin', {
    title: 'Aushang geändert',
    body: updated.title + (updated.bestaetigen ? ' — bitte bestätigen' : ''),
    url: '/#/bulletin',
    ziel: { art: 'aushang', id: updated.id },
  }, req.user.id);
});

// Aushang löschen
router.delete('/:id', authenticate, darfSchreiben, (req, res) => {
  const db = getDb();
  const entry = db.prepare('SELECT * FROM bulletin_entries WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Aushang nicht gefunden' });

  db.prepare('DELETE FROM bulletin_entries WHERE id = ?').run(entry.id);
  require('../reste').nachLoeschen(db, 'bulletin_entries');
  logAudit(db, { userId: req.user.id, username: req.user.username, action: 'bulletin_delete',
    details: `Aushang gelöscht: „${entry.title}"`, ip: req.ip });
  broadcast('bulletin', req.headers['x-tab-id']);
  res.json({ success: true });
});

module.exports = router;
module.exports.lesestand = lesestand;
