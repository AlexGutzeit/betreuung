// Die Startseite: alles, was man beim Öffnen der App wissen will, in EINER Antwort.
//
// Eltern:  Was ist heute und morgen mit meinem Kind — ist offen, was muss ich mitbringen, was will die
//          Betreuung von mir (Vorrat, Aushang bestätigen, zusagen)?
// Team:    Wer kommt heute, wer fehlt, wer holt ab — und was liegt an.
//
// Nichts hier ist eine eigene Regel: Die Bausteine kommen aus den Routen, die auch die Einzelseiten
// bedienen (Tagesübersicht, Kalender, Abwesenheit). So zeigt die Startseite nie etwas anderes als die
// Seite dahinter.
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const rechte = require('../rechte');
const b = require('../betreuung');
const termine = require('./termine');
const { tagesUebersicht } = require('./tag');
const { berlinHeute } = require('../zeit');

const router = express.Router();

/** Der nächste Tag, an dem betreut wird (Mo–Fr, kein Feiertag, kein Schließtag) — ab `datum` gesucht. */
function naechsterBetreuungstag(db, datum) {
  for (let i = 0, d = datum; i < 30; i++, d = b.tagPlus(d, 1)) {
    if (b.wochentag(d) <= 5 && !b.freierTag(db, d)) return d;
  }
  return datum;
}

// Die Startseite der Familienseite: je Kind das, was diese Verbindung sehen darf. Eltern alles; eine
// Bezugsperson immer, wann das Kind gebucht ist und wer abholt (dafür ist sie da) — Krankmeldung, Zeiten,
// Tagesnotiz und Vorrat nur mit dem jeweiligen Haken bzw. gar nicht (Vorrat besorgen die Eltern).
function fuerEltern(db, user, heute, morgen) {
  const kinder = rechte.kinderVon(db, user);
  const ids = kinder.map(k => k.id);
  const platz = ids.map(() => '?').join(',') || 'NULL';
  const abwesend = b.abwesenheitenIm(db, heute, morgen, ids);
  const anwesend = new Map(db.prepare(`SELECT * FROM anwesenheit WHERE datum = ? AND kind_id IN (${platz})`).all(heute, ...ids).map(a => [a.kind_id, a]));
  const abholung = db.prepare(`SELECT * FROM abholungen WHERE datum >= ? AND datum <= ? AND kind_id IN (${platz}) ORDER BY datum`).all(heute, morgen, ...ids);
  const vorrat = db.prepare(`SELECT id, kind_id, text FROM vorrat WHERE status = 'offen' AND kind_id IN (${platz}) ORDER BY created_at`).all(...ids);
  const notizen = new Map(db.prepare(`SELECT * FROM tagesnotizen WHERE datum = ? AND kind_id IN (${platz})`).all(heute, ...ids).map(n => [n.kind_id, n]));
  const elternFamilie = rechte.elternFamilien(db, user)[0] || null;

  const tagFuer = (k, datum, r) => {
    const w = abwesend.find(a => a.kind_id === k.id && a.von <= datum && a.bis >= datum);
    const h = abholung.find(a => a.kind_id === k.id && a.datum === datum);
    return {
      in_betreuung: rechte.inBetreuung(k, datum),
      gebucht: b.freierTag(db, datum) ? null : b.gebuchtAm(k, datum),
      abwesend: (w && r.melden) ? { id: w.id, art: w.art, von: w.von, bis: w.bis } : null,
      // Wer abholt, sehen die Eltern und wer selbst abholen darf — auch eine offene Anfrage („Wer kann abholen?")
      abholung: (h && r.abholen) ? { id: h.id, wer: h.wer, uhrzeit: h.uhrzeit, offen: h.status === 'offen', vom_team: !!h.vom_team,
        kommentar: h.kommentar || '', ich: h.uebernommen_von === user.id } : null,
    };
  };
  return {
    kinder: kinder.map(k => {
      const v = rechte.verbindungZu(db, user, k.familie_id);
      const r = v.rechte;
      const a = anwesend.get(k.id), n = notizen.get(k.id);
      return {
        id: k.id, vorname: k.vorname, name: b.kindName(k),
        familie_id: k.familie_id, familie: v.familie, art: v.art, rechte: r,
        heute: { ...tagFuer(k, heute, r), gebracht: (a && r.tagesnotiz) ? a.gebracht : null, abgeholt: (a && r.tagesnotiz) ? a.abgeholt : null },
        morgen: tagFuer(k, morgen, r),
        vorrat: v.art === 'eltern' ? vorrat.filter(x => x.kind_id === k.id).map(x => ({ id: x.id, text: x.text })) : [],
        tagesnotiz: (n && r.tagesnotiz) ? { essen: n.essen || '', schlaf_von: n.schlaf_von, schlaf_bis: n.schlaf_bis, stimmung: n.stimmung || '', text: n.text || '' } : null,
      };
    }),
    // Was dieses Konto insgesamt darf — für Menü und Knöpfe der Oberfläche
    rechte: Object.fromEntries(rechte.BEZUG_RECHTE.map(([recht]) => [recht, rechte.hatRecht(db, user, recht)])),
    ist_eltern: !!elternFamilie,
    // Aushänge, die noch bestätigt werden wollen (nur Eltern bestätigen)
    bestaetigen: elternFamilie ? db.prepare(`SELECT b.id, b.title FROM bulletin_entries b WHERE b.bestaetigen = 1 AND COALESCE(b.nur_team, 0) = 0
      AND NOT EXISTS (SELECT 1 FROM bulletin_gelesen g JOIN users u ON u.id = g.user_id
        WHERE g.entry_id = b.id AND u.familie_id = ? AND g.bestaetigt_am >= b.updated_at) ORDER BY b.created_at DESC`).all(elternFamilie) : [],
  };
}

