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

/**
 * Wer ein Kind dieser Familie abholen darf: die Eltern (Konten der Familie) und die Bezugspersonen mit Haken.
 * `text` ist, was in „abgeholt von" eingetragen wird; `konto` die Nummer des Zugangs, falls es einen gibt (Profilbild).
 */
function abholberechtigte(db, familieId) {
  const eltern = db.prepare("SELECT id, name FROM users WHERE familie_id = ? AND role = 'eltern' AND COALESCE(active, 1) = 1 ORDER BY name COLLATE NOCASE").all(familieId)
    .map(u => ({ name: u.name, beziehung: '', text: u.name, konto: u.id, eltern: true }));
  const bezug = db.prepare(`SELECT b.name, b.beziehung, b.user_id, u.name AS konto_name FROM bezugspersonen b LEFT JOIN users u ON u.id = b.user_id
    WHERE b.familie_id = ? AND b.abholen = 1 ORDER BY b.id`).all(familieId)
    .map(z => { const name = z.konto_name || z.name; return { name, beziehung: z.beziehung || '', text: z.beziehung ? `${name} (${z.beziehung})` : name, konto: z.user_id || null, eltern: false }; });
  return [...eltern, ...bezug.filter(x => !eltern.some(e => e.konto && e.konto === x.konto))];
}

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
  // Wer darf abholen? Die Eltern der Familie und ihre Bezugspersonen mit „darf abholen" — mit Konto (für das Bild) oder ohne.
  const abholerJeFamilie = new Map();
  for (const fid of new Set(kinder.map(k => k.familie_id))) abholerJeFamilie.set(fid, abholberechtigte(db, fid));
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
      abholung: h ? { id: h.id, wer: h.wer, uhrzeit: h.uhrzeit, kommentar: h.kommentar || '', gesehen: !!h.gesehen_am,
        offen: h.status === 'offen', vom_team: !!h.vom_team, konto: h.uebernommen_von || null } : null,
      abholberechtigte: abholerJeFamilie.get(k.familie_id) || [],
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
    if (e.jetzt === 'abgeholt' && !neu.abgeholt_von && e.abgeholt_von === undefined) {
      const gemeldet = db.prepare("SELECT wer FROM abholungen WHERE kind_id = ? AND datum = ? AND status = 'fest'").get(kind.id, datum);
      if (gemeldet && gemeldet.wer) neu.abgeholt_von = gemeldet.wer;
    }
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
// Je Kind und Tag EINE Zeile. Entweder steht fest, wer kommt (status 'fest') — von den Eltern mitgeteilt
// oder von jemandem übernommen —, oder es läuft eine ANFRAGE (status 'offen'): „Wer kann abholen?" ging an alle
// der Familie, die abholen dürfen; wer zuerst übernimmt, steht danach drin.
//
// Wer darf was:
//   mitteilen („Oma holt ab")   Eltern der Familie und das Team; eine Bezugsperson nur für sich selbst
//   anfragen („Wer kann?")       Eltern der Familie und das Team (dessen Anfrage kommt immer an)
//   übernehmen                   jedes Konto der Familie mit „darf abholen"
//   wieder freigeben             wer übernommen hat
//   zurücknehmen (löschen)       Eltern der Familie und das Team
const abholungen = express.Router();

const abholungAusgeben = (z, user, kindName) => ({ id: z.id, kind_id: z.kind_id, kind: kindName, datum: z.datum, wer: z.wer, uhrzeit: z.uhrzeit,
  kommentar: z.kommentar || '', gesehen: !!z.gesehen_am, offen: z.status === 'offen', vom_team: !!z.vom_team, ich: !!z.uebernommen_von && z.uebernommen_von === user.id });

