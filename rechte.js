// Wer darf was — die EINE Stelle dafür.
//
// Rollen:
//   admin     Technik; darf alles, auch Protokoll und Konten endgültig löschen.
//   leitung   die Tagespflegeperson. Verwaltet Familien, Kinder, Konten, Einstellungen, Sicherung.
//   betreuer  weitere Kraft oder Vertretung. Macht den Betreuungstag (Anwesenheit, Tagesnotiz, Vorrat,
//             Nachrichten, Abwesenheiten) und liest die Steckbriefe. Für Aushänge, Kalender, Ablage und
//             Stammdaten gibt es Einzelrechte (can_*).
//   eltern    sehen NUR die Kinder ihrer Familie — und was für alle Eltern gedacht ist (Aushänge,
//             Kalender, freigegebene Ordner).
//
// Jede Route fragt HIER, keine baut sich die Regel selbst zusammen. Die Oberfläche spiegelt dieselben
// Fragen (public/js/app-1-core.js) nur, um zu entscheiden, was sie ZEIGT — verboten wird auf dem Server.
//
// „Team" heißt in dieser App: admin, leitung, betreuer. Alles, was Eltern nicht sehen sollen, hängt
// an `nurTeam` — und zwar dort, wo die Route eingehängt wird (server.js), nicht in jeder Route einzeln.
'use strict';

const TEAM_ROLLEN = ['admin', 'leitung', 'betreuer'];
const LEITUNG_ROLLEN = ['admin', 'leitung'];

const istTeam = (u) => !!u && TEAM_ROLLEN.includes(u.role);
const istLeitung = (u) => !!u && LEITUNG_ROLLEN.includes(u.role);
const istEltern = (u) => !!u && u.role === 'eltern';

// Einzelrechte: Leitung und Admin haben sie über die Rolle, Betreuer per Haken, Eltern nie.
const mitRecht = (spalte) => (u) => istLeitung(u) || (!!u && u.role === 'betreuer' && !!u[spalte]);
const darfAushang = mitRecht('can_bulletin');     // Aushänge verfassen
const darfTermine = mitRecht('can_termine');      // Kalender bearbeiten
const darfHochladen = mitRecht('can_upload');     // Dokumente ablegen
const darfKinder = mitRecht('can_kinder');        // Familien, Kinder und Elternkonten pflegen

const EINZELRECHTE = [
  ['can_bulletin', 'Aushänge verfassen'],
  ['can_termine', 'Kalender bearbeiten'],
  ['can_upload', 'Dokumente ablegen'],
  ['can_kinder', 'Familien und Kinder pflegen'],
];

// ── Middleware ────────────────────────────────────────────────────────────────────────────────
const verboten = (res) => res.status(403).json({ error: 'Keine Berechtigung' });
const nur = (frage) => (req, res, next) => (frage(req.user) ? next() : verboten(res));
const nurTeam = nur(istTeam);
const nurLeitung = nur(istLeitung);

// ── Kinder und Familien ───────────────────────────────────────────────────────────────────────
// Ein Kind „läuft", wenn es weder im Papierkorb liegt noch seine Familie.
const KIND_LAEUFT = 'k.deleted_at IS NULL AND f.deleted_at IS NULL';

/** Wird das Kind an diesem Tag betreut? (zwischen erstem und letztem Betreuungstag) */
function inBetreuung(kind, datum) {
  if (kind.betreuung_von && datum < kind.betreuung_von) return false;
  if (kind.betreuung_bis && datum > kind.betreuung_bis) return false;
  return true;
}

/** Die Kinder, die dieses Konto sehen darf: das Team alle, Eltern die ihrer Familie. */
function kinderVon(db, user) {
  if (istTeam(user)) {
    return db.prepare(`SELECT k.* FROM kinder k JOIN familien f ON f.id = k.familie_id
      WHERE ${KIND_LAEUFT} ORDER BY k.vorname COLLATE NOCASE, k.nachname COLLATE NOCASE`).all();
  }
  if (!istEltern(user) || !user.familie_id) return [];
  return db.prepare(`SELECT k.* FROM kinder k JOIN familien f ON f.id = k.familie_id
    WHERE ${KIND_LAEUFT} AND k.familie_id = ? ORDER BY k.vorname COLLATE NOCASE, k.nachname COLLATE NOCASE`).all(user.familie_id);
}

