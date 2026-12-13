// Papierkorb: was gelöscht wurde, liegt hier — und lässt sich wiederherstellen.
//
//   Familien, Kinder, Termine, Abwesenheiten tragen beim Löschen nur einen Vermerk (deleted_at). Sie
//   verschwinden aus allen Listen und Rechnungen, sind aber noch da.
//
//   * Sehen und wiederherstellen: Leitung und Admin.
//   * ENDGÜLTIG löschen: nur ein Admin — für Familien und Kinder (konto-loeschen.js sagt, was mitgeht).
//     Termine und Abwesenheiten im Papierkorb räumt der Tageslauf nach einem Jahr von selbst ab
//     (scheduler.js); von Hand löschen muss sie niemand.
//   * Eine Familie wiederherstellen bringt ihre Kinder zurück — außer denen, die schon VORHER einzeln im
//     Papierkorb lagen (die tragen ihren eigenen Vermerk und bleiben dort).
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { broadcast } = require('../sse');
const { logAudit } = require('../audit');
const rechte = require('../rechte');
const b = require('../betreuung');
const kontoLoeschen = require('../konto-loeschen');
const termine = require('./termine');

const router = express.Router();
const audit = (req, action, details) => logAudit(getDb(), { userId: req.user.id, username: req.user.username, action, details, ip: req.ip });
const wer = (db, id) => (id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(id) || {}).name || 'Gelöschtes Konto' : null);

router.get('/', authenticate, rechte.nurLeitung, (req, res) => {
  const db = getDb();
  res.json({
    familien: db.prepare('SELECT * FROM familien WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all().map(f => ({
      id: f.id, name: f.name, deleted_at: f.deleted_at, von: wer(db, f.deleted_by),
      kinder: db.prepare('SELECT vorname FROM kinder WHERE familie_id = ?').all(f.id).map(k => k.vorname),
      konten: db.prepare("SELECT COUNT(*) AS n FROM users WHERE familie_id = ? AND role = 'eltern'").get(f.id).n })),
    // Kinder, die EINZELN gelöscht wurden (ihre Familie läuft noch)
    kinder: db.prepare(`SELECT k.*, f.name AS familie FROM kinder k JOIN familien f ON f.id = k.familie_id
      WHERE k.deleted_at IS NOT NULL AND f.deleted_at IS NULL ORDER BY k.deleted_at DESC`).all()
      .map(k => ({ id: k.id, name: b.kindName(k), familie: k.familie, deleted_at: k.deleted_at, von: wer(db, k.deleted_by) })),
    termine: db.prepare('SELECT * FROM termine WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 300').all()
      .map(t => ({ id: t.id, titel: t.titel, wann: termine.wannText(t), art: t.art, serie: !!t.serie_id, deleted_at: t.deleted_at, von: wer(db, t.deleted_by) })),
    abwesenheiten: db.prepare(`SELECT a.*, k.vorname, k.nachname FROM kind_abwesenheit a JOIN kinder k ON k.id = a.kind_id
      WHERE a.deleted_at IS NOT NULL ORDER BY a.deleted_at DESC LIMIT 300`).all()
      .map(a => ({ id: a.id, kind: b.kindName(a), art: a.art, von: a.von, bis: a.bis, deleted_at: a.deleted_at, von_name: wer(db, a.deleted_by) })),
  });
});

const ARTEN = {
  familie: { tabelle: 'familien', name: (z) => `Familie „${z.name}"` },
  kind: { tabelle: 'kinder', name: (z) => `Kind „${b.kindName(z)}"` },
  termin: { tabelle: 'termine', name: (z) => `Termin „${z.titel}" (${termine.wannText(z)})` },
  abwesenheit: { tabelle: 'kind_abwesenheit', name: (z) => `Abwesenheit ${b.ABWESENHEIT_TITEL[z.art]} ${b.zeitraumText(z.von, z.bis)}` },
};

function geloescht(db, req, res) {
  const art = ARTEN[req.params.art];
  if (!art) { res.status(404).json({ error: 'Unbekannte Art' }); return null; }
  const z = db.prepare(`SELECT * FROM ${art.tabelle} WHERE id = ? AND deleted_at IS NOT NULL`).get(req.params.id);
  if (!z) { res.status(404).json({ error: 'Im Papierkorb nicht gefunden' }); return null; }
  return { art, z };
}