/** Wie dieses Konto in dieser Familie heißt: „Helga Sommer (Oma)" — Eltern ohne Zusatz. */
function nameInFamilie(db, user, familieId) {
  const v = rechte.verbindungZu(db, user, familieId);
  if (v && v.art === 'bezug') {
    const z = db.prepare('SELECT beziehung FROM bezugspersonen WHERE id = ?').get(v.bezug_id);
    if (z && z.beziehung) return `${user.name} (${z.beziehung})`;
  }
  return user.name;
}
const wannText = (datum, heute) => (datum === heute ? 'heute' : 'am ' + b.datumKurz(datum));
// Bittet die BETREUUNG ums Abholen (krank geworden), darf die Meldung an keinem Schalter hängen bleiben: Sie geht
// ohne Kategorie raus (push.js filtert dann nicht) und bringt ihr Zeichen selbst mit.
const ABHOL_ZEICHEN = '/icons/cat-abholen.png';
const abholKategorie = (vomTeam) => (vomTeam ? null : 'abholen');
/** Alle der Familie, die abholen dürfen und einen Zugang haben. */
const abholKonten = (db, familieId) => rechte.familieKontoIds(db, familieId, 'abholen');

/** Eingaben prüfen, die Mitteilung und Anfrage gemeinsam haben. Liefert { kind, datum, uhrzeit, kommentar, heute } oder null (Antwort ist dann gesendet). */
function abholEingabe(db, req, res) {
  const e = req.body || {};
  const kind = rechte.kindFuer(db, req.user, e.kind_id, 'abholen');
  if (!kind) { res.status(404).json({ error: 'Kind nicht gefunden' }); return null; }
  const heute = berlinHeute();
  const datum = String(e.datum || heute);
  if (!istDatum(datum)) { res.status(400).json({ error: 'Ungültiges Datum' }); return null; }
  if (datum < heute) { res.status(400).json({ error: 'Dieser Tag ist schon vorbei.' }); return null; }
  const uhrzeit = e.uhrzeit ? String(e.uhrzeit) : null;
  if (uhrzeit && !istUhrzeit(uhrzeit)) { res.status(400).json({ error: 'Uhrzeit: erwartet HH:MM.' }); return null; }
  const kommentar = b.text(e.kommentar, 300);
  if (kommentar === null) { res.status(400).json({ error: 'Der Hinweis ist zu lang (höchstens 300 Zeichen).' }); return null; }
  return { kind, datum, uhrzeit, kommentar, heute, e };
}

abholungen.get('/', authenticate, (req, res) => {
  const db = getDb();
  const heute = berlinHeute();
  const von = istDatum(req.query.von) ? req.query.von : heute;
  const bis = istDatum(req.query.bis) ? req.query.bis : b.tagPlus(von, 60);
  const kinder = rechte.kinderVon(db, req.user, 'abholen');
  if (!kinder.length) return res.json({ abholungen: [] });
  const namen = new Map(kinder.map(k => [k.id, b.kindName(k)]));
  const zeilen = db.prepare(`SELECT * FROM abholungen WHERE datum >= ? AND datum <= ? AND kind_id IN (${kinder.map(() => '?').join(',')}) ORDER BY datum, id`)
    .all(von, bis, ...kinder.map(k => k.id));
  res.json({ abholungen: zeilen.map(z => abholungAusgeben(z, req.user, namen.get(z.kind_id))) });
});

