// Familien und Kinder — die Stammdaten der Betreuung.
//
//   /api/familien   Verwaltung (Team liest, pflegen darf, wer das Recht hat — rechte.js, darfKinder)
//   /api/kinder     die Kinder, die ein Konto sehen darf: das Team alle, Eltern die ihrer Familie
//
// Regeln:
//   * Ein Kind ist ein Datensatz, kein Konto. Eltern sehen es über ihre Familie (users.familie_id).
//   * Löschen heißt Papierkorb (deleted_at). Eine Familie im Papierkorb nimmt ihre Kinder aus allen
//     Listen und lässt die Elternkonten ruhen (rechte.js, kontoRuht) — wiederherstellen macht alles
//     rückgängig. Endgültig löschen kann nur ein Admin (routes/papierkorb.js).
//   * Eltern dürfen am Steckbrief ihres Kindes ändern, was nur sie wissen: Allergien, Hinweise, Kinderarzt
//     und die Kontakte (Abholberechtigte, Notfall). Das Team erfährt jede solche Änderung per Meldung.
//     Name, Geburtsdatum, Betreuungszeiten und Einwilligungen pflegt das Team.
//   * Im Protokoll steht bei Gesundheitsangaben nur, DASS sie geändert wurden — nie der Inhalt.
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { broadcast } = require('../sse');
const { logAudit } = require('../audit');
const push = require('../push');
const rechte = require('../rechte');
const b = require('../betreuung');
const { istDatum, berlinHeute } = require('../zeit');

const JETZT = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const pflegen = rechte.nur(rechte.darfKinder);
const audit = (req, action, details) => logAudit(getDb(), { userId: req.user.id, username: req.user.username, action, details, ip: req.ip });

// ════════════════════════════════════════════════════════════════════════════════════════════
// Familien
// ════════════════════════════════════════════════════════════════════════════════════════════
const familien = express.Router();

function familieAusgeben(db, f) {
  const kinder = db.prepare(`SELECT id, vorname, nachname, geburtsdatum, betreuung_von, betreuung_bis FROM kinder
    WHERE familie_id = ? AND deleted_at IS NULL ORDER BY vorname COLLATE NOCASE`).all(f.id);
  const eltern = db.prepare(`SELECT id, username, name, COALESCE(active, 1) AS active, passwort_selbst FROM users
    WHERE familie_id = ? AND role = 'eltern' ORDER BY name COLLATE NOCASE`).all(f.id);
  return { id: f.id, name: f.name, notiz: f.notiz || '', created_at: f.created_at, deleted_at: f.deleted_at || null, kinder, eltern };
}

function familieFelder(body) {
  const name = b.text((body || {}).name, 80);
  if (!name) return { fehler: name === null ? 'Der Name ist zu lang (höchstens 80 Zeichen).' : 'Bitte gib der Familie einen Namen (z. B. „Familie Sommer").' };
  const notiz = b.text((body || {}).notiz, 2000);
  if (notiz === null) return { fehler: 'Die Notiz ist zu lang (höchstens 2000 Zeichen).' };
  return { name, notiz };
}

// Alle laufenden Familien mit ihren Kindern und Elternkonten — nur fürs Team
familien.get('/', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const liste = db.prepare('SELECT * FROM familien WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').all();
  res.json({ familien: liste.map(f => familieAusgeben(db, f)) });
});

familien.post('/', authenticate, pflegen, (req, res) => {
  const db = getDb();
  const f = familieFelder(req.body);
  if (f.fehler) return res.status(400).json({ error: f.fehler });
  const id = db.prepare('INSERT INTO familien (name, notiz) VALUES (?, ?)').run(f.name, f.notiz).lastInsertRowid;
  audit(req, 'familie_angelegt', `Familie ${id} „${f.name}"`);
  broadcast('familien', req.headers['x-tab-id']);
  res.status(201).json({ familie: familieAusgeben(db, db.prepare('SELECT * FROM familien WHERE id = ?').get(id)) });
});

