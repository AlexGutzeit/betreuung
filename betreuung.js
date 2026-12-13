// Fachliche Bausteine der Betreuung, die mehrere Routen teilen — reine Hilfen, kein Router.
//
//   * Kalendertage ('JJJJ-MM-TT') und Uhrzeiten ('HH:MM') sind deutsche Ortszeit. Mit Tagen wird in UTC
//     gerechnet (Date.UTC), damit die Zeitumstellung keinen Tag verschiebt — „+ 24 Stunden" ist nicht
//     immer „morgen".
//   * Gebuchte Betreuungszeit je Kind: JSON { "1": ["08:00","15:00"], … } mit 1 = Montag … 7 = Sonntag.
//     Leer heißt: keine festen Zeiten hinterlegt — dann gilt jeder Werktag (Mo–Fr) als Betreuungstag.
'use strict';

const { istUhrzeit, istDatum } = require('./zeit');
const feiertage = require('./feiertage');

const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const WT_KURZ = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

const zuDatum = (iso) => new Date(iso + 'T00:00:00Z');
const zuIso = (d) => d.toISOString().slice(0, 10);

/** Wochentag eines Kalendertags: 1 = Montag … 7 = Sonntag. */
function wochentag(iso) {
  const t = zuDatum(iso).getUTCDay();
  return t === 0 ? 7 : t;
}
/** Kalendertag plus n Tage. */
function tagPlus(iso, n) {
  return zuIso(new Date(zuDatum(iso).getTime() + n * 86400000));
}
/** Alle Kalendertage von … bis (einschließlich); höchstens `max`, damit ein Tippfehler nichts sprengt. */
function tageZwischen(von, bis, max = 400) {
  const aus = [];
  for (let d = von; d <= bis && aus.length < max; d = tagPlus(d, 1)) aus.push(d);
  return aus;
}
/** „Mi 17.12.2026" */
function datumText(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${WT_KURZ[wochentag(iso) - 1]} ${m[3]}.${m[2]}.${m[1]}` : String(iso || '');
}
/** „17.12." — für kurze Meldungen */
function datumKurz(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}.${m[2]}.` : String(iso || '');
}
/** „17.12." oder „17.12.–19.12." */
function zeitraumText(von, bis) {
  return (!bis || bis === von) ? datumKurz(von) : `${datumKurz(von)}–${datumKurz(bis)}`;
}

/** Dauer zwischen zwei Uhrzeiten in Minuten (bis nach von; sonst 0). */
function minutenZwischen(von, bis) {
  if (!istUhrzeit(von) || !istUhrzeit(bis)) return 0;
  const [h1, m1] = von.split(':').map(Number), [h2, m2] = bis.split(':').map(Number);
  return Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1));
}

// ── Gebuchte Zeiten ───────────────────────────────────────────────────────────────────────────
/** Gespeicherte Zeiten lesen: { 1: ['08:00','15:00'], … } — Unlesbares zählt als „nichts hinterlegt". */
function zeitenLesen(text) {
  if (!text) return {};
  let roh;
  try { roh = typeof text === 'string' ? JSON.parse(text) : text; } catch (_) { return {}; }
  const aus = {};
  if (!roh || typeof roh !== 'object') return aus;
  for (let t = 1; t <= 7; t++) {
    const z = roh[t] || roh[String(t)];
    if (Array.isArray(z) && istUhrzeit(z[0]) && istUhrzeit(z[1]) && z[1] > z[0]) aus[t] = [z[0], z[1]];
  }
  return aus;
}
/** Eingabe prüfen. Liefert { text } (JSON zum Speichern, '' = nichts hinterlegt) oder { fehler }. */
function zeitenPruefen(eingabe) {
  if (eingabe === undefined || eingabe === null || eingabe === '') return { text: '' };
  let roh = eingabe;
  if (typeof roh === 'string') { try { roh = JSON.parse(roh); } catch (_) { return { fehler: 'Die Betreuungszeiten sind nicht lesbar.' }; } }
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return { fehler: 'Die Betreuungszeiten sind nicht lesbar.' };
  const aus = {};
  for (let t = 1; t <= 7; t++) {
    const z = roh[t] || roh[String(t)];
    if (z === undefined || z === null || z === '') continue;
    if (!Array.isArray(z) || !istUhrzeit(z[0]) || !istUhrzeit(z[1])) return { fehler: `${WOCHENTAGE[t - 1]}: bitte beide Uhrzeiten angeben (z. B. 08:00 bis 15:00).` };
    if (z[1] <= z[0]) return { fehler: `${WOCHENTAGE[t - 1]}: Das Ende muss nach dem Beginn liegen.` };
    aus[t] = [z[0], z[1]];
  }
  return { text: Object.keys(aus).length ? JSON.stringify(aus) : '' };
}
/**
 * Ist das Kind an diesem Tag gebucht?
 *   ['08:00','15:00']  ja, mit dieser Zeit
 *   true               ja, Zeit nicht hinterlegt (keine festen Zeiten → jeder Werktag)
 *   null               nein
 */
function gebuchtAm(kind, datum) {
  const zeiten = zeitenLesen(kind.zeiten);
  const t = wochentag(datum);
  if (!Object.keys(zeiten).length) return t <= 5 ? true : null;
  return zeiten[t] || null;
}