/** Ein Kind, sofern dieses Konto es sehen darf — sonst null. */
function kindFuer(db, user, kindId) {
  const k = db.prepare(`SELECT k.* FROM kinder k JOIN familien f ON f.id = k.familie_id
    WHERE k.id = ? AND ${KIND_LAEUFT}`).get(Number(kindId));
  if (!k) return null;
  if (istTeam(user)) return k;
  return (istEltern(user) && user.familie_id && k.familie_id === user.familie_id) ? k : null;
}

/** Darf dieses Konto den Faden dieser Familie sehen? */
function darfFamilie(user, familieId) {
  if (istTeam(user)) return true;
  return istEltern(user) && !!user.familie_id && Number(user.familie_id) === Number(familieId);
}

/**
 * Ruht dieses Konto? Eltern hängen an ihrer Familie: Liegt sie im Papierkorb (oder gibt es sie nicht
 * mehr), kommen sie nicht hinein — ohne dass ihr Konto angefasst wird. Wird die Familie
 * wiederhergestellt, geht alles wieder, mit demselben Passwort.
 */
function kontoRuht(db, user) {
  if (!user || user.role !== 'eltern') return false;
  if (!user.familie_id) return true;
  return !db.prepare('SELECT 1 FROM familien WHERE id = ? AND deleted_at IS NULL').get(user.familie_id);
}

// ── Empfängerlisten (Push) ────────────────────────────────────────────────────────────────────
const ids = (zeilen) => zeilen.map(z => z.id);
const AKTIV = 'COALESCE(active, 1) = 1';

/** Alle aktiven Konten des Teams. */
function teamIds(db) {
  return ids(db.prepare(`SELECT id FROM users WHERE role IN ('admin', 'leitung', 'betreuer') AND ${AKTIV}`).all());
}
/** Wer den Betreuungstag macht: Leitung und Betreuer — der Admin (Technik) bekommt dazu keine Meldungen. */
function betreuungIds(db) {
  return ids(db.prepare(`SELECT id FROM users WHERE role IN ('leitung', 'betreuer') AND ${AKTIV}`).all());
}
/** Die aktiven Elternkonten einer Familie. */
function elternIds(db, familieId) {
  return ids(db.prepare(`SELECT u.id FROM users u JOIN familien f ON f.id = u.familie_id
    WHERE u.role = 'eltern' AND u.familie_id = ? AND COALESCE(u.active, 1) = 1 AND f.deleted_at IS NULL`).all(Number(familieId)));
}
/** Alle aktiven Elternkonten laufender Familien. */
function alleElternIds(db) {
  return ids(db.prepare(`SELECT u.id FROM users u JOIN familien f ON f.id = u.familie_id
    WHERE u.role = 'eltern' AND COALESCE(u.active, 1) = 1 AND f.deleted_at IS NULL`).all());
}
/** Alle aktiven Konten: Team und Eltern laufender Familien. */
function alleIds(db) {
  return [...new Set([...teamIds(db), ...alleElternIds(db)])];
}

/**
 * Die Familien, die zählen, wenn es heißt „gelesen von 7 von 9 Familien": laufende Familien mit
 * mindestens einem aktiven Elternkonto. Eine Familie ohne Konto kann nichts lesen — sie mitzuzählen
 * ließe die Anzeige nie vollständig werden.
 */
function familienMitKonto(db) {
  return db.prepare(`SELECT f.id, f.name FROM familien f
    WHERE f.deleted_at IS NULL AND EXISTS (SELECT 1 FROM users u WHERE u.familie_id = f.id AND u.role = 'eltern' AND COALESCE(u.active, 1) = 1)
    ORDER BY f.name COLLATE NOCASE`).all();
}

module.exports = { TEAM_ROLLEN, LEITUNG_ROLLEN, EINZELRECHTE, istTeam, istLeitung, istEltern,
  darfAushang, darfTermine, darfHochladen, darfKinder, nur, nurTeam, nurLeitung,
  KIND_LAEUFT, inBetreuung, kinderVon, kindFuer, darfFamilie, kontoRuht,
  teamIds, betreuungIds, elternIds, alleElternIds, alleIds, familienMitKonto };
