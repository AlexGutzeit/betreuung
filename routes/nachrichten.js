// Nachrichten: EIN Faden je Familie, zwischen den Eltern dieser Familie und dem Team.
//
//   * Eltern sehen nur den Faden ihrer Familie. Einen Faden zwischen Familien gibt es nicht — wer allen
//     etwas sagen will, ist die Betreuung, und dafür gibt es den Aushang.
//   * Im Team liest und schreibt jeder (Leitung, Betreuer, Admin). So geht nichts verloren, wenn die
//     Leitung krank ist — und die Eltern schreiben „der Betreuung", nicht einer Person.
//   * Gelesen wird je Konto gemerkt (nachricht_gelesen): Der Zähler am Menü ist persönlich. Der Absender
//     sieht „gelesen", sobald auf der anderen Seite IRGENDJEMAND den Faden geöffnet hat.
//   * Eine eigene Nachricht lässt sich zurücknehmen, solange sie drüben niemand gelesen hat — danach
//     stünde die Antwort ohne Frage da. Die Leitung kann jede entfernen (Papierkorb-Vermerk im Faden).
//   * Der Text steht nie im Protokoll.
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { broadcast } = require('../sse');
const { logAudit } = require('../audit');
const push = require('../push');
const rechte = require('../rechte');
const b = require('../betreuung');

const router = express.Router();
const JETZT = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const SEITE = 60;   // Nachrichten je Abruf
const kurz = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

const gelesenBis = (db, userId, familieId) =>
  (db.prepare('SELECT gelesen_bis FROM nachricht_gelesen WHERE user_id = ? AND familie_id = ?').get(userId, familieId) || {}).gelesen_bis || '';

/** Ungelesene Nachrichten der ANDEREN Seite in einem Faden, für dieses Konto. */
function ungelesen(db, user, familieId) {
  return db.prepare(`SELECT COUNT(*) AS n FROM nachrichten WHERE familie_id = ? AND deleted_at IS NULL AND vom_team = ? AND created_at > ?`)
    .get(familieId, rechte.istTeam(user) ? 0 : 1, gelesenBis(db, user.id, familieId)).n;
}

/** Ungelesenes über alle Fäden, die dieses Konto sieht — für den Zähler am Menü. */
function ungelesenGesamt(db, user) {
  // Familienseite: alle Fäden, in denen das Konto mitschreiben darf (Eltern ihrer Familie; Bezugspersonen mit Haken)
  if (rechte.istEltern(user)) return rechte.familienIds(db, user, 'nachrichten').reduce((summe, fid) => summe + ungelesen(db, user, fid), 0);
  if (!rechte.istTeam(user)) return 0;
  return db.prepare(`SELECT COUNT(*) AS n FROM nachrichten n JOIN familien f ON f.id = n.familie_id
    WHERE f.deleted_at IS NULL AND n.deleted_at IS NULL AND n.vom_team = 0
      AND n.created_at > COALESCE((SELECT g.gelesen_bis FROM nachricht_gelesen g WHERE g.user_id = ? AND g.familie_id = n.familie_id), '')`).get(user.id).n;
}

/** Bis wann die ANDERE Seite den Faden gelesen hat (der späteste Stand irgendeines Kontos dort). */
function gegenseiteGelesenBis(db, familieId, ichBinTeam) {
  const z = ichBinTeam
    ? db.prepare(`SELECT MAX(g.gelesen_bis) AS bis FROM nachricht_gelesen g JOIN users u ON u.id = g.user_id WHERE g.familie_id = ? AND u.role = 'eltern'`).get(familieId)
    : db.prepare(`SELECT MAX(g.gelesen_bis) AS bis FROM nachricht_gelesen g JOIN users u ON u.id = g.user_id WHERE g.familie_id = ? AND u.role != 'eltern'`).get(familieId);
  return (z && z.bis) || '';
}