familien.put('/:id', authenticate, pflegen, (req, res) => {
  const db = getDb();
  const alt = db.prepare('SELECT * FROM familien WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!alt) return res.status(404).json({ error: 'Familie nicht gefunden' });
  const f = familieFelder(req.body);
  if (f.fehler) return res.status(400).json({ error: f.fehler });
  db.prepare('UPDATE familien SET name = ?, notiz = ? WHERE id = ?').run(f.name, f.notiz, alt.id);
  if (alt.name !== f.name) audit(req, 'familie_geaendert', `Familie ${alt.id}: „${alt.name}" → „${f.name}"`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ familie: familieAusgeben(db, db.prepare('SELECT * FROM familien WHERE id = ?').get(alt.id)) });
});

// In den Papierkorb: Die Familie verschwindet aus allen Listen, ihre Elternkonten ruhen.
familien.delete('/:id', authenticate, pflegen, (req, res) => {
  const db = getDb();
  const f = db.prepare('SELECT * FROM familien WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!f) return res.status(404).json({ error: 'Familie nicht gefunden' });
  db.prepare(`UPDATE familien SET deleted_at = ${JETZT}, deleted_by = ? WHERE id = ?`).run(req.user.id, f.id);
  audit(req, 'familie_papierkorb', `Familie ${f.id} „${f.name}" in den Papierkorb — Kinder ausgeblendet, Elternkonten ruhen`);
  // Offene Notizen/Kanäle der Eltern enden von selbst: Die Sitzung wird bei jeder Anfrage neu geprüft.
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════════════════════════════════
// Kinder
// ════════════════════════════════════════════════════════════════════════════════════════════
const kinder = express.Router();

const lesListe = (text) => { try { const l = JSON.parse(text || '[]'); return Array.isArray(l) ? l.filter(x => typeof x === 'string') : []; } catch (_) { return []; } };

function kindAusgeben(db, k, mitKontakten) {
  const heute = berlinHeute();
  const aus = {
    id: k.id, familie_id: k.familie_id, vorname: k.vorname, nachname: k.nachname || '', name: b.kindName(k),
    geburtsdatum: k.geburtsdatum || null, alter: b.alterAm(k.geburtsdatum, heute), alter_text: b.alterText(k.geburtsdatum, heute),
    betreuung_von: k.betreuung_von || null, betreuung_bis: k.betreuung_bis || null,
    in_betreuung: rechte.inBetreuung(k, heute),
    zeiten: b.zeitenLesen(k.zeiten),
    allergien: k.allergien || '', hinweise: k.hinweise || '', arzt: k.arzt || '',
    einwilligungen: lesListe(k.einwilligungen),
    updated_at: k.updated_at,
  };
  if (mitKontakten) {
    aus.kontakte = db.prepare('SELECT id, name, beziehung, telefon, abholberechtigt, notfall, notiz FROM kind_kontakte WHERE kind_id = ? ORDER BY id').all(k.id);
    aus.familie = (db.prepare('SELECT name FROM familien WHERE id = ?').get(k.familie_id) || {}).name || '';
    aus.eltern = db.prepare(`SELECT u.id, u.name FROM users u WHERE u.familie_id = ? AND u.role = 'eltern' AND COALESCE(u.active, 1) = 1 ORDER BY u.name COLLATE NOCASE`).all(k.familie_id);
  }
  return aus;
}

// Die Kinder, die dieses Konto sehen darf — mit Steckbrief und Kontakten
kinder.get('/', authenticate, (req, res) => {
  const db = getDb();
  res.json({ kinder: rechte.kinderVon(db, req.user).map(k => kindAusgeben(db, k, true)) });
});

kinder.get('/:id', authenticate, (req, res) => {
  const db = getDb();
  const k = rechte.kindFuer(db, req.user, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kind nicht gefunden' });
  res.json({ kind: kindAusgeben(db, k, true) });
});

// Stammdaten prüfen. `alt` = bestehendes Kind beim Ändern (fehlendes Feld = unverändert).
function kindFelder(db, body, alt) {
  const e = body || {};
  const wert = (k, vorgabe) => (e[k] !== undefined ? e[k] : (alt ? alt[k] : vorgabe));
  const vorname = b.text(wert('vorname', ''), 60);
  if (!vorname) return { fehler: 'Bitte gib den Vornamen des Kindes an.' };
  const nachname = b.text(wert('nachname', ''), 60);
  if (nachname === null) return { fehler: 'Der Nachname ist zu lang.' };
  const heute = berlinHeute();
  const geburtsdatum = wert('geburtsdatum', null) || null;
  if (geburtsdatum && (!istDatum(geburtsdatum) || geburtsdatum > heute || geburtsdatum < '1990-01-01')) return { fehler: 'Ungültiges Geburtsdatum.' };
  const betreuung_von = wert('betreuung_von', null) || null;
  const betreuung_bis = wert('betreuung_bis', null) || null;
  if (betreuung_von && !istDatum(betreuung_von)) return { fehler: 'Erster Betreuungstag: ungültiges Datum.' };
  if (betreuung_bis && !istDatum(betreuung_bis)) return { fehler: 'Letzter Betreuungstag: ungültiges Datum.' };
  if (betreuung_von && betreuung_bis && betreuung_bis < betreuung_von) return { fehler: 'Der letzte Betreuungstag liegt vor dem ersten.' };
  // Zeiten: beim Ändern nur prüfen, wenn sie mitgeschickt wurden — sonst bleibt der gespeicherte Text
  let zeiten = alt ? (alt.zeiten || '') : '';
  if (e.zeiten !== undefined) {
    const z = b.zeitenPruefen(e.zeiten);
    if (z.fehler) return { fehler: z.fehler };
    zeiten = z.text;
  }
  const frei = {};
  for (const [k, name, max] of [['allergien', 'Allergien', 2000], ['hinweise', 'Hinweise', 4000], ['arzt', 'Kinderarzt', 500]]) {
    frei[k] = b.text(wert(k, ''), max);
    if (frei[k] === null) return { fehler: `${name}: der Text ist zu lang (höchstens ${max} Zeichen).` };
  }
  // Einwilligungen: nur Texte, die in den Einstellungen stehen — oder die das Kind schon hat (ein später
  // aus der Liste gestrichener Text darf nicht stillschweigend verschwinden).
  let einwilligungen = alt ? (alt.einwilligungen || '') : '';
  if (e.einwilligungen !== undefined) {
    if (!Array.isArray(e.einwilligungen)) return { fehler: 'Einwilligungen: erwartet eine Liste.' };
    const erlaubt = new Set([...String(b.einstellung(db, 'einwilligungen_liste', '')).split('\n').map(z => z.trim()).filter(Boolean),
      ...(alt ? lesListe(alt.einwilligungen) : [])]);
    einwilligungen = JSON.stringify([...new Set(e.einwilligungen.map(x => String(x).trim()).filter(x => erlaubt.has(x)))]);
  }
  return { vorname, nachname, geburtsdatum, betreuung_von, betreuung_bis, zeiten, ...frei, einwilligungen };
}

const STAMM = ['vorname', 'nachname', 'geburtsdatum', 'betreuung_von', 'betreuung_bis', 'zeiten', 'allergien', 'hinweise', 'arzt', 'einwilligungen'];
const STAMM_NAMEN = { vorname: 'Vorname', nachname: 'Nachname', geburtsdatum: 'Geburtsdatum', betreuung_von: 'erster Betreuungstag',
  betreuung_bis: 'letzter Betreuungstag', zeiten: 'Betreuungszeiten', allergien: 'Allergien', hinweise: 'Hinweise', arzt: 'Kinderarzt', einwilligungen: 'Einwilligungen' };
// Was Eltern selbst ändern dürfen — und was im Protokoll nie mit Inhalt steht
const ELTERN_FELDER = ['allergien', 'hinweise', 'arzt'];
const OHNE_INHALT = new Set(['allergien', 'hinweise', 'arzt', 'einwilligungen', 'zeiten']);
const gleich = (x, y) => (x == null ? '' : String(x)) === (y == null ? '' : String(y));
const aenderungen = (alt, neu, felder) => felder.filter(k => !gleich(alt[k], neu[k]))
  .map(k => (OHNE_INHALT.has(k) ? `${STAMM_NAMEN[k]} geändert` : `${STAMM_NAMEN[k]}: ${alt[k] || '–'} → ${neu[k] || '–'}`));

kinder.post('/', authenticate, pflegen, (req, res) => {
  const db = getDb();
  const familie = db.prepare('SELECT * FROM familien WHERE id = ? AND deleted_at IS NULL').get(Number((req.body || {}).familie_id));
  if (!familie) return res.status(400).json({ error: 'Bitte wähle die Familie, zu der das Kind gehört.' });
  const f = kindFelder(db, req.body, null);
  if (f.fehler) return res.status(400).json({ error: f.fehler });
  const id = db.prepare(`INSERT INTO kinder (familie_id, ${STAMM.join(', ')}) VALUES (?, ${STAMM.map(() => '?').join(', ')})`)
    .run(familie.id, ...STAMM.map(k => f[k])).lastInsertRowid;
  audit(req, 'kind_angelegt', `Kind ${id} „${b.kindName(f)}" in Familie „${familie.name}"`);
  broadcast('familien', req.headers['x-tab-id']);
  res.status(201).json({ kind: kindAusgeben(db, db.prepare('SELECT * FROM kinder WHERE id = ?').get(id), true) });
});

kinder.put('/:id', authenticate, (req, res) => {
  const db = getDb();
  const alt = rechte.kindFuer(db, req.user, req.params.id);
  if (!alt) return res.status(404).json({ error: 'Kind nicht gefunden' });
  const team = rechte.darfKinder(req.user);
  const eltern = rechte.istEltern(req.user);
  if (!team && !eltern) return res.status(403).json({ error: 'Keine Berechtigung' });

  // Eltern: nur ihre Felder — alles andere in der Anfrage wird nicht einmal angesehen.
  const eingabe = team ? req.body : Object.fromEntries(ELTERN_FELDER.filter(k => (req.body || {})[k] !== undefined).map(k => [k, req.body[k]]));
  const f = kindFelder(db, eingabe, alt);
  if (f.fehler) return res.status(400).json({ error: f.fehler });

  // Wechsel der Familie (nur Team): z. B. falsch angelegt
  let familieId = alt.familie_id;
  if (team && (req.body || {}).familie_id !== undefined && Number(req.body.familie_id) !== alt.familie_id) {
    const ziel = db.prepare('SELECT id FROM familien WHERE id = ? AND deleted_at IS NULL').get(Number(req.body.familie_id));
    if (!ziel) return res.status(400).json({ error: 'Diese Familie gibt es nicht.' });
    familieId = ziel.id;
  }

  const geaendert = aenderungen(alt, f, STAMM);
  if (familieId !== alt.familie_id) geaendert.push('Familie gewechselt');
  if (!geaendert.length) return res.json({ kind: kindAusgeben(db, alt, true), unchanged: true });

  db.prepare(`UPDATE kinder SET familie_id = ?, ${STAMM.map(k => `${k} = ?`).join(', ')}, updated_at = ${JETZT} WHERE id = ?`)
    .run(familieId, ...STAMM.map(k => f[k]), alt.id);
  audit(req, 'kind_geaendert', `Kind ${alt.id} „${b.kindName(alt)}": ${geaendert.join(', ')}`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ kind: kindAusgeben(db, db.prepare('SELECT * FROM kinder WHERE id = ?').get(alt.id), true) });

  if (eltern) steckbriefMelden(db, req, alt, geaendert);
});

// Das Team soll erfahren, wenn Eltern am Steckbrief etwas ändern — eine neue Allergie steht sonst nur im Steckbrief.
function steckbriefMelden(db, req, kind, was) {
  push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
    title: `Steckbrief geändert: ${kind.vorname}`,
    body: `${req.user.name}: ${was.map(w => w.replace(/ geändert$/, '')).join(', ')}`,
    url: `/#/kinder/${kind.id}`,
    ziel: { art: 'kind', id: kind.id },
  }, req.user.id);
}

// Kontakte (Abholberechtigte, Notfall): die ganze Liste auf einmal — Team und Eltern des Kindes
kinder.put('/:id/kontakte', authenticate, (req, res) => {
  const db = getDb();
  const kind = rechte.kindFuer(db, req.user, req.params.id);
  if (!kind) return res.status(404).json({ error: 'Kind nicht gefunden' });
  if (!rechte.darfKinder(req.user) && !rechte.istEltern(req.user)) return res.status(403).json({ error: 'Keine Berechtigung' });
  const liste = (req.body || {}).kontakte;
  if (!Array.isArray(liste)) return res.status(400).json({ error: 'Kontakte: erwartet eine Liste.' });
  if (liste.length > 20) return res.status(400).json({ error: 'Höchstens 20 Kontakte je Kind.' });
  const neu = [];
  for (const k of liste) {
    const name = b.text((k || {}).name, 80);
    if (!name) return res.status(400).json({ error: 'Jeder Kontakt braucht einen Namen.' });
    const beziehung = b.text(k.beziehung, 60), telefon = b.text(k.telefon, 40), notiz = b.text(k.notiz, 300);
    if (beziehung === null || telefon === null || notiz === null) return res.status(400).json({ error: `Kontakt „${name}": eine Angabe ist zu lang.` });
    neu.push([name, beziehung, telefon, k.abholberechtigt ? 1 : 0, k.notfall ? 1 : 0, notiz]);
  }
  const vorher = db.prepare('SELECT name, beziehung, telefon, abholberechtigt, notfall, notiz FROM kind_kontakte WHERE kind_id = ? ORDER BY id').all(kind.id)
    .map(k => [k.name, k.beziehung, k.telefon, k.abholberechtigt, k.notfall, k.notiz]);
  if (JSON.stringify(vorher) === JSON.stringify(neu)) return res.json({ kind: kindAusgeben(db, kind, true), unchanged: true });

  db.transaction(() => {
    db.prepare('DELETE FROM kind_kontakte WHERE kind_id = ?').run(kind.id);
    const ins = db.prepare('INSERT INTO kind_kontakte (kind_id, name, beziehung, telefon, abholberechtigt, notfall, notiz) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const k of neu) ins.run(kind.id, ...k);
    db.prepare(`UPDATE kinder SET updated_at = ${JETZT} WHERE id = ?`).run(kind.id);
  })();
  // Im Protokoll: wer abholen darf (das ist die Auskunft, auf die es später ankommt) — keine Telefonnummern
  const abholer = neu.filter(k => k[3]).map(k => k[0]).join(', ') || 'niemand';
  audit(req, 'kind_kontakte', `Kind ${kind.id} „${b.kindName(kind)}": ${neu.length} Kontakt(e); abholberechtigt: ${abholer}`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ kind: kindAusgeben(db, db.prepare('SELECT * FROM kinder WHERE id = ?').get(kind.id), true) });
  if (rechte.istEltern(req.user)) steckbriefMelden(db, req, kind, ['Kontakte']);
});

// In den Papierkorb
kinder.delete('/:id', authenticate, pflegen, (req, res) => {
  const db = getDb();
  const k = rechte.kindFuer(db, req.user, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kind nicht gefunden' });
  db.prepare(`UPDATE kinder SET deleted_at = ${JETZT}, deleted_by = ? WHERE id = ?`).run(req.user.id, k.id);
  audit(req, 'kind_papierkorb', `Kind ${k.id} „${b.kindName(k)}" in den Papierkorb`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ success: true });
});

module.exports = { familien, kinder, kindAusgeben, familieAusgeben };