// Mitteilen — je Kind und Tag EINE Zeile: Eine zweite Mitteilung ersetzt die erste („doch nicht Oma, sondern Papa"),
// und sie beantwortet auch eine offene Anfrage.
abholungen.post('/', authenticate, (req, res) => {
  const db = getDb();
  const x = abholEingabe(db, req, res); if (!x) return;
  const { kind, datum, uhrzeit, kommentar, heute, e } = x;
  const v = rechte.verbindungZu(db, req.user, kind.familie_id);
  const nurSelbst = !!v && v.art === 'bezug';   // eine Bezugsperson sagt nur von sich, dass sie kommt
  const wer = nurSelbst ? nameInFamilie(db, req.user, kind.familie_id) : b.text(e.wer, 80);
  if (!wer) return res.status(400).json({ error: 'Bitte gib an, wer abholt.' });

  const da = db.prepare('SELECT id, status, wer, uebernommen_von FROM abholungen WHERE kind_id = ? AND datum = ?').get(kind.id, datum);
  // Was die Eltern (oder jemand anderes) schon fest ausgemacht haben, wirft eine Bezugsperson nicht um
  if (nurSelbst && da && da.status === 'fest' && da.uebernommen_von !== req.user.id) {
    return res.status(409).json({ error: `Für diesen Tag steht schon fest: ${da.wer} holt ab. Ändern können das die Eltern oder die Betreuung.` });
  }
  const selbst = nurSelbst ? req.user.id : null;
  let id;
  if (da) {
    db.prepare(`UPDATE abholungen SET wer = ?, uhrzeit = ?, kommentar = ?, created_by = ?, gesehen_am = NULL, gesehen_von = NULL,
      status = 'fest', vom_team = 0, uebernommen_von = ?, uebernommen_am = ${selbst ? JETZT : 'NULL'}, erinnert_am = NULL WHERE id = ?`).run(wer, uhrzeit, kommentar, req.user.id, selbst, da.id);
    id = da.id;
  } else {
    id = db.prepare(`INSERT INTO abholungen (kind_id, datum, wer, uhrzeit, kommentar, created_by, status, uebernommen_von, uebernommen_am)
      VALUES (?, ?, ?, ?, ?, ?, 'fest', ?, ${selbst ? JETZT : 'NULL'})`).run(kind.id, datum, wer, uhrzeit, kommentar, req.user.id, selbst).lastInsertRowid;
  }
  // Was vereinbart war, muss später belegbar sein — wer hat wann gesagt, wer abholen darf.
  audit(req, 'abholung_gemeldet', `${b.kindName(kind)} am ${b.datumText(datum)}: ${wer}${uhrzeit ? ' um ' + uhrzeit : ''}`);
  broadcast('tag', tab(req));
  res.status(201).json({ id });

  const text = `${wer} holt ab${uhrzeit ? ' um ' + uhrzeit : ''}${kommentar ? ' — ' + kommentar : ''}`;
  if (rechte.istEltern(req.user)) {
    push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
      title: `Abholung ${wannText(datum, heute)}: ${kind.vorname}`, body: text,
      url: '/#/heute', ziel: { art: 'tag', id: kind.id, datum }, dringend: datum === heute,
    }, req.user.id);
  }
  // Die übrigen der Familie erfahren es auch — sonst steht einer umsonst vor der Tür
  push.notifyUsers(db, abholKonten(db, kind.familie_id), 'abholen', {
    title: `${kind.vorname}: Abholung ${wannText(datum, heute)}`, body: text, url: '/#/start', ziel: { art: 'abholen', id: kind.id },
  }, req.user.id);
});

// Anfragen: „Wer kann abholen?" — an alle der Familie, die abholen dürfen. Vom Team gestellt („Emma hat Fieber")
// kommt die Meldung immer an, auch bei abgeschalteter Kategorie.
abholungen.post('/anfrage', authenticate, (req, res) => {
  const db = getDb();
  const x = abholEingabe(db, req, res); if (!x) return;
  const { kind, datum, uhrzeit, kommentar, heute } = x;
  const team = rechte.istTeam(req.user);
  if (!team && !rechte.istElternIn(db, req.user, kind.familie_id)) return res.status(403).json({ error: 'Anfragen können die Eltern und die Betreuung.' });
  const da = db.prepare('SELECT id FROM abholungen WHERE kind_id = ? AND datum = ?').get(kind.id, datum);
  let id;
  if (da) {
    db.prepare(`UPDATE abholungen SET wer = '', uhrzeit = ?, kommentar = ?, created_by = ?, created_at = ${JETZT}, gesehen_am = NULL, gesehen_von = NULL,
      status = 'offen', vom_team = ?, uebernommen_von = NULL, uebernommen_am = NULL, erinnert_am = NULL WHERE id = ?`).run(uhrzeit, kommentar, req.user.id, team ? 1 : 0, da.id);
    id = da.id;
  } else {
    id = db.prepare(`INSERT INTO abholungen (kind_id, datum, wer, uhrzeit, kommentar, created_by, status, vom_team) VALUES (?, ?, '', ?, ?, ?, 'offen', ?)`)
      .run(kind.id, datum, uhrzeit, kommentar, req.user.id, team ? 1 : 0).lastInsertRowid;
  }
  const empfaenger = abholKonten(db, kind.familie_id).filter(uid => uid !== req.user.id);
  audit(req, 'abholung_angefragt', `${b.kindName(kind)} am ${b.datumText(datum)}${uhrzeit ? ' um ' + uhrzeit : ''}${kommentar ? ' — ' + kommentar : ''} · an ${empfaenger.length} ${empfaenger.length === 1 ? 'Zugang' : 'Zugänge'}`);
  broadcast('tag', tab(req));
  // `empfaenger`: an wie viele Zugänge die Frage ging — bei 0 muss man zum Telefon greifen, das sagt die Oberfläche dann
  res.status(201).json({ id, empfaenger: empfaenger.length });

  push.notifyUsers(db, empfaenger, abholKategorie(team), {
    icon: ABHOL_ZEICHEN,
    title: `Wer kann ${kind.vorname} ${wannText(datum, heute)} abholen?`,
    body: `${team ? 'Die Betreuung bittet darum' : req.user.name + ' fragt'}${uhrzeit ? ' — um ' + uhrzeit : ''}${kommentar ? ': ' + kommentar : '.'}`,
    url: '/#/start', ziel: { art: 'abholen', id: kind.id }, dringend: team || datum === heute,
  }, req.user.id);
  if (!team) {
    push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
      title: `Abholung ${wannText(datum, heute)} noch offen: ${kind.vorname}`,
      body: `${req.user.name} fragt in der Familie, wer abholen kann.${kommentar ? ' ' + kommentar : ''}`,
      url: '/#/heute', ziel: { art: 'tag', id: kind.id, datum },
    }, req.user.id);
  }
});

