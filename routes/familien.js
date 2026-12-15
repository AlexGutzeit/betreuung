// Familien und Kinder — die Stammdaten der Betreuung.
//
//   /api/familien   Verwaltung (Team liest, pflegen darf, wer das Recht hat — rechte.js, darfKinder)
//   /api/kinder     die Kinder, die ein Konto sehen darf: das Team alle, Eltern die ihrer Familie
//
// Regeln:
//   * Ein Kind ist ein Datensatz, kein Konto. Eltern sehen es über ihre Familie (users.familie_id).
//   * Bezugspersonen (Oma, Onkel, Freundin der Familie) gehören zur FAMILIE: wer abholen darf, wer im Notfall
//     angerufen wird. Mit oder ohne Zugang; mit Zugang gelten die Haken der Verbindung (rechte.js, BEZUG_RECHTE).
//     Die Eltern führen die Liste selbst (Name, Telefon, „darf abholen") — Zugang und Rechte vergibt das Team.
//   * Löschen heißt Papierkorb (deleted_at). Eine Familie im Papierkorb nimmt ihre Kinder aus allen
//     Listen und lässt die Elternkonten ruhen (rechte.js, kontoRuht) — wiederherstellen macht alles
//     rückgängig. Endgültig löschen kann nur ein Admin (routes/papierkorb.js).
//   * Eltern dürfen am Steckbrief ihres Kindes ändern, was nur sie wissen: Allergien, Hinweise, Kinderarzt
//     und die Bezugspersonen (Abholberechtigte, Notfall). Das Team erfährt jede solche Änderung per Meldung.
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

/**
 * Eine Bezugsperson, wie die Oberfläche sie braucht. `stufe`:
 *   'voll'  Team und Eltern der Familie — mit Telefon, Notiz, Zugang und Rechten
 *   'knapp' andere Bezugspersonen derselben Familie — nur, wer es ist und ob er abholen darf
 */
function bezugAusgeben(z, stufe, team) {
  const name = z.konto_name || z.name;
  const aus = { id: z.id, familie_id: z.familie_id, name, beziehung: z.beziehung || '', abholen: !!z.abholen, konto_id: z.user_id || null };
  if (stufe !== 'voll') return aus;
  // `telefon` hat die Familie (oder das Team) eingetragen. `telefon_profil` ist die Nummer, die die Person SELBST in ihr
  // Profil geschrieben hat („Mein Konto") — die gilt, wenn es sie gibt. Wer sie sieht, regelt wie in der Kontaktliste
  // die Person selbst: das Team immer, die Eltern nur mit ihrem Haken.
  return { ...aus, telefon: z.telefon || '', notiz: z.notiz || '', notfall: !!z.notfall, gesundheit: !!z.gesundheit,
    telefon_profil: (z.profil_telefon && (team || z.profil_telefon_zeigen)) ? z.profil_telefon : null,
    konto: z.user_id ? { id: z.user_id, username: z.konto_username, name: z.konto_name, active: z.konto_active === null ? 1 : z.konto_active, passwort_selbst: z.konto_passwort_selbst } : null,
    rechte: Object.fromEntries(rechte.BEZUG_RECHTE.map(([recht, spalte]) => [recht, !!z[spalte]])) };
}
const BEZUG_MIT_KONTO = `SELECT b.*, u.name AS konto_name, u.username AS konto_username, COALESCE(u.active, 1) AS konto_active, u.passwort_selbst AS konto_passwort_selbst,
    kp.telefon AS profil_telefon, kp.telefon_zeigen AS profil_telefon_zeigen
  FROM bezugspersonen b LEFT JOIN users u ON u.id = b.user_id LEFT JOIN kontakt_profil kp ON kp.user_id = b.user_id`;
/** `team`: Der Betrachter gehört zum Team (sieht die selbst eingetragene Nummer immer). */
const bezugspersonenVon = (db, familieId, stufe, team) =>
  db.prepare(`${BEZUG_MIT_KONTO} WHERE b.familie_id = ? ORDER BY b.id`).all(familieId).map(z => bezugAusgeben(z, stufe, team));