// Übersicht der Fäden. Team: alle laufenden Familien (auch die ohne Nachricht — man will ja schreiben
// können), die mit Ungelesenem und die zuletzt aktiven zuerst. Eltern: ihr einer Faden.
router.get('/', authenticate, (req, res) => {
  const db = getDb();
  const familien = rechte.istTeam(req.user)
    ? db.prepare('SELECT id, name FROM familien WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').all()
    : rechte.verbindungen(db, req.user).filter(v => v.rechte.nachrichten).map(v => ({ id: v.familie_id, name: v.familie }));
  const faeden = familien.map(f => {
    const letzte = db.prepare('SELECT text, von_name, vom_team, created_at FROM nachrichten WHERE familie_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1').get(f.id);
    const kinder = db.prepare('SELECT vorname FROM kinder WHERE familie_id = ? AND deleted_at IS NULL ORDER BY vorname COLLATE NOCASE').all(f.id).map(k => k.vorname);
    return { familie_id: f.id, familie: f.name, kinder, ungelesen: ungelesen(db, req.user, f.id),
      letzte: letzte ? { text: kurz(letzte.text, 90), von: letzte.von_name, vom_team: !!letzte.vom_team, am: letzte.created_at } : null };
  });
  faeden.sort((x, y) => (y.ungelesen > 0) - (x.ungelesen > 0) || String((y.letzte || {}).am || '').localeCompare(String((x.letzte || {}).am || '')) || x.familie.localeCompare(y.familie, 'de'));
  res.json({ faeden });
});

function faden(db, req, res) {
  const f = db.prepare('SELECT id, name FROM familien WHERE id = ? AND deleted_at IS NULL').get(Number(req.params.familieId));
  if (!f || !rechte.darfFamilie(db, req.user, f.id, 'nachrichten')) { res.status(404).json({ error: 'Diesen Faden gibt es nicht.' }); return null; }
  return f;
}

// Ein Faden: die letzten Nachrichten (oder ältere mit ?vor=<Nummer>). Öffnen heißt gelesen.
router.get('/:familieId', authenticate, (req, res) => {
  const db = getDb();
  const f = faden(db, req, res); if (!f) return;
  const vor = Number(req.query.vor) || 0;
  const zeilen = db.prepare(`SELECT id, von_user, von_name, vom_team, text, created_at, deleted_at FROM nachrichten
    WHERE familie_id = ? ${vor ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ?`).all(...[f.id, ...(vor ? [vor] : []), SEITE + 1]);
  const mehr = zeilen.length > SEITE;
  if (mehr) zeilen.pop();
  const team = rechte.istTeam(req.user);
  const drueben = gegenseiteGelesenBis(db, f.id, team);
  const vorher = gelesenBis(db, req.user.id, f.id);
  const nachrichten = zeilen.reverse().map(n => ({
    id: n.id, von: n.von_name, vom_team: !!n.vom_team, meine: n.von_user === req.user.id,
    // Entfernte Nachrichten bleiben als Vermerk stehen — der Faden behält seinen Zusammenhang
    text: n.deleted_at ? '' : n.text, entfernt: !!n.deleted_at, am: n.created_at,
    gelesen: !!n.vom_team === team ? n.created_at <= drueben : undefined,   // nur an Nachrichten der eigenen Seite
    neu: !!n.vom_team !== team && n.created_at > vorher,
  }));
  const kinder = db.prepare('SELECT vorname FROM kinder WHERE familie_id = ? AND deleted_at IS NULL ORDER BY vorname COLLATE NOCASE').all(f.id).map(k => k.vorname);
  res.json({ familie_id: f.id, familie: f.name, kinder, nachrichten, mehr });

  // Gelesen vermerken — nur beim Blick auf das ENDE des Fadens, nicht beim Nachladen älterer
  if (!vor) {
    const neues = nachrichten.some(n => n.neu);
    db.prepare(`INSERT INTO nachricht_gelesen (user_id, familie_id, gelesen_bis) VALUES (?, ?, ${JETZT})
      ON CONFLICT(user_id, familie_id) DO UPDATE SET gelesen_bis = ${JETZT}`).run(req.user.id, f.id);
    if (neues) broadcast('nachrichten-gelesen', null);   // der Absender sieht „gelesen", die eigenen Zähler fallen
  }
});

