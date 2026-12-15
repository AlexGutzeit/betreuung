// Wer darf was — die EINE Stelle dafür.
//
// Rollen:
//   admin     Technik; darf alles, auch Protokoll und Konten endgültig löschen.
//   leitung   die Tagespflegeperson. Verwaltet Familien, Kinder, Konten, Einstellungen, Sicherung.
//   betreuer  weitere Kraft oder Vertretung. Macht den Betreuungstag (Anwesenheit, Tagesnotiz, Vorrat,
//             Nachrichten, Abwesenheiten) und liest die Steckbriefe. Für Aushänge, Kalender, Ablage und
//             Stammdaten gibt es Einzelrechte (can_*).
//   eltern    die Konten der FAMILIENSEITE. Was ein solches Konto sieht, hängt an seinen Verbindungen:
//               * Eltern einer Familie (users.familie_id) — dort dürfen sie alles, was Eltern dürfen;
//               * Bezugsperson weiterer Familien (Tabelle bezugspersonen: Oma, Onkel, Freundin …) — dort
//                 nur, was angehakt ist (BEZUG_RECHTE).
//             Ein Konto kann beides zugleich sein: Eltern des einen Kindes, Bezugsperson eines anderen.
//             Ohne jede Verbindung zu einer laufenden Familie ruht es (kontoRuht).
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

// ── Verbindungen der Familienseite ────────────────────────────────────────────────────────────
// Was eine Bezugsperson in „ihrer" Familie darf — je Verbindung einzeln angehakt. Eltern haben in ihrer
// Familie alle diese Rechte, ohne Haken.
const BEZUG_RECHTE = [
  ['abholen', 'abholen', 'darf abholen (bekommt „Wer holt ab?" und kann übernehmen)'],
  ['kalender', 'r_kalender', 'sieht den Kalender und was mitzubringen ist'],
  ['aushang', 'r_aushang', 'sieht Aushänge und die Dokumente für Eltern'],
  ['gesundheit', 'gesundheit', 'sieht Allergien und Hinweise im Steckbrief (von den Eltern freigegeben)'],
  ['melden', 'r_melden', 'darf krank und Urlaub melden'],
  ['nachrichten', 'r_nachrichten', 'schreibt Nachrichten mit der Betreuung'],
  ['tagesnotiz', 'r_tagesnotiz', 'sieht Tagesnotizen und den Stundennachweis'],
];
const BEZUG_SPALTE = Object.fromEntries(BEZUG_RECHTE.map(([recht, spalte]) => [recht, spalte]));
// Was davon NICHT das Team vergibt, sondern nur die Eltern der Familie freigeben — Vorgabe „nein".
// Alex, 15.12.2026: „Jeder für sich und sein Kind." Was über das Kind Auskunft gibt (Allergien, Hinweise, Kinderarzt),
// bekommt eine Bezugsperson erst zu sehen, wenn die Eltern es für sie freigeben; das Team setzt das nicht stellvertretend.
const BEZUG_FREIGABEN = ['gesundheit'];

/**
 * Die Verbindungen eines Kontos der Familienseite zu LAUFENDEN Familien:
 *   [{ familie_id, familie, art: 'eltern' | 'bezug', bezug_id, rechte: { abholen: true, … } }]
 * Eltern-Verbindung zuerst. Je Anfrage einmal gelesen und am Konto gemerkt — fast jede Route fragt danach.
 */
function verbindungen(db, user) {
  if (!istEltern(user)) return [];
  if (user._verbindungen) return user._verbindungen;
  const aus = [];
  const alle = Object.fromEntries(BEZUG_RECHTE.map(([recht]) => [recht, true]));
  if (user.familie_id) {
    const f = db.prepare('SELECT id, name FROM familien WHERE id = ? AND deleted_at IS NULL').get(user.familie_id);
    if (f) aus.push({ familie_id: f.id, familie: f.name, art: 'eltern', bezug_id: null, rechte: alle });
  }
  const zeilen = db.prepare(`SELECT b.*, f.name AS familie FROM bezugspersonen b JOIN familien f ON f.id = b.familie_id
    WHERE b.user_id = ? AND f.deleted_at IS NULL ORDER BY f.name COLLATE NOCASE`).all(user.id);
  for (const z of zeilen) {
    if (aus.some(v => v.familie_id === z.familie_id)) continue;   // schon als Eltern dort — das Stärkere gilt
    aus.push({ familie_id: z.familie_id, familie: z.familie, art: 'bezug', bezug_id: z.id,
      rechte: Object.fromEntries(BEZUG_RECHTE.map(([recht, spalte]) => [recht, !!z[spalte]])) });
  }
  Object.defineProperty(user, '_verbindungen', { value: aus, enumerable: false, configurable: true });
  return aus;
}
/** Nach einer Änderung an den Verbindungen in derselben Anfrage: neu lesen lassen. */
function verbindungenVergessen(user) { if (user) delete user._verbindungen; }

