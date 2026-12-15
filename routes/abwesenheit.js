// Krank, Urlaub, sonstige Abwesenheit eines Kindes.
//
// Eine MITTEILUNG, kein Antrag: Die Eltern sagen Bescheid, das Team nimmt es zur Kenntnis — zu genehmigen
// gibt es nichts. Deshalb auch kein „Status": Was eingetragen ist, gilt.
//
//   * Eltern melden für IHRE Kinder, das Team für jedes Kind (Anruf am Morgen, Zettel an der Tür).
//   * Meldet ein Elternteil, bekommt die Betreuung eine Meldung — betrifft sie heute oder morgen, eine
//     dringende. Trägt das Team ein, erfahren es die Eltern des Kindes.
//   * Je Kind überschneiden sich Abwesenheiten nicht: Wer „krank bis Mittwoch" verlängern will, ändert den
//     bestehenden Eintrag, statt einen zweiten darüberzulegen.
//   * Eltern ändern und löschen nur, was noch nicht ganz vorbei ist. Die Vergangenheit steht im
//     Stundennachweis — die fasst nur das Team an, und jede Änderung steht im Protokoll.
//   * Löschen heißt Papierkorb.
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { broadcast } = require('../sse');
const { logAudit } = require('../audit');
const push = require('../push');
const rechte = require('../rechte');
const b = require('../betreuung');
const { istDatum, berlinHeute } = require('../zeit');

const router = express.Router();
const JETZT = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const ARTEN = Object.keys(b.ABWESENHEIT_ARTEN);
const audit = (req, action, details) => logAudit(getDb(), { userId: req.user.id, username: req.user.username, action, details, ip: req.ip });

function ausgeben(db, z, kind) {
  const wer = z.created_by ? db.prepare('SELECT name, role FROM users WHERE id = ?').get(z.created_by) : null;
  return {
    id: z.id, kind_id: z.kind_id, kind: b.kindName(kind), vorname: kind.vorname, familie_id: kind.familie_id,
    art: z.art, von: z.von, bis: z.bis, kommentar: z.kommentar || '',
    von_name: wer ? wer.name : 'Gelöschtes Konto', vom_team: !!(wer && wer.role !== 'eltern'),
    created_at: z.created_at, updated_at: z.updated_at, gesehen: !!z.gesehen_am,
  };
}

// Abwesenheiten der sichtbaren Kinder, die einen Zeitraum berühren (Vorgabe: ab heute, 90 Tage)
router.get('/', authenticate, (req, res) => {
  const db = getDb();
  const heute = berlinHeute();
  const von = istDatum(req.query.von) ? req.query.von : heute;
  const bis = istDatum(req.query.bis) ? req.query.bis : b.tagPlus(von, 90);
  const kinder = rechte.kinderVon(db, req.user, 'melden');
  const je = new Map(kinder.map(k => [k.id, k]));
  const zeilen = b.abwesenheitenIm(db, von, bis, kinder.map(k => k.id));
  res.json({ abwesenheiten: zeilen.map(z => ausgeben(db, z, je.get(z.kind_id))) });
});

// Eingabe prüfen. `alt` = bestehender Eintrag beim Ändern.
function felder(db, body, kind, alt) {
  const e = body || {};
  const art = String(e.art !== undefined ? e.art : (alt ? alt.art : ''));
  if (!ARTEN.includes(art)) return { fehler: 'Bitte wähle: krank, Urlaub oder sonstiges.' };
  const von = String(e.von !== undefined ? e.von : (alt ? alt.von : ''));
  const bis = String((e.bis !== undefined ? e.bis : (alt ? alt.bis : '')) || von);
  if (!istDatum(von) || !istDatum(bis)) return { fehler: 'Bitte gib ein gültiges Datum an.' };
  if (bis < von) return { fehler: 'Das Ende liegt vor dem Beginn.' };
  if (b.tageZwischen(von, bis, 400).length >= 400) return { fehler: 'Der Zeitraum ist zu lang (höchstens ein Jahr).' };
  const kommentar = b.text(e.kommentar !== undefined ? e.kommentar : (alt ? alt.kommentar : ''), 500);
  if (kommentar === null) return { fehler: 'Der Hinweis ist zu lang (höchstens 500 Zeichen).' };
  const doppelt = db.prepare(`SELECT art, von, bis FROM kind_abwesenheit WHERE kind_id = ? AND deleted_at IS NULL AND von <= ? AND bis >= ? AND id != ?`)
    .get(kind.id, bis, von, alt ? alt.id : 0);
  if (doppelt) {
    return { fehler: `Für ${kind.vorname} ist in diesem Zeitraum schon etwas eingetragen (${b.ABWESENHEIT_TITEL[doppelt.art]} ${b.zeitraumText(doppelt.von, doppelt.bis)}). Bitte den bestehenden Eintrag ändern.`, status: 409 };
  }
  return { art, von, bis, kommentar };
}

