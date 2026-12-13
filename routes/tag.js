// Der Betreuungstag: Tagesübersicht, Bring- und Abholzeiten, Abholmeldungen, Tagesnotizen, Vorrat.
//
//   /api/tag            Tagesübersicht und Anwesenheit — nur das Team
//   /api/abholungen     „Heute holt Oma ab" — Eltern melden, das Team sieht und quittiert
//   /api/tagesnotizen   kurzer Bericht je Kind und Tag — das Team schreibt, die Eltern lesen
//   /api/vorrat         „Windeln gehen zur Neige" — das Team bittet, die Eltern haken ab
//
// Eltern kommen an alles hier nur über IHRE Kinder (rechte.js, kindFuer) — eine Kindernummer, die nicht
// zur eigenen Familie gehört, gibt es für sie nicht (404, nicht 403: auch dass es das Kind gibt, ist
// schon eine Auskunft).
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { broadcast } = require('../sse');
const { logAudit } = require('../audit');
const push = require('../push');
const rechte = require('../rechte');
const b = require('../betreuung');
const { istDatum, istUhrzeit, berlinHeute, berlinJetzt } = require('../zeit');

const JETZT = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const tab = (req) => req.headers['x-tab-id'];
const audit = (req, action, details) => logAudit(getDb(), { userId: req.user.id, username: req.user.username, action, details, ip: req.ip });
const uhrJetzt = () => berlinJetzt().slice(11, 16);

// ════════════════════════════════════════════════════════════════════════════════════════════
// Tagesübersicht + Anwesenheit
// ════════════════════════════════════════════════════════════════════════════════════════════
const tag = express.Router();

/** Alles, was das Team an einem Tag über die Kinder wissen muss — eine Zeile je Kind in Betreuung. */
function tagesUebersicht(db, datum) {
  const kinder = rechte.kinderVon(db, { role: 'leitung' }).filter(k => rechte.inBetreuung(k, datum));
  const ids = kinder.map(k => k.id);
  const platz = ids.map(() => '?').join(',') || 'NULL';
  const je = (zeilen) => new Map(zeilen.map(z => [z.kind_id, z]));
  const anwesend = je(db.prepare(`SELECT * FROM anwesenheit WHERE datum = ? AND kind_id IN (${platz})`).all(datum, ...ids));
  const abwesend = je(b.abwesenheitenIm(db, datum, datum, ids));
  const abholung = je(db.prepare(`SELECT * FROM abholungen WHERE datum = ? AND kind_id IN (${platz}) ORDER BY id`).all(datum, ...ids));
  const notiz = je(db.prepare(`SELECT kind_id FROM tagesnotizen WHERE datum = ? AND kind_id IN (${platz})`).all(datum, ...ids));
  const vorrat = je(db.prepare(`SELECT kind_id, COUNT(*) AS n FROM vorrat WHERE status = 'offen' AND kind_id IN (${platz}) GROUP BY kind_id`).all(...ids));
  const abholer = new Map();
  for (const k of db.prepare(`SELECT kind_id, name, beziehung FROM kind_kontakte WHERE abholberechtigt = 1 AND kind_id IN (${platz}) ORDER BY id`).all(...ids)) {
    if (!abholer.has(k.kind_id)) abholer.set(k.kind_id, []);
    abholer.get(k.kind_id).push(k.beziehung ? `${k.name} (${k.beziehung})` : k.name);
  }
  const frei = b.freierTag(db, datum);
  const zeilen = kinder.map(k => {
    const a = anwesend.get(k.id), w = abwesend.get(k.id), h = abholung.get(k.id);
    return {
      id: k.id, name: b.kindName(k), vorname: k.vorname, familie_id: k.familie_id,
      geburtstag: !!(k.geburtsdatum && k.geburtsdatum.slice(5) === datum.slice(5)),
      alter: b.alterAm(k.geburtsdatum, datum), alter_text: b.alterText(k.geburtsdatum, datum),
      allergien: k.allergien || '', hinweise: k.hinweise || '',
      gebucht: frei ? null : b.gebuchtAm(k, datum),
      abwesend: w ? { id: w.id, art: w.art, kommentar: w.kommentar || '', von: w.von, bis: w.bis, gesehen: !!w.gesehen_am } : null,
      anwesenheit: a ? { gebracht: a.gebracht, abgeholt: a.abgeholt, abgeholt_von: a.abgeholt_von || '', notiz: a.notiz || '' } : null,
      abholung: h ? { id: h.id, wer: h.wer, uhrzeit: h.uhrzeit, kommentar: h.kommentar || '', gesehen: !!h.gesehen_am } : null,
      abholberechtigte: abholer.get(k.id) || [],
      tagesnotiz: notiz.has(k.id),
      vorrat_offen: (vorrat.get(k.id) || {}).n || 0,
    };
  });
  const erwartet = zeilen.filter(z => z.gebucht && !z.abwesend).length;
  return {
    datum, frei, kinder: zeilen,
    zahlen: {
      erwartet,
      da: zeilen.filter(z => z.anwesenheit && z.anwesenheit.gebracht && !z.anwesenheit.abgeholt).length,
      abgeholt: zeilen.filter(z => z.anwesenheit && z.anwesenheit.abgeholt).length,
      abwesend: zeilen.filter(z => z.abwesend).length,
    },
  };
}