router.post('/:familieId', authenticate, (req, res) => {
  const db = getDb();
  const f = faden(db, req, res); if (!f) return;
  const text = b.text((req.body || {}).text, 4000);
  if (!text) return res.status(400).json({ error: text === null ? 'Die Nachricht ist zu lang (höchstens 4000 Zeichen).' : 'Die Nachricht ist leer.' });
  const team = rechte.istTeam(req.user);
  const id = db.prepare('INSERT INTO nachrichten (familie_id, von_user, von_name, vom_team, text) VALUES (?, ?, ?, ?, ?)')
    .run(f.id, req.user.id, req.user.name, team ? 1 : 0, text).lastInsertRowid;
  // Wer schreibt, hat den Faden vor sich
  db.prepare(`INSERT INTO nachricht_gelesen (user_id, familie_id, gelesen_bis) VALUES (?, ?, ${JETZT})
    ON CONFLICT(user_id, familie_id) DO UPDATE SET gelesen_bis = ${JETZT}`).run(req.user.id, f.id);
  broadcast('nachrichten', req.headers['x-tab-id']);
  res.status(201).json({ id });

  push.notifyUsers(db, team ? rechte.familieKontoIds(db, f.id, 'nachrichten') : rechte.betreuungIds(db), 'nachrichten', {
    title: team ? `Nachricht von ${req.user.name}` : `${req.user.name} (${f.name})`,
    body: kurz(text, 140),
    url: `/#/nachrichten/${f.id}`, ziel: { art: 'nachricht', id: f.id },
  }, req.user.id);
  // Schreibt eine Bezugsperson im Faden der Familie, lesen die Eltern mit — sie bekommen es auch gemeldet
  if (!team && rechte.istBezugIn(db, req.user, f.id)) {
    push.notifyUsers(db, rechte.elternIds(db, f.id), 'nachrichten', {
      title: `${req.user.name} schreibt der Betreuung`, body: kurz(text, 140), url: `/#/nachrichten/${f.id}`, ziel: { art: 'nachricht', id: f.id },
    }, req.user.id);
  }
});

// Zurücknehmen bzw. entfernen
router.delete('/nachricht/:id', authenticate, (req, res) => {
  const db = getDb();
  const n = db.prepare('SELECT * FROM nachrichten WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!n || !rechte.darfFamilie(db, req.user, n.familie_id, 'nachrichten')) return res.status(404).json({ error: 'Nachricht nicht gefunden' });
  const eigene = n.von_user === req.user.id;
  if (!eigene && !rechte.istLeitung(req.user)) return res.status(403).json({ error: 'Das ist nicht deine Nachricht.' });
  if (eigene && !rechte.istLeitung(req.user) && n.created_at <= gegenseiteGelesenBis(db, n.familie_id, !!n.vom_team)) {
    return res.status(409).json({ error: 'Die Nachricht wurde schon gelesen und lässt sich nicht mehr zurücknehmen.' });
  }
  db.prepare(`UPDATE nachrichten SET deleted_at = ${JETZT}, deleted_by = ? WHERE id = ?`).run(req.user.id, n.id);
  // Nur der Eingriff in fremde Nachrichten ist eine Protokollzeile wert — ohne Inhalt
  if (!eigene) logAudit(db, { userId: req.user.id, username: req.user.username, action: 'nachricht_entfernt', details: `Nachricht ${n.id} von ${n.von_name} (Familie ${n.familie_id})`, ip: req.ip });
  broadcast('nachrichten', req.headers['x-tab-id']);
  res.json({ success: true });
});

module.exports = router;
Object.assign(module.exports, { ungelesenGesamt, ungelesen });