/** Die Verbindung dieses Kontos zu einer Familie — oder null. Das Team hat keine (es darf ohnehin). */
function verbindungZu(db, user, familieId) {
  return verbindungen(db, user).find(v => v.familie_id === Number(familieId)) || null;
}
/** Die Familien dieses Kontos — alle, oder nur die, in denen es dieses Recht hat. */
function familienIds(db, user, recht) {
  return verbindungen(db, user).filter(v => !recht || v.rechte[recht]).map(v => v.familie_id);
}
/** Hat das Konto dieses Recht in IRGENDEINER seiner Familien? (Für das, was nicht an einer Familie hängt: Kalender, Aushänge.) */
function hatRecht(db, user, recht) {
  if (istTeam(user)) return true;
  return familienIds(db, user, recht).length > 0;
}
/** Die Familien, in denen das Konto ELTERN ist (heute höchstens eine) — für Lesebestätigung, Zusagen, Vorrat. */
function elternFamilien(db, user) {
  return verbindungen(db, user).filter(v => v.art === 'eltern').map(v => v.familie_id);
}

/**
 * Sieht dieses Konto Geburtstag und Alter dieses Kindes? Das Team (es führt den Steckbrief) und die Eltern des
 * Kindes immer — alle anderen (andere Familien, auch die eigenen Bezugspersonen) nur, wenn die Eltern den
 * Geburtstag freigegeben haben (kinder.geburtstag_zeigen). Alex, 15.12.2026: „Jeder für sich und sein Kind."
 */
function siehtGeburtstag(db, user, kind) {
  if (istTeam(user)) return true;
  return !!kind.geburtstag_zeigen || istElternIn(db, user, kind.familie_id);
}
/** Ist dieses Konto in dieser Familie (nur) Bezugsperson? Was sie für die Familie tut, sollen die Eltern erfahren. */
function istBezugIn(db, user, familieId) {
  const v = verbindungZu(db, user, familieId);
  return !!v && v.art === 'bezug';
}
/** Haben zwei Konten der Familienseite eine Familie gemeinsam? (Für Kontaktliste und Profilbilder: Wer zur selben Familie gehört, sieht sich.) */
function teilenFamilie(db, a, b) {
  const meine = familienIds(db, a);
  return familienIds(db, b).some(id => meine.includes(id));
}
/**
 * Was die Oberfläche über ein Konto der Familienseite wissen muss, um Menü und Knöpfe zu richten:
 * ist es irgendwo Eltern, und welche Rechte hat es in mindestens einer seiner Familien.
 */
function familienseite(db, user) {
  if (!istEltern(user)) return {};
  const v = verbindungen(db, user);
  return { ist_eltern: v.some(x => x.art === 'eltern'), familien: v.length,
    f_rechte: Object.fromEntries(BEZUG_RECHTE.map(([recht]) => [recht, v.some(x => x.rechte[recht])])) };
}

/**
 * Die Kinder, die dieses Konto sehen darf: das Team alle; die Familienseite die Kinder ihrer Familien —
 * mit `recht` nur die der Familien, in denen sie dieses Recht hat.
 */
function kinderVon(db, user, recht) {
  if (istTeam(user)) {
    return db.prepare(`SELECT k.* FROM kinder k JOIN familien f ON f.id = k.familie_id
      WHERE ${KIND_LAEUFT} ORDER BY k.vorname COLLATE NOCASE, k.nachname COLLATE NOCASE`).all();
  }
  const fam = familienIds(db, user, recht);
  if (!fam.length) return [];
  return db.prepare(`SELECT k.* FROM kinder k JOIN familien f ON f.id = k.familie_id
    WHERE ${KIND_LAEUFT} AND k.familie_id IN (${fam.map(() => '?').join(',')})
    ORDER BY k.vorname COLLATE NOCASE, k.nachname COLLATE NOCASE`).all(...fam);
}