tag.get('/', authenticate, rechte.nurTeam, (req, res) => {
  const datum = String(req.query.datum || berlinHeute());
  if (!istDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum' });
  res.json(tagesUebersicht(getDb(), datum));
});

// Bring- und Abholzeit eines Kindes setzen. Jedes mitgeschickte Feld wird gesetzt (null = leeren);
// `jetzt: 'gebracht' | 'abgeholt'` trägt die aktuelle Uhrzeit ein — der eine Fingertipp morgens an der Tür.
tag.put('/:kindId', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const kind = rechte.kindFuer(db, req.user, req.params.kindId);
  if (!kind) return res.status(404).json({ error: 'Kind nicht gefunden' });
  const e = req.body || {};
  const heute = berlinHeute();
  const datum = String(e.datum || heute);
  if (!istDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum' });
  if (datum > heute) return res.status(400).json({ error: 'Anwesenheit lässt sich nicht im Voraus eintragen.' });

  const alt = db.prepare('SELECT * FROM anwesenheit WHERE kind_id = ? AND datum = ?').get(kind.id, datum) || {};
  const neu = { gebracht: alt.gebracht || null, abgeholt: alt.abgeholt || null, abgeholt_von: alt.abgeholt_von || '', notiz: alt.notiz || '' };
  if (e.jetzt === 'gebracht' || e.jetzt === 'abgeholt') {
    if (datum !== heute) return res.status(400).json({ error: 'Die aktuelle Uhrzeit gilt nur für heute.' });
    neu[e.jetzt] = uhrJetzt();
  }
  for (const k of ['gebracht', 'abgeholt']) {
    if (e[k] === undefined) continue;
    if (e[k] === null || e[k] === '') neu[k] = null;
    else if (!istUhrzeit(e[k])) return res.status(400).json({ error: 'Uhrzeit: erwartet HH:MM (z. B. 07:45).' });
    else neu[k] = e[k];
  }
  if (e.abgeholt_von !== undefined) { neu.abgeholt_von = b.text(e.abgeholt_von, 80); if (neu.abgeholt_von === null) return res.status(400).json({ error: 'Abgeholt von: der Text ist zu lang.' }); }
  if (e.notiz !== undefined) { neu.notiz = b.text(e.notiz, 300); if (neu.notiz === null) return res.status(400).json({ error: 'Die Notiz ist zu lang (höchstens 300 Zeichen).' }); }
  if (neu.abgeholt && !neu.gebracht) return res.status(400).json({ error: 'Bitte zuerst eintragen, wann das Kind gebracht wurde.' });
  // Gleiche Minute ist erlaubt (ein Kind, das an der Tür gleich wieder mitgenommen wird, zählt mit 0:00) —
  // nur ein Abholen VOR dem Bringen ist ein Tippfehler.
  if (neu.gebracht && neu.abgeholt && neu.abgeholt < neu.gebracht) return res.status(400).json({ error: 'Die Abholzeit liegt vor der Bringzeit.' });

  const leer = !neu.gebracht && !neu.abgeholt && !neu.abgeholt_von && !neu.notiz;
  if (leer) db.prepare('DELETE FROM anwesenheit WHERE kind_id = ? AND datum = ?').run(kind.id, datum);
  else {
    db.prepare(`INSERT INTO anwesenheit (kind_id, datum, gebracht, abgeholt, abgeholt_von, notiz, geaendert_von, geaendert_am) VALUES (?, ?, ?, ?, ?, ?, ?, ${JETZT})
      ON CONFLICT(kind_id, datum) DO UPDATE SET gebracht = excluded.gebracht, abgeholt = excluded.abgeholt, abgeholt_von = excluded.abgeholt_von,
        notiz = excluded.notiz, geaendert_von = excluded.geaendert_von, geaendert_am = excluded.geaendert_am`)
      .run(kind.id, datum, neu.gebracht, neu.abgeholt, neu.abgeholt_von, neu.notiz, req.user.id);
  }
  // Mit dem Abholen ist eine Abholmeldung für diesen Tag erledigt — sie zählt dann nicht mehr als offen.
  if (neu.abgeholt) db.prepare(`UPDATE abholungen SET gesehen_am = COALESCE(gesehen_am, ${JETZT}), gesehen_von = COALESCE(gesehen_von, ?) WHERE kind_id = ? AND datum = ?`).run(req.user.id, kind.id, datum);
  // Ein NACHTRAG (anderer Tag als heute) ändert, was im Stundennachweis steht — das gehört ins Protokoll.
  // Das tägliche Antippen nicht: zwei Zeilen je Kind und Tag wären nur Rauschen.
  if (datum !== heute && (alt.gebracht || null) + '|' + (alt.abgeholt || null) !== neu.gebracht + '|' + neu.abgeholt) {
    audit(req, 'anwesenheit_nachtrag', `${b.kindName(kind)} am ${b.datumText(datum)}: ${alt.gebracht || '–'}–${alt.abgeholt || '–'} → ${neu.gebracht || '–'}–${neu.abgeholt || '–'}`);
  }
  broadcast('tag', tab(req));
  res.json({ anwesenheit: leer ? null : neu });
});

// ════════════════════════════════════════════════════════════════════════════════════════════
// Abholmeldungen
// ════════════════════════════════════════════════════════════════════════════════════════════
const abholungen = express.Router();

abholungen.get('/', authenticate, (req, res) => {
  const db = getDb();
  const heute = berlinHeute();
  const von = istDatum(req.query.von) ? req.query.von : heute;
  const bis = istDatum(req.query.bis) ? req.query.bis : b.tagPlus(von, 60);
  const kinder = rechte.kinderVon(db, req.user);
  if (!kinder.length) return res.json({ abholungen: [] });
  const namen = new Map(kinder.map(k => [k.id, b.kindName(k)]));
  const zeilen = db.prepare(`SELECT * FROM abholungen WHERE datum >= ? AND datum <= ? AND kind_id IN (${kinder.map(() => '?').join(',')}) ORDER BY datum, id`)
    .all(von, bis, ...kinder.map(k => k.id));
  res.json({ abholungen: zeilen.map(z => ({ id: z.id, kind_id: z.kind_id, kind: namen.get(z.kind_id), datum: z.datum, wer: z.wer, uhrzeit: z.uhrzeit, kommentar: z.kommentar || '', gesehen: !!z.gesehen_am })) });
});

// Melden — je Kind und Tag EINE Meldung: Eine zweite ersetzt die erste („doch nicht Oma, sondern Papa").
abholungen.post('/', authenticate, (req, res) => {
  const db = getDb();
  const e = req.body || {};
  const kind = rechte.kindFuer(db, req.user, e.kind_id);
  if (!kind) return res.status(404).json({ error: 'Kind nicht gefunden' });
  const heute = berlinHeute();
  const datum = String(e.datum || heute);
  if (!istDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum' });
  if (datum < heute) return res.status(400).json({ error: 'Dieser Tag ist schon vorbei.' });
  const wer = b.text(e.wer, 80);
  if (!wer) return res.status(400).json({ error: 'Bitte gib an, wer abholt.' });
  const uhrzeit = e.uhrzeit ? String(e.uhrzeit) : null;
  if (uhrzeit && !istUhrzeit(uhrzeit)) return res.status(400).json({ error: 'Uhrzeit: erwartet HH:MM.' });
  const kommentar = b.text(e.kommentar, 300);
  if (kommentar === null) return res.status(400).json({ error: 'Der Hinweis ist zu lang (höchstens 300 Zeichen).' });

  const da = db.prepare('SELECT id FROM abholungen WHERE kind_id = ? AND datum = ?').get(kind.id, datum);
  let id;
  if (da) {
    db.prepare('UPDATE abholungen SET wer = ?, uhrzeit = ?, kommentar = ?, created_by = ?, gesehen_am = NULL, gesehen_von = NULL WHERE id = ?').run(wer, uhrzeit, kommentar, req.user.id, da.id);
    id = da.id;
  } else {
    id = db.prepare('INSERT INTO abholungen (kind_id, datum, wer, uhrzeit, kommentar, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(kind.id, datum, wer, uhrzeit, kommentar, req.user.id).lastInsertRowid;
  }
  // Was vereinbart war, muss später belegbar sein — wer hat wann gesagt, wer abholen darf.
  audit(req, 'abholung_gemeldet', `${b.kindName(kind)} am ${b.datumText(datum)}: ${wer}${uhrzeit ? ' um ' + uhrzeit : ''}`);
  broadcast('tag', tab(req));
  res.status(201).json({ id });

  if (rechte.istEltern(req.user)) {
    push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
      title: `Abholung ${datum === heute ? 'heute' : 'am ' + b.datumKurz(datum)}: ${kind.vorname}`,
      body: `${wer} holt ab${uhrzeit ? ' um ' + uhrzeit : ''}${kommentar ? ' — ' + kommentar : ''}`,
      url: '/#/heute', ziel: { art: 'tag', id: kind.id, datum }, dringend: datum === heute,
    }, req.user.id);
  }
});

abholungen.post('/:id/gesehen', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const r = db.prepare(`UPDATE abholungen SET gesehen_am = ${JETZT}, gesehen_von = ? WHERE id = ? AND gesehen_am IS NULL`).run(req.user.id, req.params.id);
  if (r.changes) broadcast('tag', tab(req));
  res.json({ success: true });
});