/** Die Zeile und ihr Kind, sofern dieses Konto dort abholen darf (oder zum Team gehört). */
function abholZeile(db, req, res) {
  const z = db.prepare('SELECT * FROM abholungen WHERE id = ?').get(req.params.id);
  const kind = z && rechte.kindFuer(db, req.user, z.kind_id, 'abholen');
  if (!kind) { res.status(404).json({ error: 'Meldung nicht gefunden' }); return null; }
  return { z, kind };
}

// Übernehmen: „Ich hole ab." Wer zuerst tippt, hat es — der Zweite bekommt gesagt, wer schneller war.
abholungen.post('/:id/uebernehmen', authenticate, (req, res) => {
  const db = getDb();
  const x = abholZeile(db, req, res); if (!x) return;
  const { z, kind } = x;
  if (rechte.istTeam(req.user)) return res.status(403).json({ error: 'Übernehmen kann nur jemand aus der Familie.' });
  const heute = berlinHeute();
  if (z.datum < heute) return res.status(400).json({ error: 'Dieser Tag ist schon vorbei.' });
  const uhrzeit = (req.body || {}).uhrzeit ? String(req.body.uhrzeit) : (z.uhrzeit || null);
  if (uhrzeit && !istUhrzeit(uhrzeit)) return res.status(400).json({ error: 'Uhrzeit: erwartet HH:MM.' });
  const wer = nameInFamilie(db, req.user, kind.familie_id);
  const r = db.prepare(`UPDATE abholungen SET wer = ?, uhrzeit = ?, status = 'fest', uebernommen_von = ?, uebernommen_am = ${JETZT},
    gesehen_am = NULL, gesehen_von = NULL WHERE id = ? AND status = 'offen'`).run(wer, uhrzeit, req.user.id, z.id);
  if (!r.changes) {
    const jetzt = db.prepare('SELECT wer FROM abholungen WHERE id = ?').get(z.id);
    return res.status(409).json({ error: jetzt && jetzt.wer ? `${jetzt.wer} hat schon übernommen.` : 'Das ist schon geklärt.' });
  }
  audit(req, 'abholung_uebernommen', `${b.kindName(kind)} am ${b.datumText(z.datum)}: ${wer}${uhrzeit ? ' um ' + uhrzeit : ''}`);
  broadcast('tag', tab(req));
  res.json({ success: true, wer, uhrzeit });

  const payload = { title: `${wer} holt ${kind.vorname} ab`, body: `${z.datum === heute ? 'Heute' : b.datumText(z.datum)}${uhrzeit ? ' um ' + uhrzeit : ''} — damit ist es geklärt.` };
  push.notifyUsers(db, abholKonten(db, kind.familie_id), 'abholen', { ...payload, url: '/#/start', ziel: { art: 'abholen', id: kind.id } }, req.user.id);
  push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', { ...payload, url: '/#/heute', ziel: { art: 'tag', id: kind.id, datum: z.datum }, dringend: z.datum === heute }, req.user.id);
});

