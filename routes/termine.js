// Kalender: Termine, Schließtage, Serien, Zusagen, „wer bringt was".
//
//   * Lesen dürfen alle. Ein Termin „nur fürs Team" erreicht Eltern nicht — weder in der Liste noch als
//     Meldung. Anlegen und ändern darf, wer das Recht hat (rechte.js, darfTermine).
//   * `mitbringen` hängt am Termin (eine Zeile je Ding): Es steht auf der Startseite der Eltern und in der
//     Erinnerung am Vorabend — die Antwort auf „brauche ich morgen eine Matschhose?".
//   * Art 'geschlossen' = Schließtag, Urlaub der Betreuung, Ausfall. Die Meldung dazu kommt IMMER an,
//     auch wenn jemand die Kategorie „Termine" abgeschaltet hat — dass niemand aufmacht, muss jeder wissen.
//   * Serien: Jedes Vorkommen ist eine eigene Zeile (serie_id), damit man eines einzeln ändern, absagen und
//     dazu zusagen kann. Die Regel steht in termin_serien; der Tageslauf (scheduler.js) zieht neue
//     Vorkommen nach. „Diesen und alle folgenden" ändert in einem Zug — verschiebt sich dabei der Tag,
//     endet die alte Serie am Vortag und eine neue beginnt (Zusagen zu den verschobenen gelten nicht mehr).
//   * Zusage je FAMILIE. Eltern sehen von den anderen nur die Zahl, das Team sieht, wer kommt.
//   * Löschen heißt Papierkorb.
const express = require('express');
const crypto = require('crypto');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { broadcast } = require('../sse');
const { logAudit } = require('../audit');
const push = require('../push');
const rechte = require('../rechte');
const b = require('../betreuung');
const feiertage = require('../feiertage');
const serien = require('../planning-recurrence');
const { istDatum, istUhrzeit, berlinHeute, berlinJetzt } = require('../zeit');

const router = express.Router();
const JETZT = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const ARTEN = { termin: 'Termin', ausflug: 'Ausflug', fest: 'Fest', elternabend: 'Elternabend', geschlossen: 'Geschlossen' };
const FELDER = ['titel', 'beschreibung', 'ort', 'datum', 'bis_datum', 'von_zeit', 'bis_zeit', 'art', 'nur_team', 'mitbringen', 'zusage', 'zusage_bis', 'erinnern'];
// Wie weit im Voraus Vorkommen einer Serie als Zeilen angelegt werden — und wie viele höchstens auf einmal
const VORAUS_TAGE = 400;
const MAX_VORKOMMEN = 250;

const schreiben = rechte.nur(rechte.darfTermine);
const tab = (req) => req.headers['x-tab-id'];
const audit = (req, action, details) => logAudit(getDb(), { userId: req.user.id, username: req.user.username, action, details, ip: req.ip });
const zeilen = (text) => String(text || '').split('\n').map(z => z.trim()).filter(Boolean);
const tageDazwischen = (von, bis) => Math.round((new Date(bis + 'T00:00:00Z') - new Date(von + 'T00:00:00Z')) / 86400000);

/** „Mi 17.12.2026, 09:00–12:00" */
function wannText(t) {
  const tag = (t.bis_datum && t.bis_datum !== t.datum) ? `${b.datumText(t.datum)} bis ${b.datumText(t.bis_datum)}` : b.datumText(t.datum);
  return t.von_zeit ? `${tag}, ${t.von_zeit}${t.bis_zeit ? '–' + t.bis_zeit : ''}` : tag;
}

// Wen ein Termin erreicht
const empfaenger = (db, t) => (t.nur_team ? rechte.teamIds(db) : rechte.alleIds(db, 'kalender'));
// Zusagen und Mitbring-Listen führt die FAMILIE — also ihre Eltern. Wer nur Bezugsperson ist, liest mit.
const elternFamilie = (db, user) => rechte.elternFamilien(db, user)[0] || null;

// ── Ausgabe ───────────────────────────────────────────────────────────────────────────────────
function zusagenStand(db, t, user, familien) {
  const alle = db.prepare(`SELECT z.familie_id, z.antwort, z.personen, z.kommentar, f.name AS familie FROM termin_zusagen z
    JOIN familien f ON f.id = z.familie_id WHERE z.termin_id = ? AND f.deleted_at IS NULL ORDER BY f.name COLLATE NOCASE`).all(t.id);
  const ja = alle.filter(z => z.antwort === 'ja'), nein = alle.filter(z => z.antwort === 'nein');
  const stand = { ja: ja.length, nein: nein.length, personen: ja.reduce((n, z) => n + (Number(z.personen) || 0), 0) };
  if (rechte.istTeam(user)) {
    const geantwortet = new Set(alle.map(z => z.familie_id));
    stand.liste = alle.map(z => ({ familie_id: z.familie_id, familie: z.familie, antwort: z.antwort, personen: z.personen, kommentar: z.kommentar || '' }));
    stand.offen = familien.filter(f => !geantwortet.has(f.id)).map(f => ({ familie_id: f.id, familie: f.name }));
  } else {
    const fid = elternFamilie(db, user);
    const meine = fid ? alle.find(z => z.familie_id === fid) : null;
    stand.meine = meine ? { antwort: meine.antwort, personen: meine.personen, kommentar: meine.kommentar || '' } : null;
    stand.darf = !!fid;   // nur Eltern antworten — die Oberfläche zeigt Bezugspersonen die Frage nicht
  }
  return stand;
}