const beschreibung = (kind, f) => `${b.kindName(kind)}: ${b.ABWESENHEIT_TITEL[f.art]} ${b.zeitraumText(f.von, f.bis)}`;

// Die andere Seite benachrichtigen: Eltern → Betreuung, Team → Eltern des Kindes
function melden(db, req, kind, f, titel) {
  const heute = berlinHeute();
  const payload = {
    title: `${titel}: ${kind.vorname} ${b.ABWESENHEIT_ARTEN[f.art]}`,
    body: `${b.zeitraumText(f.von, f.bis)}${f.kommentar ? ' — ' + f.kommentar : ''}`,
    url: '/#/abwesenheit', ziel: { art: 'abwesenheit', id: kind.id },
  };
  if (rechte.istEltern(req.user)) {
    // Heute oder morgen betroffen → die Betreuung soll es sofort sehen (wer kommt, wird jetzt geplant)
    payload.dringend = f.von <= b.tagPlus(heute, 1) && f.bis >= heute;
    push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', payload, req.user.id);
    // Meldet eine Bezugsperson (die Oma), erfahren es auch die Eltern — es ist ihr Kind
    if (rechte.istBezugIn(db, req.user, kind.familie_id)) {
      push.notifyUsers(db, rechte.elternIds(db, kind.familie_id), null, { ...payload, title: `${req.user.name} hat gemeldet: ${kind.vorname} ${b.ABWESENHEIT_ARTEN[f.art]}`, dringend: false }, req.user.id);
    }
  } else {
    push.notifyUsers(db, rechte.familieKontoIds(db, kind.familie_id, 'melden'), null, { ...payload, title: `Eingetragen: ${kind.vorname} ${b.ABWESENHEIT_ARTEN[f.art]}` }, req.user.id);
  }
}

router.post('/', authenticate, (req, res) => {
  const db = getDb();
  const kind = rechte.kindFuer(db, req.user, (req.body || {}).kind_id, 'melden');
  if (!kind) return res.status(404).json({ error: 'Kind nicht gefunden' });
  const f = felder(db, req.body, kind, null);
  if (f.fehler) return res.status(f.status || 400).json({ error: f.fehler });
  const heute = berlinHeute();
  if (rechte.istEltern(req.user) && f.bis < heute) return res.status(400).json({ error: 'Dieser Zeitraum ist schon vorbei. Bitte sprich die Betreuung an, wenn etwas nachgetragen werden soll.' });

  // Was das Team selbst einträgt, hat es gesehen.
  const team = rechte.istTeam(req.user);
  const id = db.prepare(`INSERT INTO kind_abwesenheit (kind_id, art, von, bis, kommentar, created_by, updated_by, gesehen_am, gesehen_von)
    VALUES (?, ?, ?, ?, ?, ?, ?, ${team ? JETZT : 'NULL'}, ?)`).run(kind.id, f.art, f.von, f.bis, f.kommentar, req.user.id, req.user.id, team ? req.user.id : null).lastInsertRowid;
  audit(req, 'abwesenheit_gemeldet', beschreibung(kind, f));
  broadcast('abwesenheit', req.headers['x-tab-id']);
  res.status(201).json({ abwesenheit: ausgeben(db, db.prepare('SELECT * FROM kind_abwesenheit WHERE id = ?').get(id), kind) });
  melden(db, req, kind, f, 'Gemeldet');
});