function familieAusgeben(db, f) {
  const kinder = db.prepare(`SELECT id, vorname, nachname, geburtsdatum, betreuung_von, betreuung_bis FROM kinder
    WHERE familie_id = ? AND deleted_at IS NULL ORDER BY vorname COLLATE NOCASE`).all(f.id);
  const eltern = db.prepare(`SELECT id, username, name, COALESCE(active, 1) AS active, passwort_selbst FROM users
    WHERE familie_id = ? AND role = 'eltern' ORDER BY name COLLATE NOCASE`).all(f.id);
  return { id: f.id, name: f.name, notiz: f.notiz || '', created_at: f.created_at, deleted_at: f.deleted_at || null, kinder, eltern,
    bezugspersonen: bezugspersonenVon(db, f.id, 'voll', true) };   // die Familienliste bekommt nur das Team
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

/**
 * Ein Kind mit Steckbrief. `user` bestimmt, was dabei ist:
 *   Team und Eltern der Familie   alles
 *   Bezugsperson                  Name und gebuchte Zeiten immer (dafür ist sie verbunden); Allergien, Hinweise,
 *                                 Kinderarzt nur, wenn die ELTERN es für sie freigegeben haben; Einwilligungen nie;
 *                                 von den anderen Bezugspersonen nur, wer es ist.
 * Ohne `user` (interne Aufrufe) wie für das Team.
 */
function kindAusgeben(db, k, mitKontakten, user) {
  const heute = berlinHeute();
  const v = (user && !rechte.istTeam(user)) ? rechte.verbindungZu(db, user, k.familie_id) : null;
  const nurBezug = !!v && v.art === 'bezug';
  const gesundheit = !nurBezug || v.rechte.gesundheit;
  // Geburtstag und Alter: für eine Bezugsperson nur, wenn die Eltern den Geburtstag freigegeben haben
  const geburt = (!nurBezug || k.geburtstag_zeigen) ? (k.geburtsdatum || null) : null;
  const aus = {
    id: k.id, familie_id: k.familie_id, vorname: k.vorname, nachname: k.nachname || '', name: b.kindName(k),
    geburtsdatum: geburt, alter: b.alterAm(geburt, heute), alter_text: b.alterText(geburt, heute),
    geburtstag_zeigen: !!k.geburtstag_zeigen,
    betreuung_von: k.betreuung_von || null, betreuung_bis: k.betreuung_bis || null,
    in_betreuung: rechte.inBetreuung(k, heute),
    zeiten: b.zeitenLesen(k.zeiten),
    allergien: gesundheit ? (k.allergien || '') : '', hinweise: gesundheit ? (k.hinweise || '') : '', arzt: gesundheit ? (k.arzt || '') : '',
    einwilligungen: nurBezug ? [] : lesListe(k.einwilligungen),
    updated_at: k.updated_at,
    // Wie dieses Konto zu dem Kind steht — die Oberfläche richtet Knöpfe und Abschnitte danach
    art: v ? v.art : 'team', rechte: v ? v.rechte : null,
  };
  if (mitKontakten) {
    aus.bezugspersonen = bezugspersonenVon(db, k.familie_id, nurBezug ? 'knapp' : 'voll', !user || rechte.istTeam(user));
    aus.familie = (db.prepare('SELECT name FROM familien WHERE id = ?').get(k.familie_id) || {}).name || '';
    aus.eltern = db.prepare(`SELECT u.id, u.name FROM users u WHERE u.familie_id = ? AND u.role = 'eltern' AND COALESCE(u.active, 1) = 1 ORDER BY u.name COLLATE NOCASE`).all(k.familie_id);
  }
  return aus;
}

// Die Kinder, die dieses Konto sehen darf — mit Steckbrief und Bezugspersonen
kinder.get('/', authenticate, (req, res) => {
  const db = getDb();
  res.json({ kinder: rechte.kinderVon(db, req.user).map(k => kindAusgeben(db, k, true, req.user)) });
});

kinder.get('/:id', authenticate, (req, res) => {
  const db = getDb();
  const k = rechte.kindFuer(db, req.user, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kind nicht gefunden' });
  res.json({ kind: kindAusgeben(db, k, true, req.user) });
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
  // Freigabe des Geburtstags (0/1). Wer sie setzen darf, entscheidet die Route: nur die Eltern des Kindes.
  const geburtstag_zeigen = wert('geburtstag_zeigen', 0) ? 1 : 0;
  return { vorname, nachname, geburtsdatum, betreuung_von, betreuung_bis, zeiten, ...frei, einwilligungen, geburtstag_zeigen };
}

const STAMM = ['vorname', 'nachname', 'geburtsdatum', 'betreuung_von', 'betreuung_bis', 'zeiten', 'allergien', 'hinweise', 'arzt', 'einwilligungen', 'geburtstag_zeigen'];
const STAMM_NAMEN = { vorname: 'Vorname', nachname: 'Nachname', geburtsdatum: 'Geburtsdatum', betreuung_von: 'erster Betreuungstag',
  betreuung_bis: 'letzter Betreuungstag', zeiten: 'Betreuungszeiten', allergien: 'Allergien', hinweise: 'Hinweise', arzt: 'Kinderarzt', einwilligungen: 'Einwilligungen' };
// Was Eltern selbst ändern dürfen — und was im Protokoll nie mit Inhalt steht
const ELTERN_FELDER = ['allergien', 'hinweise', 'arzt', 'geburtstag_zeigen'];
// Die Freigabe des Geburtstags gehört den Eltern ALLEIN — auch das Team setzt sie nicht für sie (Alex, 15.12.2026).
const NUR_ELTERN = ['geburtstag_zeigen'];
const OHNE_INHALT = new Set(['allergien', 'hinweise', 'arzt', 'einwilligungen', 'zeiten']);
const gleich = (x, y) => (x == null ? '' : String(x)) === (y == null ? '' : String(y));
const FREIGABE_TEXT = (an) => (an ? 'Geburtstag für andere freigegeben' : 'Freigabe des Geburtstags zurückgenommen');
const aenderungen = (alt, neu, felder) => felder.filter(k => (k === 'geburtstag_zeigen' ? !!alt[k] !== !!neu[k] : !gleich(alt[k], neu[k])))
  .map(k => (k === 'geburtstag_zeigen' ? FREIGABE_TEXT(neu[k])
    : (OHNE_INHALT.has(k) ? `${STAMM_NAMEN[k]} geändert` : `${STAMM_NAMEN[k]}: ${alt[k] || '–'} → ${neu[k] || '–'}`)));

kinder.post('/', authenticate, pflegen, (req, res) => {
  const db = getDb();
  const familie = db.prepare('SELECT * FROM familien WHERE id = ? AND deleted_at IS NULL').get(Number((req.body || {}).familie_id));
  if (!familie) return res.status(400).json({ error: 'Bitte wähle die Familie, zu der das Kind gehört.' });
  // Ein neues Kind beginnt immer OHNE Freigabe des Geburtstags — die geben später die Eltern
  const f = kindFelder(db, { ...(req.body || {}), geburtstag_zeigen: 0 }, null);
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
  const eltern = rechte.istElternIn(db, req.user, alt.familie_id);   // eine Bezugsperson liest nur
  if (!team && !eltern) return res.status(403).json({ error: 'Keine Berechtigung' });

  // Eltern: nur ihre Felder — alles andere in der Anfrage wird nicht einmal angesehen.
  const eingabe = team ? Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => !NUR_ELTERN.includes(k)))
    : Object.fromEntries(ELTERN_FELDER.filter(k => (req.body || {})[k] !== undefined).map(k => [k, req.body[k]]));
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
  if (!geaendert.length) return res.json({ kind: kindAusgeben(db, alt, true, req.user), unchanged: true });

  db.prepare(`UPDATE kinder SET familie_id = ?, ${STAMM.map(k => `${k} = ?`).join(', ')}, updated_at = ${JETZT} WHERE id = ?`)
    .run(familieId, ...STAMM.map(k => f[k]), alt.id);
  audit(req, 'kind_geaendert', `Kind ${alt.id} „${b.kindName(alt)}": ${geaendert.join(', ')}`);
  broadcast('familien', req.headers['x-tab-id']);
  // Geburtsdatum oder Freigabe geändert: Der Kalender der anderen zeigt (oder verliert) den Geburtstag
  if (!!alt.geburtstag_zeigen !== !!f.geburtstag_zeigen || !gleich(alt.geburtsdatum, f.geburtsdatum)) broadcast('termine', req.headers['x-tab-id']);
  res.json({ kind: kindAusgeben(db, db.prepare('SELECT * FROM kinder WHERE id = ?').get(alt.id), true, req.user) });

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

kinder.delete('/:id', authenticate, pflegen, (req, res) => {
  const db = getDb();
  const k = rechte.kindFuer(db, req.user, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kind nicht gefunden' });
  db.prepare(`UPDATE kinder SET deleted_at = ${JETZT}, deleted_by = ? WHERE id = ?`).run(req.user.id, k.id);
  audit(req, 'kind_papierkorb', `Kind ${k.id} „${b.kindName(k)}" in den Papierkorb`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════════════════════════════════
// Bezugspersonen einer Familie
// ════════════════════════════════════════════════════════════════════════════════════════════
// Wer darf was:
//   Eltern der Familie   die Liste führen: Name, Beziehung, Telefon, Notiz, „darf abholen", „Notfallkontakt" —
//                        es ist IHRE Auskunft, wem die Betreuung das Kind mitgeben darf. Das Team erfährt jede Änderung.
//                        Dazu — und NUR sie — „sieht Allergien und Hinweise": Was über ihr Kind Auskunft gibt, geben
//                        die Eltern frei, nicht das Team (rechte.BEZUG_FREIGABEN).
//   Team mit „Kinder"    Name bis „Notfallkontakt" ebenso, dazu: einen Zugang verbinden oder lösen und die Rechte
//                        der Verbindung setzen (Kalender, Aushänge, melden, Nachrichten, Tagesnotiz).
// Den Zugang selbst (Benutzername, Passwort) legt routes/users.js an — hier wird nur verbunden.
const RECHT_SPALTEN = rechte.BEZUG_RECHTE.filter(([recht]) => recht !== 'abholen' && !rechte.BEZUG_FREIGABEN.includes(recht));

/** Die Familie, sofern dieses Konto ihre Bezugspersonen führen darf. Antwortet sonst selbst. */
function familieFuerBezug(db, req, res, familieId) {
  const f = db.prepare('SELECT * FROM familien WHERE id = ? AND deleted_at IS NULL').get(Number(familieId));
  const darf = f && (rechte.darfKinder(req.user) || rechte.istElternIn(db, req.user, f.id));
  if (!darf) { res.status(rechte.istTeam(req.user) && f ? 403 : 404).json({ error: f && rechte.istTeam(req.user) ? 'Keine Berechtigung' : 'Familie nicht gefunden' }); return null; }
  return f;
}

/** Eingabe prüfen. `alt` = bestehende Zeile beim Ändern (fehlendes Feld = unverändert). Rechte und Zugang nur vom Team, die Freigabe „Gesundheit" nur von den Eltern. */
function bezugFelder(db, req, alt, familieId) {
  const e = req.body || {};
  const team = rechte.darfKinder(req.user);
  const f = {};
  f.name = e.name !== undefined ? b.text(e.name, 80) : (alt ? alt.name : '');
  if (f.name === null) return { fehler: 'Der Name ist zu lang (höchstens 80 Zeichen).' };
  for (const [feld, laenge, titel] of [['beziehung', 60, 'Die Beziehung'], ['telefon', 40, 'Die Telefonnummer'], ['notiz', 300, 'Die Notiz']]) {
    f[feld] = e[feld] !== undefined ? b.text(e[feld], laenge) : (alt ? (alt[feld] || '') : '');
    if (f[feld] === null) return { fehler: `${titel} ist zu lang (höchstens ${laenge} Zeichen).` };
  }
  f.abholen = e.abholen !== undefined ? (e.abholen ? 1 : 0) : (alt ? alt.abholen : 1);
  f.notfall = e.notfall !== undefined ? (e.notfall ? 1 : 0) : (alt ? alt.notfall : 0);
  // Allergien, Hinweise, Kinderarzt sehen: gibt nur ein Elternteil DIESER Familie frei — was das Team schickt, zählt nicht.
  const eltern = rechte.istElternIn(db, req.user, familieId);
  f.gesundheit = (eltern && e.gesundheit !== undefined) ? (e.gesundheit ? 1 : 0) : (alt && alt.gesundheit ? 1 : 0);
  // Vorgaben der Rechte: wie im Schema (Kalender und Aushänge an — der Rest aus)
  const vorgabe = { r_kalender: 1, r_aushang: 1, r_melden: 0, r_nachrichten: 0, r_tagesnotiz: 0 };
  for (const [recht, spalte] of RECHT_SPALTEN) {
    const gesendet = (e.rechte || {})[recht];
    f[spalte] = (team && gesendet !== undefined) ? (gesendet ? 1 : 0) : (alt ? alt[spalte] : vorgabe[spalte]);
  }
  // Zugang verbinden oder lösen — nur das Team. null löst; eine Nummer verbindet ein Konto der Familienseite.
  f.user_id = alt ? alt.user_id : null;
  if (team && e.konto_id !== undefined) {
    if (e.konto_id === null || e.konto_id === '') f.user_id = null;
    else {
      const u = db.prepare("SELECT id, name, familie_id FROM users WHERE id = ? AND role = 'eltern'").get(Number(e.konto_id));
      if (!u) return { fehler: 'Diesen Zugang gibt es nicht (verbinden lassen sich nur Zugänge von Eltern und Bezugspersonen).' };
      if (u.familie_id === familieId) return { fehler: `${u.name} gehört schon als Elternteil zu dieser Familie.` };
      const doppelt = db.prepare('SELECT id FROM bezugspersonen WHERE familie_id = ? AND user_id = ? AND id != ?').get(familieId, u.id, alt ? alt.id : 0);
      if (doppelt) return { fehler: `${u.name} ist mit dieser Familie schon verbunden.` };
      f.user_id = u.id;
      if (!f.name) f.name = u.name;
    }
  }
  if (!f.name) return { fehler: 'Bitte gib an, wie die Person heißt.' };
  return f;
}

const BEZUG_SPALTEN = ['user_id', 'name', 'beziehung', 'telefon', 'notiz', 'abholen', 'notfall', 'gesundheit', ...RECHT_SPALTEN.map(([, spalte]) => spalte)];
const bezugZeile = (db, id) => db.prepare(`${BEZUG_MIT_KONTO} WHERE b.id = ?`).get(Number(id));

/** Was sich geändert hat — in Worten fürs Protokoll, ohne Telefonnummer und Notiz. */
function bezugAenderungen(alt, neu) {
  const teile = [];
  if (alt.name !== neu.name) teile.push('Name');
  if ((alt.beziehung || '') !== neu.beziehung) teile.push('Beziehung');
  if ((alt.telefon || '') !== neu.telefon) teile.push('Telefon');
  if ((alt.notiz || '') !== neu.notiz) teile.push('Notiz');
  if (!!alt.abholen !== !!neu.abholen) teile.push(neu.abholen ? 'darf jetzt abholen' : 'darf nicht mehr abholen');
  if (!!alt.notfall !== !!neu.notfall) teile.push(neu.notfall ? 'Notfallkontakt' : 'kein Notfallkontakt mehr');
  if (!!alt.gesundheit !== !!neu.gesundheit) teile.push(neu.gesundheit ? 'sieht jetzt Allergien und Hinweise' : 'sieht Allergien und Hinweise nicht mehr');
  if ((alt.user_id || null) !== (neu.user_id || null)) teile.push(neu.user_id ? 'Zugang verbunden' : 'Zugang gelöst');
  const rechteNeu = RECHT_SPALTEN.filter(([, spalte]) => !!alt[spalte] !== !!neu[spalte]).map(([recht, spalte]) => (neu[spalte] ? '+' : '−') + recht);
  if (rechteNeu.length) teile.push('Rechte ' + rechteNeu.join(' '));
  return teile;
}

/** Das Team erfährt, wenn Eltern ändern, wer abholen darf — das ist die Auskunft, auf die es an der Tür ankommt. */
function bezugMelden(db, req, familie, text) {
  if (rechte.istTeam(req.user)) return;
  push.notifyUsers(db, rechte.betreuungIds(db), 'abwesenheit', {
    title: `Bezugspersonen geändert: ${familie.name}`, body: `${req.user.name}: ${text}`, url: '/#/familien', ziel: { art: 'familie', id: familie.id },
  }, req.user.id);
}

familien.get('/:id/bezugspersonen', authenticate, (req, res) => {
  const db = getDb();
  const f = familieFuerBezug(db, req, res, req.params.id); if (!f) return;
  res.json({ bezugspersonen: bezugspersonenVon(db, f.id, 'voll', rechte.istTeam(req.user)) });
});

familien.post('/:id/bezugspersonen', authenticate, (req, res) => {
  const db = getDb();
  const f = familieFuerBezug(db, req, res, req.params.id); if (!f) return;
  if (db.prepare('SELECT COUNT(*) AS n FROM bezugspersonen WHERE familie_id = ?').get(f.id).n >= 30) return res.status(400).json({ error: 'Höchstens 30 Bezugspersonen je Familie.' });
  const neu = bezugFelder(db, req, null, f.id);
  if (neu.fehler) return res.status(400).json({ error: neu.fehler });
  const id = db.prepare(`INSERT INTO bezugspersonen (familie_id, ${BEZUG_SPALTEN.join(', ')}, created_by) VALUES (?, ${BEZUG_SPALTEN.map(() => '?').join(', ')}, ?)`)
    .run(f.id, ...BEZUG_SPALTEN.map(k => neu[k]), req.user.id).lastInsertRowid;
  // Im Protokoll: wer, was er ist und ob er abholen darf — keine Telefonnummer
  audit(req, 'bezugsperson_neu', `${f.name}: ${neu.name}${neu.beziehung ? ' (' + neu.beziehung + ')' : ''} · ${neu.abholen ? 'darf abholen' : 'darf nicht abholen'}${neu.gesundheit ? ' · sieht Allergien und Hinweise' : ''}${neu.user_id ? ' · mit Zugang' : ''}`);
  broadcast('familien', req.headers['x-tab-id']);
  res.status(201).json({ bezugsperson: bezugAusgeben(bezugZeile(db, id), 'voll', rechte.istTeam(req.user)) });
  bezugMelden(db, req, f, `neu: ${neu.name}${neu.beziehung ? ' (' + neu.beziehung + ')' : ''}${neu.abholen ? ' — darf abholen' : ''}`);
});

/** Die Zeile samt Familie, sofern dieses Konto sie führen darf. */
function bezugFuer(db, req, res) {
  const z = db.prepare('SELECT * FROM bezugspersonen WHERE id = ?').get(Number(req.params.bid));
  if (!z) { res.status(404).json({ error: 'Bezugsperson nicht gefunden' }); return null; }
  const f = familieFuerBezug(db, req, res, z.familie_id); if (!f) return null;
  return { z, f };
}

familien.put('/bezugspersonen/:bid', authenticate, (req, res) => {
  const db = getDb();
  const x = bezugFuer(db, req, res); if (!x) return;
  const neu = bezugFelder(db, req, x.z, x.f.id);
  if (neu.fehler) return res.status(400).json({ error: neu.fehler });
  const was = bezugAenderungen(x.z, neu);
  if (!was.length) return res.json({ bezugsperson: bezugAusgeben(bezugZeile(db, x.z.id), 'voll', rechte.istTeam(req.user)), unchanged: true });
  db.prepare(`UPDATE bezugspersonen SET ${BEZUG_SPALTEN.map(k => `${k} = ?`).join(', ')}, updated_at = ${JETZT} WHERE id = ?`).run(...BEZUG_SPALTEN.map(k => neu[k]), x.z.id);
  audit(req, 'bezugsperson_geaendert', `${x.f.name}: ${neu.name} — ${was.join(', ')}`);
  // Ein gelöster oder beschnittener Zugang wirkt sofort: offene Seiten holen sich den neuen Stand
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ bezugsperson: bezugAusgeben(bezugZeile(db, x.z.id), 'voll', rechte.istTeam(req.user)) });
  bezugMelden(db, req, x.f, `${neu.name}: ${was.join(', ')}`);
});

familien.delete('/bezugspersonen/:bid', authenticate, (req, res) => {
  const db = getDb();
  const x = bezugFuer(db, req, res); if (!x) return;
  db.prepare('DELETE FROM bezugspersonen WHERE id = ?').run(x.z.id);
  audit(req, 'bezugsperson_entfernt', `${x.f.name}: ${x.z.name}${x.z.beziehung ? ' (' + x.z.beziehung + ')' : ''}${x.z.user_id ? ' · der Zugang selbst bleibt bestehen' : ''}`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ success: true });
  bezugMelden(db, req, x.f, `entfernt: ${x.z.name}`);
});

module.exports = { familien, kinder, kindAusgeben, familieAusgeben, bezugAusgeben, bezugspersonenVon };