function beitraege(db, t, user) {
  const team = rechte.istTeam(user);
  const meineFamilie = team ? null : elternFamilie(db, user);
  return db.prepare(`SELECT x.id, x.text, x.familie_id, x.vom_team, f.name AS familie FROM termin_beitraege x
    LEFT JOIN familien f ON f.id = x.familie_id WHERE x.termin_id = ? ORDER BY x.id`).all(t.id)
    .map(x => ({ id: x.id, text: x.text, vom_team: !!x.vom_team, vergeben: !!x.familie_id,
      meiner: !team && !!x.familie_id && x.familie_id === meineFamilie,
      // Wer was mitbringt, sieht das Team — und jede Familie bei ihrem eigenen Posten
      familie: (team || (!!x.familie_id && x.familie_id === meineFamilie)) ? (x.familie || null) : null }));
}

function ausgeben(db, t, user, familien) {
  const serie = t.serie_id ? db.prepare('SELECT freq, anchor_date, interval_weeks, end_type, end_until, aktiv FROM termin_serien WHERE serie_id = ?').get(t.serie_id) : null;
  const aus = {
    id: t.id, titel: t.titel, beschreibung: t.beschreibung || '', ort: t.ort || '', datum: t.datum, bis_datum: t.bis_datum || null,
    von_zeit: t.von_zeit || null, bis_zeit: t.bis_zeit || null, art: t.art, nur_team: !!t.nur_team,
    mitbringen: zeilen(t.mitbringen), zusage: !!t.zusage, zusage_bis: t.zusage_bis || null, erinnern: !!t.erinnern,
    serie_id: t.serie_id || null,
    serie: serie ? serien.freqLabel(serie.freq, serie.anchor_date) + (serie.freq === 'weekly' && serie.interval_weeks > 1 ? `, alle ${serie.interval_weeks} Wochen` : '') : null,
    wann: wannText(t), updated_at: t.updated_at,
  };
  if (t.zusage) aus.zusagen = zusagenStand(db, t, user, familien || rechte.familienMitKonto(db));
  aus.beitraege = beitraege(db, t, user);
  return aus;
}

const SICHTBAR = (user) => (rechte.istTeam(user) ? '' : ' AND COALESCE(nur_team, 0) = 0');

/** Termine, die einen Zeitraum berühren — so, wie dieses Konto sie sehen darf. */
function termineIm(db, user, von, bis) {
  const familien = rechte.familienMitKonto(db);
  return db.prepare(`SELECT * FROM termine WHERE deleted_at IS NULL AND datum <= ? AND COALESCE(bis_datum, datum) >= ?${SICHTBAR(user)}
    ORDER BY datum, COALESCE(von_zeit, ''), id`).all(bis, von).map(t => ausgeben(db, t, user, familien));
}

/**
 * Geburtstage in einem Zeitraum (höchstens ein Jahr) — so, wie dieses Konto sie sehen darf.
 * Alex, 15.12.2026: „Muss von den Eltern freigegeben werden … jeder für sich und sein Kind."
 *   Kinder      das Team alle (es führt den Steckbrief), Eltern die eigenen — alle anderen (andere Familien,
 *               Bezugspersonen) nur die, deren Eltern den Geburtstag freigegeben haben. Mit Alter.
 *   Erwachsene  (Team, Eltern, Bezugspersonen) nur, wer den EIGENEN Geburtstag freigegeben hat — für alle gleich,
 *               auch für das Team. Ohne Jahr, also ohne Alter.
 * Einträge: { datum, art: 'kind' | 'person', name, alter (nur Kind), kind_id (nur eigene Kinder und Team) }
 */
function geburtstageIm(db, user, von, bis) {
  const aus = [];
  const jahre = []; for (let j = Number(von.slice(0, 4)); j <= Number(bis.slice(0, 4)); j++) jahre.push(j);
  // Der Tag 'MM-TT' in jedem Jahr des Zeitraums. 29. Februar: in Jahren ohne Schalttag am 28.
  const tageIm = (monatTag) => jahre.map(j => (istDatum(`${j}-${monatTag}`) ? `${j}-${monatTag}` : `${j}-02-28`)).filter(d => d >= von && d <= bis);

  const kinder = db.prepare(`SELECT k.* FROM kinder k JOIN familien f ON f.id = k.familie_id
    WHERE ${rechte.KIND_LAEUFT} AND k.geburtsdatum IS NOT NULL ORDER BY k.vorname COLLATE NOCASE`).all();
  const team = rechte.istTeam(user);
  for (const k of kinder) {
    if (!rechte.siehtGeburtstag(db, user, k)) continue;
    const eigen = team || rechte.istElternIn(db, user, k.familie_id);
    for (const datum of tageIm(k.geburtsdatum.slice(5))) {
      if (datum < k.geburtsdatum || !rechte.inBetreuung(k, datum)) continue;
      aus.push({ datum, art: 'kind', ...(eigen ? { kind_id: k.id } : {}), name: k.vorname, alter: b.alterAm(k.geburtsdatum, datum) });
    }
  }
  const leute = db.prepare(`SELECT u.id, u.name, u.role, u.familie_id, p.geburtstag FROM kontakt_profil p JOIN users u ON u.id = p.user_id
    WHERE p.geburtstag_zeigen = 1 AND p.geburtstag IS NOT NULL AND COALESCE(u.active, 1) = 1 ORDER BY u.name COLLATE NOCASE`).all();
  for (const u of leute) {
    if (rechte.kontoRuht(db, u)) continue;   // wer zu keiner laufenden Familie gehört, steht auch nicht im Kalender
    for (const datum of tageIm(u.geburtstag)) aus.push({ datum, art: 'person', name: u.name, alter: null });
  }
  return aus.sort((x, y) => x.datum.localeCompare(y.datum) || x.name.localeCompare(y.name, 'de'));
}