/** Ein Kind, sofern dieses Konto es sehen darf (mit `recht`: dort dieses Recht hat) — sonst null. */
function kindFuer(db, user, kindId, recht) {
  const k = db.prepare(`SELECT k.* FROM kinder k JOIN familien f ON f.id = k.familie_id
    WHERE k.id = ? AND ${KIND_LAEUFT}`).get(Number(kindId));
  if (!k) return null;
  if (istTeam(user)) return k;
  return familienIds(db, user, recht).includes(k.familie_id) ? k : null;
}

/** Gehört dieses Konto zu der Familie (mit `recht`: und hat dort dieses Recht)? Das Team immer. */
function darfFamilie(db, user, familieId, recht) {
  if (istTeam(user)) return true;
  return familienIds(db, user, recht).includes(Number(familieId));
}
/** Ist das Konto in dieser Familie Eltern (nicht nur Bezugsperson)? */
function istElternIn(db, user, familieId) {
  return elternFamilien(db, user).includes(Number(familieId));
}

/**
 * Ruht dieses Konto? Die Familienseite hängt an ihren Verbindungen: Ohne eine einzige zu einer laufenden
 * Familie (Familie im Papierkorb, gelöscht, oder noch nie zugeordnet) kommt das Konto nicht hinein — ohne
 * dass es angefasst wird. Sobald es wieder zu einer Familie gehört, geht alles wieder, mit demselben Passwort.
 */
function kontoRuht(db, user) {
  if (!user || user.role !== 'eltern') return false;
  return verbindungen(db, user).length === 0;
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
/**
 * Die aktiven Konten einer Familie, die dort dieses Recht haben: ihre Eltern (immer) und die Bezugspersonen
 * mit Zugang und Haken. Dafür, WER eine Meldung zu einem Kind bekommt.
 */
function familieKontoIds(db, familieId, recht) {
  const spalte = BEZUG_SPALTE[recht];
  if (!spalte) throw new Error('familieKontoIds: unbekanntes Recht ' + recht);
  const bezug = ids(db.prepare(`SELECT u.id FROM bezugspersonen b JOIN users u ON u.id = b.user_id JOIN familien f ON f.id = b.familie_id
    WHERE b.familie_id = ? AND b.${spalte} = 1 AND u.role = 'eltern' AND COALESCE(u.active, 1) = 1 AND f.deleted_at IS NULL`).all(Number(familieId)));
  return [...new Set([...elternIds(db, familieId), ...bezug])];
}
/** Alle aktiven Konten der Familienseite, die dieses Recht in irgendeiner laufenden Familie haben (Eltern immer). */
function alleFamilienKontoIds(db, recht) {
  const spalte = BEZUG_SPALTE[recht];
  if (!spalte) throw new Error('alleFamilienKontoIds: unbekanntes Recht ' + recht);
  const bezug = ids(db.prepare(`SELECT DISTINCT u.id FROM bezugspersonen b JOIN users u ON u.id = b.user_id JOIN familien f ON f.id = b.familie_id
    WHERE b.${spalte} = 1 AND u.role = 'eltern' AND COALESCE(u.active, 1) = 1 AND f.deleted_at IS NULL`).all());
  return [...new Set([...alleElternIds(db), ...bezug])];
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
/**
 * Alle aktiven Konten: das Team und die Familienseite. Mit `recht` gehören von den Bezugspersonen nur die
 * dazu, die dieses Recht haben (Kalender, Aushänge) — ohne `recht` nur die Eltern.
 */
function alleIds(db, recht) {
  return [...new Set([...teamIds(db), ...(recht ? alleFamilienKontoIds(db, recht) : alleElternIds(db))])];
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

module.exports = { TEAM_ROLLEN, LEITUNG_ROLLEN, EINZELRECHTE, BEZUG_RECHTE, BEZUG_SPALTE, BEZUG_FREIGABEN, siehtGeburtstag, istTeam, istLeitung, istEltern,
  darfAushang, darfTermine, darfHochladen, darfKinder, nur, nurTeam, nurLeitung,
  KIND_LAEUFT, inBetreuung, verbindungen, verbindungenVergessen, verbindungZu, familienIds, hatRecht, elternFamilien, istElternIn, istBezugIn, teilenFamilie, familienseite,
  kinderVon, kindFuer, darfFamilie, kontoRuht,
  teamIds, betreuungIds, elternIds, alleElternIds, familieKontoIds, alleFamilienKontoIds, alleIds, familienMitKonto };