function eintrag(db, req, res) {
  const z = db.prepare('SELECT * FROM kind_abwesenheit WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  const kind = z && rechte.kindFuer(db, req.user, z.kind_id, 'melden');
  if (!kind) { res.status(404).json({ error: 'Eintrag nicht gefunden' }); return null; }
  // Eltern fassen nichts an, was ganz in der Vergangenheit liegt
  if (rechte.istEltern(req.user) && z.bis < berlinHeute()) {
    res.status(403).json({ error: 'Dieser Zeitraum ist schon vorbei — ändern kann ihn nur noch die Betreuung.' });
    return null;
  }
  return { z, kind };
}

router.put('/:id', authenticate, (req, res) => {
  const db = getDb();
  const e = eintrag(db, req, res); if (!e) return;
  const f = felder(db, req.body, e.kind, e.z);
  if (f.fehler) return res.status(f.status || 400).json({ error: f.fehler });
  const heute = berlinHeute();
  // Eltern dürfen einen laufenden Eintrag verlängern oder verkürzen, aber nicht die Vergangenheit umschreiben.
  // „Bis gestern" bleibt erlaubt: Das ist der Fall „seit heute wieder gesund".
  if (rechte.istEltern(req.user)) {
    if (f.von !== e.z.von && f.von < heute) return res.status(400).json({ error: 'Der Beginn liegt in der Vergangenheit — das kann nur die Betreuung ändern.' });
    if (f.bis !== e.z.bis && f.bis < b.tagPlus(heute, -1)) return res.status(400).json({ error: 'Das Ende liegt in der Vergangenheit — das kann nur die Betreuung ändern.' });
  }

  const gleich = e.z.art === f.art && e.z.von === f.von && e.z.bis === f.bis && (e.z.kommentar || '') === f.kommentar;
  if (gleich) return res.json({ abwesenheit: ausgeben(db, e.z, e.kind), unchanged: true });
  // Ändern die Eltern etwas, muss das Team es wieder zur Kenntnis nehmen
  const team = rechte.istTeam(req.user);
  db.prepare(`UPDATE kind_abwesenheit SET art = ?, von = ?, bis = ?, kommentar = ?, updated_at = ${JETZT}, updated_by = ?
    ${team ? '' : ', gesehen_am = NULL, gesehen_von = NULL'} WHERE id = ?`).run(f.art, f.von, f.bis, f.kommentar, req.user.id, e.z.id);
  audit(req, 'abwesenheit_geaendert', `${beschreibung(e.kind, e.z)} → ${b.ABWESENHEIT_TITEL[f.art]} ${b.zeitraumText(f.von, f.bis)}`);
  broadcast('abwesenheit', req.headers['x-tab-id']);
  res.json({ abwesenheit: ausgeben(db, db.prepare('SELECT * FROM kind_abwesenheit WHERE id = ?').get(e.z.id), e.kind) });
  melden(db, req, e.kind, f, 'Geändert');
});

// Zur Kenntnis genommen (Team) — einzeln oder alle offenen auf einmal
router.post('/gesehen', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const r = db.prepare(`UPDATE kind_abwesenheit SET gesehen_am = ${JETZT}, gesehen_von = ? WHERE gesehen_am IS NULL AND deleted_at IS NULL`).run(req.user.id);
  if (r.changes) broadcast('abwesenheit', req.headers['x-tab-id']);
  res.json({ success: true, anzahl: r.changes });
});
router.post('/:id/gesehen', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const r = db.prepare(`UPDATE kind_abwesenheit SET gesehen_am = ${JETZT}, gesehen_von = ? WHERE id = ? AND gesehen_am IS NULL`).run(req.user.id, req.params.id);
  if (r.changes) broadcast('abwesenheit', req.headers['x-tab-id']);
  res.json({ success: true });
});

// In den Papierkorb („doch wieder gesund", versehentlich eingetragen)
router.delete('/:id', authenticate, (req, res) => {
  const db = getDb();
  const e = eintrag(db, req, res); if (!e) return;
  db.prepare(`UPDATE kind_abwesenheit SET deleted_at = ${JETZT}, deleted_by = ? WHERE id = ?`).run(req.user.id, e.z.id);
  audit(req, 'abwesenheit_geloescht', beschreibung(e.kind, e.z));
  broadcast('abwesenheit', req.headers['x-tab-id']);
  res.json({ success: true });
  const heute = berlinHeute();
  if (e.z.bis < heute) return;   // Vergangenes zurückzunehmen ist keine Nachricht wert
  const payload = { title: `Zurückgenommen: ${e.kind.vorname} ${b.ABWESENHEIT_ARTEN[e.z.art]}`, body: `${b.zeitraumText(e.z.von, e.z.bis)} gilt nicht mehr`,
    url: '/#/abwesenheit', ziel: { art: 'abwesenheit', id: e.kind.id } };
  if (rechte.istEltern(req.user)) {
    push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', { ...payload, dringend: e.z.von <= b.tagPlus(heute, 1) }, req.user.id);
    if (rechte.istBezugIn(db, req.user, e.kind.familie_id)) push.notifyUsers(db, rechte.elternIds(db, e.kind.familie_id), null, { ...payload, body: `${payload.body} (${req.user.name})` }, req.user.id);
  } else push.notifyUsers(db, rechte.familieKontoIds(db, e.kind.familie_id, 'melden'), null, payload, req.user.id);
});

module.exports = router;
module.exports.ausgeben = ausgeben;