router.get('/', authenticate, (req, res) => {
  const db = getDb();
  const heute = berlinHeute();
  const von = istDatum(req.query.von) ? req.query.von : heute;
  const bis = istDatum(req.query.bis) ? req.query.bis : b.tagPlus(von, 62);
  if (bis < von || tageDazwischen(von, bis) > 800) return res.status(400).json({ error: 'Ungültiger Zeitraum' });
  res.json({
    von, bis, heute,
    termine: termineIm(db, req.user, von, bis),
    feiertage: feiertage.feiertageZwischen(von, bis, feiertage.landAus(db)),
    geburtstage: geburtstageIm(db, req.user, von, bis),
  });
});

function terminFuer(db, req, res) {
  const t = db.prepare(`SELECT * FROM termine WHERE id = ? AND deleted_at IS NULL${SICHTBAR(req.user)}`).get(req.params.id);
  if (!t) { res.status(404).json({ error: 'Termin nicht gefunden' }); return null; }
  return t;
}

router.get('/:id', authenticate, (req, res) => {
  const db = getDb();
  const t = terminFuer(db, req, res); if (!t) return;
  res.json({ termin: ausgeben(db, t, req.user) });
});

// ── Eingabe ───────────────────────────────────────────────────────────────────────────────────
// `alt` = bestehender Termin beim Ändern (fehlendes Feld = unverändert).
function felder(body, alt) {
  const e = body || {};
  const wert = (k, vorgabe) => (e[k] !== undefined ? e[k] : (alt ? alt[k] : vorgabe));
  const f = {};
  f.titel = b.text(wert('titel', ''), 120);
  if (!f.titel) return { fehler: f.titel === null ? 'Der Titel ist zu lang (höchstens 120 Zeichen).' : 'Bitte gib dem Termin einen Titel.' };
  for (const [k, name, max] of [['beschreibung', 'Die Beschreibung', 4000], ['ort', 'Der Ort', 200]]) {
    f[k] = b.text(wert(k, ''), max);
    if (f[k] === null) return { fehler: `${name} ist zu lang (höchstens ${max} Zeichen).` };
  }
  // mitbringen: als Liste oder als Text mit einer Zeile je Ding
  const mit = e.mitbringen !== undefined ? e.mitbringen : (alt ? alt.mitbringen : '');
  f.mitbringen = b.text(Array.isArray(mit) ? mit.join('\n') : mit, 1000);
  if (f.mitbringen === null) return { fehler: '„Mitbringen" ist zu lang (höchstens 1000 Zeichen).' };
  f.mitbringen = zeilen(f.mitbringen).join('\n');

  f.art = String(wert('art', 'termin') || 'termin');
  if (!ARTEN[f.art]) return { fehler: 'Unbekannte Art des Termins.' };
  f.datum = String(wert('datum', '') || '');
  if (!istDatum(f.datum)) return { fehler: 'Bitte gib ein gültiges Datum an.' };
  f.bis_datum = wert('bis_datum', null) || null;
  if (f.bis_datum === f.datum) f.bis_datum = null;
  if (f.bis_datum && (!istDatum(f.bis_datum) || f.bis_datum < f.datum)) return { fehler: 'Das Ende liegt vor dem Beginn.' };
  if (f.bis_datum && tageDazwischen(f.datum, f.bis_datum) > 120) return { fehler: 'Ein Termin kann höchstens 120 Tage dauern.' };
  f.von_zeit = wert('von_zeit', null) || null;
  f.bis_zeit = wert('bis_zeit', null) || null;
  if ((f.von_zeit && !istUhrzeit(f.von_zeit)) || (f.bis_zeit && !istUhrzeit(f.bis_zeit))) return { fehler: 'Uhrzeit: erwartet HH:MM.' };
  if (f.bis_zeit && !f.von_zeit) return { fehler: 'Bitte gib auch den Beginn an.' };
  if (f.von_zeit && f.bis_zeit && !f.bis_datum && f.bis_zeit <= f.von_zeit) return { fehler: 'Das Ende muss nach dem Beginn liegen.' };

  // Ein Schließtag betrifft alle — „nur fürs Team" und eine Zusage ergeben dort keinen Sinn.
  f.nur_team = (wert('nur_team', 0) && f.art !== 'geschlossen') ? 1 : 0;
  f.zusage = (wert('zusage', 0) && !f.nur_team && f.art !== 'geschlossen') ? 1 : 0;
  f.zusage_bis = f.zusage ? (wert('zusage_bis', null) || null) : null;
  if (f.zusage_bis && (!istDatum(f.zusage_bis) || f.zusage_bis > f.datum)) return { fehler: 'Die Frist für die Zusage muss vor dem Termin liegen.' };
  f.erinnern = wert('erinnern', 1) ? 1 : 0;
  return f;
}