// Wieder freigeben: „Kann doch nicht." Die Anfrage ist wieder offen und geht noch einmal an alle.
abholungen.post('/:id/freigeben', authenticate, (req, res) => {
  const db = getDb();
  const x = abholZeile(db, req, res); if (!x) return;
  const { z, kind } = x;
  if (z.status !== 'fest' || z.uebernommen_von !== req.user.id) return res.status(403).json({ error: 'Freigeben kann nur, wer übernommen hat.' });
  const heute = berlinHeute();
  if (z.datum < heute) return res.status(400).json({ error: 'Dieser Tag ist schon vorbei.' });
  db.prepare(`UPDATE abholungen SET wer = '', status = 'offen', uebernommen_von = NULL, uebernommen_am = NULL, created_at = ${JETZT},
    gesehen_am = NULL, gesehen_von = NULL, erinnert_am = NULL WHERE id = ?`).run(z.id);
  audit(req, 'abholung_freigegeben', `${b.kindName(kind)} am ${b.datumText(z.datum)}: ${z.wer} kann doch nicht`);
  broadcast('tag', tab(req));
  res.json({ success: true });

  push.notifyUsers(db, abholKonten(db, kind.familie_id), abholKategorie(z.vom_team), {
    icon: ABHOL_ZEICHEN,
    title: `Wieder offen: Wer kann ${kind.vorname} ${wannText(z.datum, heute)} abholen?`, body: `${z.wer} kann doch nicht.`,
    url: '/#/start', ziel: { art: 'abholen', id: kind.id }, dringend: !!z.vom_team || z.datum === heute,
  }, req.user.id);
  push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
    title: `Abholung ${wannText(z.datum, heute)} wieder offen: ${kind.vorname}`, body: `${z.wer} kann doch nicht.`,
    url: '/#/heute', ziel: { art: 'tag', id: kind.id, datum: z.datum }, dringend: z.datum === heute,
  }, req.user.id);
});

abholungen.post('/:id/gesehen', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  // Nur, was feststeht, lässt sich abhaken — eine offene Anfrage bleibt sichtbar, bis jemand übernommen hat
  const r = db.prepare(`UPDATE abholungen SET gesehen_am = ${JETZT}, gesehen_von = ? WHERE id = ? AND gesehen_am IS NULL AND status = 'fest'`).run(req.user.id, req.params.id);
  if (r.changes) broadcast('tag', tab(req));
  res.json({ success: true });
});

// Zurücknehmen — Eltern der Familie und das Team. Wer nur übernommen hat, gibt frei (oben), statt zu löschen.
abholungen.delete('/:id', authenticate, (req, res) => {
  const db = getDb();
  const x = abholZeile(db, req, res); if (!x) return;
  const { z, kind } = x;
  const team = rechte.istTeam(req.user);
  if (!team && !rechte.istElternIn(db, req.user, kind.familie_id)) return res.status(403).json({ error: 'Zurücknehmen können die Eltern und die Betreuung.' });
  if (!team && z.datum < berlinHeute()) return res.status(400).json({ error: 'Dieser Tag ist schon vorbei.' });
  db.prepare('DELETE FROM abholungen WHERE id = ?').run(z.id);
  // (Der Text entsteht in einer eigenen Zeile: Der Beschriftungs-Test liest jede Zeichenkette der Protokoll-Zeile als Aktion.)
  const wasWeg = z.status === 'offen' ? 'Anfrage' : z.wer;
  audit(req, 'abholung_zurueckgenommen', `${b.kindName(kind)} am ${b.datumText(z.datum)}: ${wasWeg}`);
  broadcast('tag', tab(req));
  res.json({ success: true });
  const was = z.status === 'offen' ? 'Die Anfrage hat sich erledigt.' : `doch nicht ${z.wer}`;
  if (!team) {
    push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
      title: `Abholung zurückgenommen: ${kind.vorname}`, body: `${b.datumText(z.datum)}: ${was}`,
      url: '/#/heute', ziel: { art: 'tag', id: kind.id, datum: z.datum },
    }, req.user.id);
  }
  push.notifyUsers(db, abholKonten(db, kind.familie_id), 'abholen', {
    title: `${kind.vorname}: Abholung zurückgenommen`, body: `${b.datumText(z.datum)}: ${was}`, url: '/#/start', ziel: { art: 'abholen', id: kind.id },
  }, req.user.id);
});