// ── Tage, an denen nicht betreut wird ─────────────────────────────────────────────────────────
/**
 * Schließtage in einem Zeitraum: Map Kalendertag → Titel des Termins (Art 'geschlossen').
 * Nur GANZTÄGIGE Einträge schließen den Tag — „ab 12 Uhr geschlossen" ist ein Hinweis im Kalender,
 * aber am Vormittag wird betreut.
 */
function schliesstage(db, von, bis) {
  const aus = new Map();
  const zeilen = db.prepare(`SELECT titel, datum, COALESCE(bis_datum, datum) AS ende FROM termine
    WHERE art = 'geschlossen' AND von_zeit IS NULL AND deleted_at IS NULL AND datum <= ? AND COALESCE(bis_datum, datum) >= ?`).all(bis, von);
  for (const z of zeilen) {
    for (const d of tageZwischen(z.datum < von ? von : z.datum, z.ende > bis ? bis : z.ende)) if (!aus.has(d)) aus.set(d, z.titel);
  }
  return aus;
}
/** Warum an diesem Tag nicht betreut wird — { art: 'feiertag' | 'geschlossen', name } oder null. */
function freierTag(db, datum, land) {
  const f = feiertage.feiertagAm(datum, land === undefined ? feiertage.landAus(db) : land);
  if (f) return { art: 'feiertag', name: f };
  const s = schliesstage(db, datum, datum).get(datum);
  return s ? { art: 'geschlossen', name: s } : null;
}

// ── Abwesenheit ───────────────────────────────────────────────────────────────────────────────
const ABWESENHEIT_ARTEN = { krank: 'krank', urlaub: 'im Urlaub', sonstiges: 'abwesend' };
const ABWESENHEIT_TITEL = { krank: 'Krank', urlaub: 'Urlaub', sonstiges: 'Abwesend' };

/** Abwesenheiten, die einen Zeitraum berühren (ohne Papierkorb); optional nur bestimmte Kinder. */
function abwesenheitenIm(db, von, bis, kindIds) {
  if (kindIds && !kindIds.length) return [];
  const filter = kindIds ? ` AND a.kind_id IN (${kindIds.map(() => '?').join(',')})` : '';
  return db.prepare(`SELECT a.* FROM kind_abwesenheit a
    WHERE a.deleted_at IS NULL AND a.von <= ? AND a.bis >= ?${filter} ORDER BY a.von, a.id`).all(bis, von, ...(kindIds || []));
}

// ── Kleinigkeiten ─────────────────────────────────────────────────────────────────────────────
const kindName = (k) => [k.vorname, k.nachname].filter(Boolean).join(' ').trim();
/** Alter in vollen Jahren an einem Stichtag — oder null ohne Geburtsdatum. */
function alterAm(geburtsdatum, stichtag) {
  if (!istDatum(geburtsdatum) || !istDatum(stichtag)) return null;
  let jahre = Number(stichtag.slice(0, 4)) - Number(geburtsdatum.slice(0, 4));
  if (stichtag.slice(5) < geburtsdatum.slice(5)) jahre--;
  return jahre < 0 ? null : jahre;
}
/**
 * Alter in Worten. In der Tagespflege sind die Kinder klein — „0 Jahre" sagt nichts, deshalb unter zwei
 * Jahren in Monaten: „10 Monate", „1 Jahr, 4 Monate", ab zwei Jahren „2 Jahre". '' ohne Geburtsdatum.
 */
function alterText(geburtsdatum, stichtag) {
  if (!istDatum(geburtsdatum) || !istDatum(stichtag) || stichtag < geburtsdatum) return '';
  let monate = (Number(stichtag.slice(0, 4)) - Number(geburtsdatum.slice(0, 4))) * 12 + Number(stichtag.slice(5, 7)) - Number(geburtsdatum.slice(5, 7));
  if (stichtag.slice(8) < geburtsdatum.slice(8)) monate--;
  const jahre = Math.floor(monate / 12), rest = monate % 12;
  const mon = (n) => `${n} ${n === 1 ? 'Monat' : 'Monate'}`;
  if (jahre >= 2) return `${jahre} Jahre`;
  if (jahre === 1) return rest ? `1 Jahr, ${mon(rest)}` : '1 Jahr';
  return mon(monate);
}
const einstellung = (db, key, vorgabe) => {
  try { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key); return (r && r.value != null && r.value !== '') ? r.value : vorgabe; }
  catch (_) { return vorgabe; }
};
/** Freitext säubern und begrenzen; liefert null, wenn er zu lang ist. */
function text(wert, max) {
  const s = String(wert == null ? '' : wert).replace(/\r\n/g, '\n').trim();
  return s.length > max ? null : s;
}

module.exports = { WOCHENTAGE, WT_KURZ, wochentag, tagPlus, tageZwischen, datumText, datumKurz, zeitraumText, minutenZwischen,
  zeitenLesen, zeitenPruefen, gebuchtAm, schliesstage, freierTag,
  ABWESENHEIT_ARTEN, ABWESENHEIT_TITEL, abwesenheitenIm, kindName, alterAm, alterText, einstellung, text };