router.post('/:art/:id/wiederherstellen', authenticate, rechte.nurLeitung, (req, res) => {
  const db = getDb();
  const e = geloescht(db, req, res); if (!e) return;
  if (req.params.art === 'kind' && !db.prepare('SELECT 1 FROM familien WHERE id = ? AND deleted_at IS NULL').get(e.z.familie_id)) {
    return res.status(409).json({ error: 'Die Familie dieses Kindes liegt selbst im Papierkorb — bitte zuerst die Familie wiederherstellen.' });
  }
  if (req.params.art === 'abwesenheit') {
    // Inzwischen kann für denselben Zeitraum etwas anderes eingetragen sein — zwei Einträge übereinander gibt es nicht.
    const kind = db.prepare('SELECT * FROM kinder WHERE id = ?').get(e.z.kind_id);
    if (!kind || kind.deleted_at) return res.status(409).json({ error: 'Das Kind dieses Eintrags ist nicht mehr da.' });
    if (db.prepare('SELECT 1 FROM kind_abwesenheit WHERE kind_id = ? AND deleted_at IS NULL AND von <= ? AND bis >= ?').get(e.z.kind_id, e.z.bis, e.z.von)) {
      return res.status(409).json({ error: 'Für diesen Zeitraum ist inzwischen etwas anderes eingetragen.' });
    }
  }
  db.prepare(`UPDATE ${e.art.tabelle} SET deleted_at = NULL, deleted_by = NULL WHERE id = ?`).run(e.z.id);
  audit(req, 'papierkorb_wiederhergestellt', e.art.name(e.z));
  for (const kanal of ['familien', 'termine', 'abwesenheit']) broadcast(kanal, req.headers['x-tab-id']);
  res.json({ success: true });
});

// Was ginge — für den Bestätigungsdialog
router.get('/:art/:id/vorschau', authenticate, rechte.nur(u => u.role === 'admin'), (req, res) => {
  const db = getDb();
  const e = geloescht(db, req, res); if (!e) return;
  if (req.params.art === 'familie') return res.json({ name: e.art.name(e.z), geht: kontoLoeschen.familieVorschau(db, e.z.id) });
  if (req.params.art === 'kind') return res.json({ name: e.art.name(e.z), geht: kontoLoeschen.kindVorschau(db, e.z.id) });
  res.json({ name: e.art.name(e.z), geht: {} });
});

router.delete('/:art/:id', authenticate, rechte.nur(u => u.role === 'admin'), (req, res) => {
  const db = getDb();
  const e = geloescht(db, req, res); if (!e) return;
  let zahlen = {};
  if (req.params.art === 'familie') {
    let weg;
    db.transaction(() => { weg = kontoLoeschen.familieEntfernen(db, e.z.id); })();
    for (const id of weg.konten) kontoLoeschen.profilbildWeg(id);
    try { const live = require('../notizen-live'); for (const id of weg.notizen) live.zugriffAbgleichen(id); } catch (_) {}
    zahlen = weg.zahlen;
  } else if (req.params.art === 'kind') {
    db.transaction(() => { zahlen = kontoLoeschen.kindEntfernen(db, e.z.id); })();
  } else {
    db.transaction(() => {
      db.prepare(`DELETE FROM ${e.art.tabelle} WHERE id = ?`).run(e.z.id);
      require('../reste').nachLoeschen(db, e.art.tabelle);
    })();
  }
  audit(req, 'papierkorb_endgueltig', `${e.art.name(e.z)} endgültig gelöscht · ${kontoLoeschen.beschreiben(zahlen)}`);
  for (const kanal of ['familien', 'termine', 'abwesenheit']) broadcast(kanal, req.headers['x-tab-id']);
  res.json({ success: true, geloescht: zahlen });
});

/** Tageslauf: Termine und Abwesenheiten, die seit über einem Jahr im Papierkorb liegen, endgültig entfernen. */
function altesEntfernen(db) {
  let n = 0;
  db.transaction(() => {
    for (const t of ['termine', 'kind_abwesenheit']) {
      n += db.prepare(`DELETE FROM ${t} WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-365 days')`).run().changes;
    }
    if (n) require('../reste').nachLoeschen(db, 'termine');
  })();
  if (n) logAudit(db, { userId: null, username: 'System', action: 'papierkorb_geleert', details: `${n} Einträge (Termine, Abwesenheiten) nach einem Jahr im Papierkorb entfernt` });
  return n;
}

module.exports = router;
module.exports.altesEntfernen = altesEntfernen;