/**
 * Vom Zeitplaner (minütlich): Offene Anfragen für HEUTE, auf die seit der eingestellten Zeit niemand reagiert
 * hat, bekommen EINE Erinnerung — an die Familie (bei einer Bitte der Betreuung kommt sie immer an) und an die Betreuung. Erst vermerken, dann
 * senden (kein Doppelversand). 0 Minuten in den Einstellungen schaltet die Erinnerung ab.
 * Liefert, was verschickt wurde (für Tests); `senden` lässt sich dort ersetzen.
 */
function abholanfragenErinnern(db, jetzt, senden) {
  const minuten = Number(b.einstellung(db, 'abholanfrage_erinnerung_min', '15'));
  if (!(minuten > 0)) return [];
  senden = senden || ((ids, kategorie, payload) => push.notifyUsers(db, ids, kategorie, payload, null));
  const jetztD = jetzt || new Date();
  const heute = berlinHeute(jetztD);
  const grenze = new Date(jetztD.getTime() - minuten * 60000).toISOString().replace('T', ' ').replace('Z', '');
  const offen = db.prepare(`SELECT h.*, k.vorname, k.familie_id FROM abholungen h JOIN kinder k ON k.id = h.kind_id JOIN familien f ON f.id = k.familie_id
    WHERE h.status = 'offen' AND h.datum = ? AND h.erinnert_am IS NULL AND h.created_at <= ? AND ${rechte.KIND_LAEUFT}`).all(heute, grenze);
  const aus = [];
  for (const z of offen) {
    db.prepare(`UPDATE abholungen SET erinnert_am = ${JETZT} WHERE id = ?`).run(z.id);
    senden(abholKonten(db, z.familie_id), abholKategorie(z.vom_team), {
      icon: ABHOL_ZEICHEN,
      title: `Noch offen: Wer holt ${z.vorname} heute ab?`, body: `Seit ${minuten} Minuten hat niemand übernommen.${z.kommentar ? ' ' + z.kommentar : ''}`,
      url: '/#/start', ziel: { art: 'abholen', id: z.kind_id }, dringend: true,
    });
    senden(rechte.betreuungIds(db), 'abwesenheit', {
      title: `Abholung von ${z.vorname} noch offen`, body: `Aus der Familie hat seit ${minuten} Minuten niemand übernommen.`,
      url: '/#/heute', ziel: { art: 'tag', id: z.kind_id, datum: z.datum }, dringend: !!z.vom_team,
    });
    aus.push({ id: z.id, kind: z.vorname });
  }
  return aus;
}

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
  let kinder = rechte.kinderVon(db, req.user, 'tagesnotiz');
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
    push.notifyUsers(db, rechte.familieKontoIds(db, kind.familie_id, 'tagesnotiz'), 'tagesnotiz', {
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
/** Die Kinder, deren Vorrat dieses Konto angeht: das Team alle; auf der Familienseite nur die der Familie, in der es Eltern ist. */
function vorratKinder(db, user) {
  const kinder = rechte.kinderVon(db, user);
  if (rechte.istTeam(user)) return kinder;
  const eigene = rechte.elternFamilien(db, user);
  return kinder.filter(k => eigene.includes(k.familie_id));
}

vorrat.get('/', authenticate, (req, res) => {
  const db = getDb();
  const kinder = vorratKinder(db, req.user);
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
  const kind = z && vorratKinder(db, req.user).find(k => k.id === z.kind_id);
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

module.exports = { tag, abholungen, tagesnotizen, vorrat, tagesUebersicht, abholberechtigte, abholanfragenErinnern, ESSEN, STIMMUNG };