abholungen.delete('/:id', authenticate, (req, res) => {
  const db = getDb();
  const z = db.prepare('SELECT * FROM abholungen WHERE id = ?').get(req.params.id);
  const kind = z && rechte.kindFuer(db, req.user, z.kind_id);
  if (!kind) return res.status(404).json({ error: 'Meldung nicht gefunden' });
  if (rechte.istEltern(req.user) && z.datum < berlinHeute()) return res.status(400).json({ error: 'Dieser Tag ist schon vorbei.' });
  db.prepare('DELETE FROM abholungen WHERE id = ?').run(z.id);
  audit(req, 'abholung_zurueckgenommen', `${b.kindName(kind)} am ${b.datumText(z.datum)}: ${z.wer}`);
  broadcast('tag', tab(req));
  res.json({ success: true });
  if (rechte.istEltern(req.user)) {
    push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
      title: `Abholung zurückgenommen: ${kind.vorname}`,
      body: `${b.datumText(z.datum)}: doch nicht ${z.wer}`,
      url: '/#/heute', ziel: { art: 'tag', id: kind.id, datum: z.datum },
    }, req.user.id);
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════════
// Tagesnotizen
// ════════════════════════════════════════════════════════════════════════════════════════════
const tagesnotizen = express.Router();
const ESSEN = ['', 'gut', 'mittel', 'wenig', 'nichts'];
const STIMMUNG = ['', 'froehlich', 'ausgeglichen', 'muede', 'weinerlich', 'kraenklich'];

const notizAusgeben = (z, namen) => ({ kind_id: z.kind_id, kind: namen.get(z.kind_id), datum: z.datum, essen: z.essen || '', schlaf_von: z.schlaf_von,
  schlaf_bis: z.schlaf_bis, stimmung: z.stimmung || '', text: z.text || '', updated_at: z.updated_at });

// Notizen der sichtbaren Kinder in einem Zeitraum (Vorgabe: die letzten 14 Tage)
tagesnotizen.get('/', authenticate, (req, res) => {
  const db = getDb();
  const heute = berlinHeute();
  const bis = istDatum(req.query.bis) ? req.query.bis : heute;
  const von = istDatum(req.query.von) ? req.query.von : b.tagPlus(bis, -13);
  let kinder = rechte.kinderVon(db, req.user);
  if (req.query.kind_id) kinder = kinder.filter(k => k.id === Number(req.query.kind_id));
  if (!kinder.length) return res.json({ notizen: [] });
  const namen = new Map(kinder.map(k => [k.id, b.kindName(k)]));
  const zeilen = db.prepare(`SELECT * FROM tagesnotizen WHERE datum >= ? AND datum <= ? AND kind_id IN (${kinder.map(() => '?').join(',')}) ORDER BY datum DESC, kind_id`)
    .all(von, bis, ...kinder.map(k => k.id));
  res.json({ notizen: zeilen.map(z => notizAusgeben(z, namen)) });
});

// Schreiben (Team). Leere Notiz = es gibt keine. Die Eltern bekommen EINE Meldung je Kind und Tag —
// beim ersten Speichern; wer mittags „gut gegessen" und nachmittags den Rest einträgt, stört nur einmal.
tagesnotizen.put('/:kindId/:datum', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const kind = rechte.kindFuer(db, req.user, req.params.kindId);
  if (!kind) return res.status(404).json({ error: 'Kind nicht gefunden' });
  const datum = req.params.datum;
  if (!istDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum' });
  if (datum > berlinHeute()) return res.status(400).json({ error: 'Eine Tagesnotiz gibt es erst, wenn der Tag da ist.' });
  const e = req.body || {};
  const essen = String(e.essen || ''), stimmung = String(e.stimmung || '');
  if (!ESSEN.includes(essen) || !STIMMUNG.includes(stimmung)) return res.status(400).json({ error: 'Unbekannte Auswahl.' });
  const schlafVon = e.schlaf_von || null, schlafBis = e.schlaf_bis || null;
  if ((schlafVon && !istUhrzeit(schlafVon)) || (schlafBis && !istUhrzeit(schlafBis))) return res.status(400).json({ error: 'Schlaf: erwartet HH:MM.' });
  if (schlafVon && schlafBis && schlafBis <= schlafVon) return res.status(400).json({ error: 'Schlaf: Das Ende muss nach dem Beginn liegen.' });
  const text = b.text(e.text, 2000);
  if (text === null) return res.status(400).json({ error: 'Der Text ist zu lang (höchstens 2000 Zeichen).' });

  const alt = db.prepare('SELECT * FROM tagesnotizen WHERE kind_id = ? AND datum = ?').get(kind.id, datum);
  if (!essen && !stimmung && !schlafVon && !schlafBis && !text) {
    if (alt) { db.prepare('DELETE FROM tagesnotizen WHERE kind_id = ? AND datum = ?').run(kind.id, datum); broadcast('tagesnotiz', tab(req)); }
    return res.json({ notiz: null });
  }
  const gleich = alt && (alt.essen || '') === essen && (alt.stimmung || '') === stimmung && (alt.schlaf_von || null) === schlafVon
    && (alt.schlaf_bis || null) === schlafBis && (alt.text || '') === text;
  if (!gleich) {
    db.prepare(`INSERT INTO tagesnotizen (kind_id, datum, essen, schlaf_von, schlaf_bis, stimmung, text, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(kind_id, datum) DO UPDATE SET essen = excluded.essen, schlaf_von = excluded.schlaf_von, schlaf_bis = excluded.schlaf_bis,
        stimmung = excluded.stimmung, text = excluded.text, updated_at = ${JETZT}, updated_by = excluded.updated_by`)
      .run(kind.id, datum, essen, schlafVon, schlafBis, stimmung, text, req.user.id, req.user.id);
    broadcast('tagesnotiz', tab(req));
  }
  const z = db.prepare('SELECT * FROM tagesnotizen WHERE kind_id = ? AND datum = ?').get(kind.id, datum);
  res.json({ notiz: notizAusgeben(z, new Map([[kind.id, b.kindName(kind)]])) });

  if (!z.gemeldet) {
    db.prepare('UPDATE tagesnotizen SET gemeldet = 1 WHERE kind_id = ? AND datum = ?').run(kind.id, datum);
    push.notifyUsers(db, rechte.elternIds(db, kind.familie_id), 'tagesnotiz', {
      title: `Tagesnotiz für ${kind.vorname}`,
      body: datum === berlinHeute() ? 'Ein paar Zeilen zum heutigen Tag.' : `Ein paar Zeilen zum ${b.datumText(datum)}.`,
      url: '/#/tagesnotizen', ziel: { art: 'tagesnotiz', id: kind.id, datum },
    }, req.user.id);
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════════
// Vorrat
// ════════════════════════════════════════════════════════════════════════════════════════════
const vorrat = express.Router();

function vorratAusgeben(db, zeilen, kinder) {
  const namen = new Map(kinder.map(k => [k.id, k]));
  const wer = (id) => (id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(id) || {}).name || 'Gelöschtes Konto' : null);
  return zeilen.map(z => ({ id: z.id, kind_id: z.kind_id, kind: b.kindName(namen.get(z.kind_id)), vorname: namen.get(z.kind_id).vorname, text: z.text, status: z.status,
    created_at: z.created_at, von: wer(z.created_by), gebracht_am: z.gebracht_am, gebracht_von: wer(z.gebracht_von), erledigt_am: z.erledigt_am }));
}

// Offenes und Gebrachtes vollständig, Erledigtes der letzten 60 Tage
vorrat.get('/', authenticate, (req, res) => {
  const db = getDb();
  const kinder = rechte.kinderVon(db, req.user);
  if (!kinder.length) return res.json({ vorrat: [] });
  const zeilen = db.prepare(`SELECT * FROM vorrat WHERE kind_id IN (${kinder.map(() => '?').join(',')})
    AND (status != 'erledigt' OR erledigt_am > datetime('now', '-60 days')) ORDER BY CASE status WHEN 'offen' THEN 0 WHEN 'gebracht' THEN 1 ELSE 2 END, created_at DESC`)
    .all(...kinder.map(k => k.id));
  res.json({ vorrat: vorratAusgeben(db, zeilen, kinder) });
});

// Bitten (Team) — auch für mehrere Kinder auf einmal („alle brauchen Sonnencreme")
vorrat.post('/', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const e = req.body || {};
  const text = b.text(e.text, 120);
  if (!text) return res.status(400).json({ error: text === null ? 'Der Text ist zu lang (höchstens 120 Zeichen).' : 'Bitte gib an, was gebraucht wird.' });
  const ids = [...new Set((Array.isArray(e.kind_ids) ? e.kind_ids : [e.kind_id]).map(Number).filter(Boolean))];
  const kinder = ids.map(id => rechte.kindFuer(db, req.user, id));
  if (!ids.length || kinder.some(k => !k)) return res.status(400).json({ error: 'Bitte wähle mindestens ein Kind.' });
  const neu = [];
  for (const kind of kinder) {
    // Dieselbe Bitte, die für dieses Kind schon offen ist, nicht doppelt anlegen
    if (db.prepare("SELECT 1 FROM vorrat WHERE kind_id = ? AND status = 'offen' AND LOWER(text) = LOWER(?)").get(kind.id, text)) continue;
    db.prepare('INSERT INTO vorrat (kind_id, text, created_by, updated_by) VALUES (?, ?, ?, ?)').run(kind.id, text, req.user.id, req.user.id);
    neu.push(kind);
  }
  broadcast('vorrat', tab(req));
  res.status(201).json({ angelegt: neu.length, schon_offen: kinder.length - neu.length });
  for (const kind of neu) {
    push.notifyUsers(db, rechte.elternIds(db, kind.familie_id), 'vorrat', {
      title: `Bitte mitbringen für ${kind.vorname}`,
      body: text,
      url: '/#/vorrat', ziel: { art: 'vorrat', id: kind.id },
    }, req.user.id);
  }
});

function vorratZeile(db, req, res) {
  const z = db.prepare('SELECT * FROM vorrat WHERE id = ?').get(req.params.id);
  const kind = z && rechte.kindFuer(db, req.user, z.kind_id);
  if (!kind) { res.status(404).json({ error: 'Eintrag nicht gefunden' }); return null; }
  return { z, kind };
}

// „Gebracht" — die Eltern (oder das Team, wenn es die Tüte an der Tür entgegennimmt)
vorrat.post('/:id/gebracht', authenticate, (req, res) => {
  const db = getDb();
  const v = vorratZeile(db, req, res); if (!v) return;
  if (v.z.status !== 'offen') return res.status(409).json({ error: 'Das ist schon abgehakt.' });
  // Das Team hakt gleich ganz ab — es muss sich nicht selbst etwas bestätigen.
  if (rechte.istTeam(req.user)) {
    db.prepare(`UPDATE vorrat SET status = 'erledigt', erledigt_von = ?, erledigt_am = ${JETZT}, updated_at = ${JETZT}, updated_by = ? WHERE id = ?`).run(req.user.id, req.user.id, v.z.id);
  } else {
    db.prepare(`UPDATE vorrat SET status = 'gebracht', gebracht_von = ?, gebracht_am = ${JETZT}, updated_at = ${JETZT}, updated_by = ? WHERE id = ?`).run(req.user.id, req.user.id, v.z.id);
  }
  broadcast('vorrat', tab(req));
  res.json({ success: true });
  if (rechte.istEltern(req.user)) {
    push.notifyUsers(db, rechte.betreuungIds(db), 'vorrat', {
      title: `Mitgebracht: ${v.z.text}`,
      body: `${req.user.name} für ${v.kind.vorname}`,
      url: '/#/vorrat', ziel: { art: 'vorrat', id: v.kind.id },
    }, req.user.id);
  }
});

// „Angekommen" (Team): Das Gebrachte ist da — der Eintrag wandert in den Verlauf.
vorrat.post('/:id/erledigt', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const v = vorratZeile(db, req, res); if (!v) return;
  if (v.z.status === 'erledigt') return res.status(409).json({ error: 'Das ist schon erledigt.' });
  db.prepare(`UPDATE vorrat SET status = 'erledigt', erledigt_von = ?, erledigt_am = ${JETZT}, updated_at = ${JETZT}, updated_by = ? WHERE id = ?`).run(req.user.id, req.user.id, v.z.id);
  broadcast('vorrat', tab(req));
  res.json({ success: true });
});

// Zurück auf „offen": versehentlich abgehakt (Eltern nur ihr eigenes „gebracht"), oder es war doch nicht dabei (Team).
vorrat.post('/:id/offen', authenticate, (req, res) => {
  const db = getDb();
  const v = vorratZeile(db, req, res); if (!v) return;
  if (v.z.status === 'offen') return res.status(409).json({ error: 'Das ist schon offen.' });
  if (rechte.istEltern(req.user) && v.z.status !== 'gebracht') return res.status(403).json({ error: 'Das hat die Betreuung schon abgeschlossen.' });
  db.prepare(`UPDATE vorrat SET status = 'offen', gebracht_von = NULL, gebracht_am = NULL, erledigt_von = NULL, erledigt_am = NULL, updated_at = ${JETZT}, updated_by = ? WHERE id = ?`).run(req.user.id, v.z.id);
  broadcast('vorrat', tab(req));
  res.json({ success: true });
  if (rechte.istTeam(req.user)) {
    push.notifyUsers(db, rechte.elternIds(db, v.kind.familie_id), 'vorrat', {
      title: `Fehlt noch für ${v.kind.vorname}`, body: v.z.text, url: '/#/vorrat', ziel: { art: 'vorrat', id: v.kind.id },
    }, req.user.id);
  }
});

vorrat.delete('/:id', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const v = vorratZeile(db, req, res); if (!v) return;
  db.prepare('DELETE FROM vorrat WHERE id = ?').run(v.z.id);
  broadcast('vorrat', tab(req));
  res.json({ success: true });
});

module.exports = { tag, abholungen, tagesnotizen, vorrat, tagesUebersicht, ESSEN, STIMMUNG };