function serieFelder(body, datum) {
  const s = (body || {}).serie;
  if (!s || !s.freq) return null;
  if (!serien.FREQS.includes(s.freq)) return { fehler: 'Unbekannte Wiederholung.' };
  const interval = s.freq === 'weekly' ? Math.min(52, Math.max(1, parseInt(s.interval_weeks, 10) || 1)) : 1;
  const endType = ['never', 'count', 'until'].includes(s.end_type) ? s.end_type : 'never';
  const endCount = endType === 'count' ? parseInt(s.end_count, 10) : null;
  if (endType === 'count' && !(endCount >= 2 && endCount <= MAX_VORKOMMEN)) return { fehler: `Anzahl der Termine: zwischen 2 und ${MAX_VORKOMMEN}.` };
  const endUntil = endType === 'until' ? String(s.end_until || '') : null;
  if (endType === 'until' && (!istDatum(endUntil) || endUntil <= datum)) return { fehler: 'Das Ende der Serie muss nach dem ersten Termin liegen.' };
  return { freq: s.freq, anchor_date: datum, interval_weeks: interval, end_type: endType, end_count: endCount, end_until: endUntil };
}

const einfuegen = (db, f, userId, serieId) => db.prepare(
  `INSERT INTO termine (${FELDER.join(', ')}, serie_id, created_by, updated_by) VALUES (${FELDER.map(() => '?').join(', ')}, ?, ?, ?)`
).run(...FELDER.map(k => f[k]), serieId || null, userId, userId).lastInsertRowid;

/** Ein Vorkommen aus der Vorlage: Tag verschoben, Dauer und Frist-Abstand bleiben. */
function vorkommen(vorlage, datum) {
  const dauer = vorlage.bis_datum ? tageDazwischen(vorlage.datum, vorlage.bis_datum) : 0;
  const frist = vorlage.zusage_bis ? tageDazwischen(vorlage.zusage_bis, vorlage.datum) : null;
  return { ...vorlage, datum, bis_datum: dauer ? b.tagPlus(datum, dauer) : null, zusage_bis: frist === null ? null : b.tagPlus(datum, -frist) };
}

/**
 * Vorkommen einer Serie als Zeilen anlegen — alle bis zum Horizont, die es noch nicht gibt.
 * Liefert die Nummern der neu angelegten Termine. Auch der Tageslauf ruft das auf (serienNachziehen).
 */
function serieAusrollen(db, serie, userId, heute) {
  const horizont = b.tagPlus(heute, VORAUS_TAGE);
  const ab = serie.erzeugt_bis ? b.tagPlus(serie.erzeugt_bis, 1) : serie.anchor_date;
  const tage = serien.computeOccurrences(serie, { horizon: horizont, from: ab }).slice(0, MAX_VORKOMMEN);
  const vorlage = JSON.parse(serie.vorlage || '{}');
  const neu = tage.map(d => einfuegen(db, vorkommen(vorlage, d), userId, serie.serie_id));
  db.prepare('UPDATE termin_serien SET erzeugt_bis = ? WHERE serie_id = ?').run(horizont, serie.serie_id);
  return neu;
}

/** Tageslauf: laufende Serien bis zum Horizont auffüllen. Liefert die Zahl neuer Vorkommen. */
function serienNachziehen(db, heute) {
  heute = heute || berlinHeute();
  let n = 0;
  for (const s of db.prepare('SELECT * FROM termin_serien WHERE aktiv = 1').all()) {
    // Auch Serien mit fester Anzahl: Reichen sie über den Horizont hinaus, fehlt der Rest noch.
    if (s.end_type === 'until' && s.erzeugt_bis && s.erzeugt_bis >= s.end_until) continue;
    try { n += serieAusrollen(db, s, s.created_by, heute).length; } catch (e) { console.error('Serie nachziehen fehlgeschlagen:', s.serie_id, e.message); }
  }
  if (n) broadcast('termine', null);
  return n;
}