function fuerTeam(db, heute, morgen) {
  const tag = tagesUebersicht(db, heute);
  const dann = tagesUebersicht(db, morgen);
  return {
    tag: { zahlen: tag.zahlen, frei: tag.frei,
      abwesend: tag.kinder.filter(k => k.abwesend).map(k => ({ id: k.id, vorname: k.vorname, art: k.abwesend.art, bis: k.abwesend.bis })),
      abholungen: tag.kinder.filter(k => k.abholung).map(k => ({ id: k.id, vorname: k.vorname, wer: k.abholung.wer, uhrzeit: k.abholung.uhrzeit, gesehen: k.abholung.gesehen })),
      geburtstage: tag.kinder.filter(k => k.geburtstag).map(k => ({ id: k.id, vorname: k.vorname, alter: k.alter })) },
    morgen: { datum: morgen, frei: dann.frei, erwartet: dann.zahlen.erwartet,
      abwesend: dann.kinder.filter(k => k.abwesend).map(k => ({ id: k.id, vorname: k.vorname, art: k.abwesend.art })) },
    // Krank-/Urlaubsmeldungen, die noch niemand zur Kenntnis genommen hat
    ungesehen: db.prepare(`SELECT a.id, a.art, a.von, a.bis, k.vorname FROM kind_abwesenheit a JOIN kinder k ON k.id = a.kind_id JOIN familien f ON f.id = k.familie_id
      WHERE a.deleted_at IS NULL AND a.gesehen_am IS NULL AND a.bis >= ? AND ${rechte.KIND_LAEUFT} ORDER BY a.von`).all(heute),
    vorrat_gebracht: db.prepare(`SELECT v.id, v.text, k.vorname FROM vorrat v JOIN kinder k ON k.id = v.kind_id JOIN familien f ON f.id = k.familie_id
      WHERE v.status = 'gebracht' AND ${rechte.KIND_LAEUFT} ORDER BY v.gebracht_am`).all(),
    // Für die Karte „Erste Schritte": Solange es keine Familie gibt, ist die App noch nicht eingerichtet
    familien_gesamt: db.prepare('SELECT COUNT(*) AS n FROM familien WHERE deleted_at IS NULL').get().n,
  };
}

router.get('/', authenticate, (req, res) => {
  const db = getDb();
  const heute = berlinHeute();
  // „Morgen" ist für die Planung der nächste BETREUUNGSTAG: Am Freitag ist das der Montag.
  const morgen = naechsterBetreuungstag(db, b.tagPlus(heute, 1));
  const aus = {
    heute, morgen, morgen_ist_naechster_tag: morgen === b.tagPlus(heute, 1),
    frei_heute: b.freierTag(db, heute) || (b.wochentag(heute) > 5 ? { art: 'wochenende', name: 'Wochenende' } : null),
    einrichtung: b.einstellung(db, 'company_name', ''),
    // Die nächsten Termine (drei Wochen), mit Mitbringen und Zusage-Stand
    termine: rechte.hatRecht(db, req.user, 'kalender') ? termine.termineIm(db, req.user, heute, b.tagPlus(heute, 21)).slice(0, 12) : [],
    // Schließtage der nächsten drei Monate — das will jede Familie früh wissen
    schliesstage: db.prepare(`SELECT id, titel, datum, bis_datum FROM termine WHERE art = 'geschlossen' AND deleted_at IS NULL
      AND COALESCE(bis_datum, datum) >= ? AND datum <= ? ORDER BY datum`).all(heute, b.tagPlus(heute, 92)),
    geburtstage: termine.geburtstageIm(db, req.user, heute, b.tagPlus(heute, 14)),
    passwort_aendern: !req.user.passwort_selbst,
  };
  if (rechte.istEltern(req.user)) Object.assign(aus, { rolle: 'eltern' }, fuerEltern(db, req.user, heute, morgen));
  else Object.assign(aus, { rolle: 'team' }, fuerTeam(db, heute, morgen));
  res.json(aus);
});

module.exports = router;
module.exports.naechsterBetreuungstag = naechsterBetreuungstag;