// ── Anlegen ───────────────────────────────────────────────────────────────────────────────────
router.post('/', authenticate, schreiben, (req, res) => {
  const db = getDb();
  const f = felder(req.body, null);
  if (f.fehler) return res.status(400).json({ error: f.fehler });
  const regel = serieFelder(req.body, f.datum);
  if (regel && regel.fehler) return res.status(400).json({ error: regel.fehler });
  const heute = berlinHeute();

  let id, anzahl = 1;
  if (regel) {
    const serieId = crypto.randomBytes(8).toString('hex');
    const ids = db.transaction(() => {
      db.prepare(`INSERT INTO termin_serien (serie_id, freq, anchor_date, interval_weeks, end_type, end_count, end_until, vorlage, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(serieId, regel.freq, regel.anchor_date, regel.interval_weeks, regel.end_type, regel.end_count, regel.end_until, JSON.stringify(f), req.user.id);
      return serieAusrollen(db, { ...regel, serie_id: serieId, vorlage: JSON.stringify(f), erzeugt_bis: null }, req.user.id, heute);
    })();
    if (!ids.length) return res.status(400).json({ error: 'Mit dieser Wiederholung ergibt sich kein einziger Termin.' });
    id = ids[0]; anzahl = ids.length;
  } else {
    id = einfuegen(db, f, req.user.id, null);
  }
  const t = db.prepare('SELECT * FROM termine WHERE id = ?').get(id);
  audit(req, 'termin_angelegt', `Termin ${id} „${f.titel}" · ${wannText(t)}${regel ? ` · Serie mit ${anzahl} Terminen` : ''}`);
  broadcast('termine', tab(req));
  res.status(201).json({ termin: ausgeben(db, t, req.user), anzahl });

  if ((t.bis_datum || t.datum) < heute) return;   // Nachtrag: keine Meldung
  const aus = ausgeben(db, t, req.user);
  if (t.art === 'geschlossen') {
    push.notifyUsers(db, empfaenger(db, t), null, {
      title: `Betreuung geschlossen: ${b.zeitraumText(t.datum, t.bis_datum)}`,
      body: t.titel + (t.beschreibung ? ' — ' + t.beschreibung.split('\n')[0] : ''),
      url: '/#/kalender', ziel: { art: 'termin', id: t.id, datum: t.datum },
      dringend: t.datum <= b.tagPlus(heute, 1),
    }, req.user.id);
  } else {
    push.notifyUsers(db, empfaenger(db, t), 'termine', {
      title: regel ? `Neuer Serientermin: ${t.titel}` : `Neuer Termin: ${t.titel}`,
      body: (regel ? `${aus.serie}, ab ${b.datumText(t.datum)}` : wannText(t)) + (t.zusage ? ' — bitte zu- oder absagen' : ''),
      url: '/#/kalender', ziel: { art: 'termin', id: t.id, datum: t.datum },
    }, req.user.id);
  }
});

// ── Ändern ────────────────────────────────────────────────────────────────────────────────────
const gleich = (x, y) => (x == null ? '' : String(x)) === (y == null ? '' : String(y));
const WANN = ['datum', 'bis_datum', 'von_zeit', 'bis_zeit'];

router.put('/:id', authenticate, schreiben, (req, res) => {
  const db = getDb();
  const alt = terminFuer(db, req, res); if (!alt) return;
  const f = felder(req.body, alt);
  if (f.fehler) return res.status(400).json({ error: f.fehler });
  const folgende = (req.body || {}).umfang === 'folgende' && !!alt.serie_id;
  const geaendert = FELDER.filter(k => !gleich(alt[k], f[k]));
  if (!geaendert.length) return res.json({ termin: ausgeben(db, alt, req.user), unchanged: true });
  const wannGeaendert = geaendert.some(k => WANN.includes(k));
  const tagGeaendert = geaendert.includes('datum') || geaendert.includes('bis_datum');
  const heute = berlinHeute();

  const setzen = db.prepare(`UPDATE termine SET ${FELDER.map(k => `${k} = ?`).join(', ')}, updated_at = ${JETZT}, updated_by = ? WHERE id = ?`);
  let betroffen = 1;
  db.transaction(() => {
    if (!folgende) {
      setzen.run(...FELDER.map(k => f[k]), req.user.id, alt.id);
      // Verschoben: Wer zugesagt hat, hat für einen anderen Zeitpunkt zugesagt.
      if (wannGeaendert) db.prepare('DELETE FROM termin_zusagen WHERE termin_id = ?').run(alt.id);
      return;
    }
    const serie = db.prepare('SELECT * FROM termin_serien WHERE serie_id = ?').get(alt.serie_id);
    const spaetere = db.prepare('SELECT * FROM termine WHERE serie_id = ? AND deleted_at IS NULL AND datum >= ? ORDER BY datum').all(alt.serie_id, alt.datum);
    if (!tagGeaendert) {
      // Gleicher Rhythmus: jedes folgende Vorkommen behält seinen Tag und bekommt die neuen Angaben
      for (const t of spaetere) {
        setzen.run(...FELDER.map(k => vorkommen(f, t.datum)[k]), req.user.id, t.id);
        if (wannGeaendert) db.prepare('DELETE FROM termin_zusagen WHERE termin_id = ?').run(t.id);
      }
      if (serie) db.prepare('UPDATE termin_serien SET vorlage = ? WHERE serie_id = ?').run(JSON.stringify(f), serie.serie_id);
      betroffen = spaetere.length;
      return;
    }
    // Anderer Tag: Die alte Serie endet am Vortag, die folgenden Vorkommen gehen in den Papierkorb,
    // und eine neue Serie beginnt am neuen Tag — mit demselben Rhythmus und demselben Ende.
    for (const t of spaetere) if (t.id !== alt.id) db.prepare(`UPDATE termine SET deleted_at = ${JETZT}, deleted_by = ? WHERE id = ?`).run(req.user.id, t.id);
    setzen.run(...FELDER.map(k => f[k]), req.user.id, alt.id);
    db.prepare('DELETE FROM termin_zusagen WHERE termin_id = ?').run(alt.id);
    if (!serie) return;
    db.prepare("UPDATE termin_serien SET end_type = 'until', end_until = ?, aktiv = 0 WHERE serie_id = ?").run(b.tagPlus(alt.datum, -1), serie.serie_id);
    // Feste Anzahl: Die neue Serie bekommt, was von der alten noch übrig war.
    const rest = serie.end_type === 'count' ? spaetere.length : null;
    if (serie.end_type === 'count' && rest < 2) { db.prepare('UPDATE termine SET serie_id = NULL WHERE id = ?').run(alt.id); return; }
    const neuId = crypto.randomBytes(8).toString('hex');
    const regel = { freq: serie.freq, anchor_date: f.datum, interval_weeks: serie.interval_weeks, end_type: serie.end_type, end_count: rest,
      end_until: serie.end_type === 'until' && serie.end_until > f.datum ? serie.end_until : null };
    if (serie.end_type === 'until' && !regel.end_until) { db.prepare('UPDATE termine SET serie_id = NULL WHERE id = ?').run(alt.id); return; }
    db.prepare(`INSERT INTO termin_serien (serie_id, freq, anchor_date, interval_weeks, end_type, end_count, end_until, vorlage, erzeugt_bis, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(neuId, regel.freq, regel.anchor_date, regel.interval_weeks, regel.end_type, regel.end_count, regel.end_until, JSON.stringify(f), f.datum, req.user.id);
    db.prepare('UPDATE termine SET serie_id = ? WHERE id = ?').run(neuId, alt.id);
    // Das erste Vorkommen ist der geänderte Termin selbst — ausgerollt wird ab dem Tag danach (erzeugt_bis)
    betroffen = 1 + serieAusrollen(db, { ...regel, serie_id: neuId, vorlage: JSON.stringify(f), erzeugt_bis: f.datum }, req.user.id, heute).length;
  })();

  const neu = db.prepare('SELECT * FROM termine WHERE id = ?').get(alt.id);
  audit(req, 'termin_geaendert', `Termin ${alt.id} „${alt.titel}"${folgende ? ` und folgende (${betroffen})` : ''}: `
    + geaendert.map(k => (['beschreibung', 'mitbringen'].includes(k) ? k : `${k} ${alt[k] ?? '–'} → ${f[k] ?? '–'}`)).join(', '));
  broadcast('termine', tab(req));
  res.json({ termin: ausgeben(db, neu, req.user), betroffen });

  // Gemeldet wird, was die Leute planen müssen: wann, wo, was mitbringen, ob es überhaupt gilt.
  const wichtig = geaendert.some(k => [...WANN, 'ort', 'mitbringen', 'art', 'titel'].includes(k));
  if (!wichtig || (neu.bis_datum || neu.datum) < heute) return;
  push.notifyUsers(db, empfaenger(db, neu), neu.art === 'geschlossen' ? null : 'termine', {
    title: `${wannGeaendert ? 'Termin verschoben' : 'Termin geändert'}: ${neu.titel}`,
    body: wannText(neu) + (folgende ? ' (und alle folgenden)' : '') + (wannGeaendert && neu.zusage ? ' — bitte neu zu- oder absagen' : ''),
    url: '/#/kalender', ziel: { art: 'termin', id: neu.id, datum: neu.datum },
  }, req.user.id);
});

// ── Absagen (Papierkorb) ──────────────────────────────────────────────────────────────────────
router.delete('/:id', authenticate, schreiben, (req, res) => {
  const db = getDb();
  const t = terminFuer(db, req, res); if (!t) return;
  const folgende = req.query.umfang === 'folgende' && !!t.serie_id;
  let betroffen = 1;
  db.transaction(() => {
    if (!folgende) { db.prepare(`UPDATE termine SET deleted_at = ${JETZT}, deleted_by = ? WHERE id = ?`).run(req.user.id, t.id); return; }
    betroffen = db.prepare(`UPDATE termine SET deleted_at = ${JETZT}, deleted_by = ? WHERE serie_id = ? AND deleted_at IS NULL AND datum >= ?`).run(req.user.id, t.serie_id, t.datum).changes;
    // Die Serie endet hier — der Tageslauf legt nichts mehr nach.
    db.prepare("UPDATE termin_serien SET end_type = 'until', end_until = ?, aktiv = 0 WHERE serie_id = ?").run(b.tagPlus(t.datum, -1), t.serie_id);
  })();
  audit(req, 'termin_geloescht', `Termin ${t.id} „${t.titel}" · ${wannText(t)}${folgende ? ` und alle folgenden (${betroffen})` : ''}`);
  broadcast('termine', tab(req));
  res.json({ success: true, betroffen });

  if ((t.bis_datum || t.datum) < berlinHeute()) return;
  push.notifyUsers(db, empfaenger(db, t), t.art === 'geschlossen' ? null : 'termine', {
    title: t.art === 'geschlossen' ? 'Doch geöffnet' : `Abgesagt: ${t.titel}`,
    body: t.art === 'geschlossen' ? `${b.zeitraumText(t.datum, t.bis_datum)}: „${t.titel}" gilt nicht mehr` : wannText(t) + (folgende ? ' und alle folgenden' : ''),
    url: '/#/kalender',
  }, req.user.id);
});

// ── Zusagen ───────────────────────────────────────────────────────────────────────────────────
// Eltern antworten für ihre Familie; das Team kann eine Antwort eintragen, die es mündlich bekommen hat.
function zusageZiel(db, req, res, t) {
  if (!t.zusage) { res.status(400).json({ error: 'Zu diesem Termin wird keine Zusage gebraucht.' }); return null; }
  const heute = berlinHeute();
  if (rechte.istEltern(req.user)) {
    if ((t.bis_datum || t.datum) < heute) { res.status(400).json({ error: 'Dieser Termin ist schon vorbei.' }); return null; }
    if (t.zusage_bis && heute > t.zusage_bis) { res.status(400).json({ error: `Die Frist ist am ${b.datumText(t.zusage_bis)} abgelaufen — bitte sprich die Betreuung an.` }); return null; }
    const fid = elternFamilie(db, req.user);
    if (!fid) { res.status(403).json({ error: 'Zu- und absagen können nur die Eltern der Familie.' }); return null; }
    return fid;
  }
  if (!rechte.darfTermine(req.user)) { res.status(403).json({ error: 'Keine Berechtigung' }); return null; }
  const f = db.prepare('SELECT id FROM familien WHERE id = ? AND deleted_at IS NULL').get(Number((req.body || {}).familie_id || req.query.familie_id));
  if (!f) { res.status(400).json({ error: 'Bitte wähle die Familie.' }); return null; }
  return f.id;
}

router.post('/:id/zusage', authenticate, (req, res) => {
  const db = getDb();
  const t = terminFuer(db, req, res); if (!t) return;
  const familieId = zusageZiel(db, req, res, t); if (!familieId) return;
  const e = req.body || {};
  if (!['ja', 'nein'].includes(e.antwort)) return res.status(400).json({ error: 'Bitte sage zu oder ab.' });
  let personen = null;
  if (e.antwort === 'ja' && e.personen !== undefined && e.personen !== null && e.personen !== '') {
    personen = parseInt(e.personen, 10);
    if (!(personen >= 1 && personen <= 30)) return res.status(400).json({ error: 'Personen: eine Zahl zwischen 1 und 30.' });
  }
  const kommentar = b.text(e.kommentar, 300);
  if (kommentar === null) return res.status(400).json({ error: 'Der Hinweis ist zu lang (höchstens 300 Zeichen).' });
  db.prepare(`INSERT INTO termin_zusagen (termin_id, familie_id, antwort, personen, kommentar, user_id) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(termin_id, familie_id) DO UPDATE SET antwort = excluded.antwort, personen = excluded.personen, kommentar = excluded.kommentar,
      user_id = excluded.user_id, geaendert = ${JETZT}`).run(t.id, familieId, e.antwort, personen, kommentar, req.user.id);
  broadcast('termine', tab(req));
  res.json({ termin: ausgeben(db, t, req.user) });
});

router.delete('/:id/zusage', authenticate, (req, res) => {
  const db = getDb();
  const t = terminFuer(db, req, res); if (!t) return;
  const familieId = zusageZiel(db, req, res, t); if (!familieId) return;
  db.prepare('DELETE FROM termin_zusagen WHERE termin_id = ? AND familie_id = ?').run(t.id, familieId);
  broadcast('termine', tab(req));
  res.json({ termin: ausgeben(db, t, req.user) });
});

// ── „Wer bringt was" ──────────────────────────────────────────────────────────────────────────
// Das Team legt freie Posten an („Kuchen", „Getränke"); eine Familie übernimmt einen oder trägt selbst
// etwas ein. Nur bei Terminen, die Eltern sehen.
router.post('/:id/beitraege', authenticate, (req, res) => {
  const db = getDb();
  const t = terminFuer(db, req, res); if (!t) return;
  if (t.nur_team) return res.status(400).json({ error: 'Diesen Termin sehen die Eltern nicht.' });
  const team = rechte.istTeam(req.user);
  if (team && !rechte.darfTermine(req.user)) return res.status(403).json({ error: 'Keine Berechtigung' });
  const fid = team ? null : elternFamilie(db, req.user);
  if (!team && !fid) return res.status(403).json({ error: 'Eintragen können nur die Eltern der Familie.' });
  const text = b.text((req.body || {}).text, 120);
  if (!text) return res.status(400).json({ error: text === null ? 'Der Text ist zu lang (höchstens 120 Zeichen).' : 'Bitte gib an, was mitgebracht wird.' });
  if (db.prepare('SELECT COUNT(*) AS n FROM termin_beitraege WHERE termin_id = ?').get(t.id).n >= 60) return res.status(400).json({ error: 'Die Liste ist voll.' });
  db.prepare('INSERT INTO termin_beitraege (termin_id, text, familie_id, user_id, vom_team) VALUES (?, ?, ?, ?, ?)')
    .run(t.id, text, fid, req.user.id, team ? 1 : 0);
  broadcast('termine', tab(req));
  res.status(201).json({ termin: ausgeben(db, t, req.user) });
});

function beitrag(db, req, res) {
  const x = db.prepare('SELECT x.*, t.id AS tid FROM termin_beitraege x JOIN termine t ON t.id = x.termin_id WHERE x.id = ? AND t.deleted_at IS NULL').get(req.params.bid);
  const t = x && db.prepare(`SELECT * FROM termine WHERE id = ?${SICHTBAR(req.user)}`).get(x.tid);
  if (!t) { res.status(404).json({ error: 'Eintrag nicht gefunden' }); return null; }
  return { x, t };
}

// Einen freien Posten übernehmen (Eltern)
router.post('/beitraege/:bid/uebernehmen', authenticate, (req, res) => {
  const db = getDb();
  const e = beitrag(db, req, res); if (!e) return;
  const fid = elternFamilie(db, req.user);
  if (!fid) return res.status(403).json({ error: 'Übernehmen können nur Eltern.' });
  // Zwei Familien tippen gleichzeitig: Nur wer ihn noch FREI vorfindet, bekommt ihn.
  const r = db.prepare('UPDATE termin_beitraege SET familie_id = ?, user_id = ? WHERE id = ? AND familie_id IS NULL').run(fid, req.user.id, e.x.id);
  if (!r.changes) return res.status(409).json({ error: 'Das hat gerade schon jemand übernommen.' });
  broadcast('termine', tab(req));
  res.json({ termin: ausgeben(db, e.t, req.user) });
});

// Zurückgeben oder streichen: Eltern ihren eigenen (ein Posten des Teams wird wieder frei), das Team jeden.
router.delete('/beitraege/:bid', authenticate, (req, res) => {
  const db = getDb();
  const e = beitrag(db, req, res); if (!e) return;
  if (rechte.istEltern(req.user)) {
    if (!e.x.familie_id || e.x.familie_id !== elternFamilie(db, req.user)) return res.status(403).json({ error: 'Das ist nicht dein Eintrag.' });
    if (e.x.vom_team) db.prepare('UPDATE termin_beitraege SET familie_id = NULL, user_id = NULL WHERE id = ?').run(e.x.id);
    else db.prepare('DELETE FROM termin_beitraege WHERE id = ?').run(e.x.id);
  } else {
    if (!rechte.darfTermine(req.user)) return res.status(403).json({ error: 'Keine Berechtigung' });
    db.prepare('DELETE FROM termin_beitraege WHERE id = ?').run(e.x.id);
  }
  broadcast('termine', tab(req));
  res.json({ termin: ausgeben(db, e.t, req.user) });
});

// ── Erinnerungen (vom Zeitplaner, minütlich) ──────────────────────────────────────────────────
/**
 * Ab der eingestellten Uhrzeit am Vorabend:
 *   * „Morgen: …" für jeden Termin von morgen, der erinnern soll — mit dem, was mitzubringen ist.
 *   * „Bitte bis morgen zusagen: …" an die Familien, die noch nicht geantwortet haben.
 * Erst vermerken, dann senden (kein Doppelversand). Lief der Server zur Uhrzeit nicht, holt der nächste
 * Lauf am selben Abend es nach; am nächsten Morgen ist „morgen" ein anderer Tag — dann verfällt es.
 * Liefert, was verschickt wurde (für Tests); `senden` lässt sich dort ersetzen.
 */
function erinnerungenPruefen(db, jetzt, senden) {
  const jetztText = berlinJetzt(jetzt);
  const uhr = b.einstellung(db, 'erinnerung_uhrzeit', '18:00');
  if (jetztText.slice(11, 16) < (istUhrzeit(uhr) ? uhr : '18:00')) return [];
  senden = senden || ((ids, kategorie, payload) => push.notifyUsers(db, ids, kategorie, payload, null));
  const morgen = b.tagPlus(jetztText.slice(0, 10), 1);
  const merken = db.prepare('INSERT OR IGNORE INTO termin_erinnert (termin_id, art) VALUES (?, ?)');
  const aus = [];

  for (const t of db.prepare(`SELECT * FROM termine WHERE deleted_at IS NULL AND erinnern = 1 AND datum = ?
      AND id NOT IN (SELECT termin_id FROM termin_erinnert WHERE art = 'vorabend') ORDER BY COALESCE(von_zeit, ''), id`).all(morgen)) {
    if (!merken.run(t.id, 'vorabend').changes) continue;
    const mit = zeilen(t.mitbringen);
    const payload = {
      title: t.art === 'geschlossen' ? 'Morgen geschlossen' : `Morgen: ${t.titel}${t.von_zeit ? ' · ' + t.von_zeit : ''}`,
      body: t.art === 'geschlossen' ? t.titel : (mit.length ? `Bitte mitbringen: ${mit.join(', ')}` : (t.ort || 'Nicht vergessen!')),
      url: '/#/kalender', ziel: { art: 'termin', id: t.id, datum: t.datum },
    };
    senden(empfaenger(db, t), t.art === 'geschlossen' ? null : 'termine', payload);
    aus.push({ termin: t.id, art: 'vorabend', titel: payload.title, text: payload.body });
  }

  for (const t of db.prepare(`SELECT * FROM termine WHERE deleted_at IS NULL AND zusage = 1 AND COALESCE(nur_team, 0) = 0 AND zusage_bis = ?
      AND id NOT IN (SELECT termin_id FROM termin_erinnert WHERE art = 'zusage')`).all(morgen)) {
    if (!merken.run(t.id, 'zusage').changes) continue;
    const geantwortet = new Set(db.prepare('SELECT familie_id FROM termin_zusagen WHERE termin_id = ?').all(t.id).map(z => z.familie_id));
    const ids = rechte.familienMitKonto(db).filter(f => !geantwortet.has(f.id)).flatMap(f => rechte.elternIds(db, f.id));
    if (!ids.length) continue;
    const payload = { title: `Bitte bis morgen zu- oder absagen: ${t.titel}`, body: wannText(t), url: '/#/kalender', ziel: { art: 'termin', id: t.id, datum: t.datum } };
    senden(ids, 'termine', payload);
    aus.push({ termin: t.id, art: 'zusage', titel: payload.title, an: ids.length });
  }
  return aus;
}

module.exports = router;
Object.assign(module.exports, { ARTEN, termineIm, geburtstageIm, ausgeben, wannText, serienNachziehen, erinnerungenPruefen, VORAUS_TAGE });
