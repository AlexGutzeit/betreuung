// Endgültig löschen — Konten, Kinder, Familien.
//
// Was aufbewahrt werden muss, hängt am KIND und an der FAMILIE — nicht am Konto. Deshalb:
//   * Kinder und Familien kommen in den PAPIERKORB (ausgeblendet, wiederherstellbar). Endgültig löschen kann
//     nur ein Admin, und nur aus dem Papierkorb — zwei Schritte, damit aus einem Fehlgriff kein Datenverlust wird.
//   * Ein KONTO löscht die Leitung direkt (routes/users.js).
//
// Was mit einem KONTO geht und was bleibt:
//   geht:    eigene Notizen (auch geteilte, samt Gästen und Erinnerungen), alle Anhängsel des Kontos
//            (Einstellungen, Geräte, Lesevermerke … — reste.js) und die Profilbild-Dateien.
//   bleibt:  Aushänge, Termine und Dokumente, die es angelegt hat; seine Nachrichten (im Faden steht der
//            Name zum Zeitpunkt); das Protokoll. Wo der Name fehlt, zeigt die App „Gelöschtes Konto".
//            War es als Bezugsperson mit Familien verbunden, bleiben diese EINTRÄGE stehen (die Oma darf weiter
//            abholen) — nur der Zugang ist weg.
//
// Was mit einem KIND geht: Steckbrief, Abwesenheiten, Anwesenheit, Tagesnotizen, Abholmeldungen, Vorrat —
// alles, was über dieses Kind geführt wurde. Der Stundennachweis ist danach nicht mehr zu erzeugen; der
// Bestätigungsdialog sagt das.
//
// Was mit einer FAMILIE geht: ihre Kinder (wie oben), der Nachrichten-Faden, ihre Zusagen und Mitbring-Einträge
// und die Liste ihrer Bezugspersonen. Die ZUGÄNGE bleiben: Elternkonten gehören danach zu keiner Familie mehr
// (sie ruhen, bis die Leitung sie neu zuordnet oder löscht), Bezugspersonen behalten ihre übrigen Verbindungen.
'use strict';

const fs = require('fs');
const reste = require('./reste');

const zahl = (db, sql, ...p) => { try { return db.prepare(sql).get(...p).n; } catch (_) { return 0; } };

// ── Konto ─────────────────────────────────────────────────────────────────────────────────────
/** Was beim endgültigen Löschen eines Kontos geht und was bleibt — für den Bestätigungsdialog. */
function vorschau(db, userId) {
  return {
    geht: { notizen: zahl(db, 'SELECT COUNT(*) AS n FROM notes WHERE user_id = ?', userId) },
    bleibt: {
      aushaenge: zahl(db, 'SELECT COUNT(*) AS n FROM bulletin_entries WHERE created_by = ?', userId),
      nachrichten: zahl(db, 'SELECT COUNT(*) AS n FROM nachrichten WHERE von_user = ? AND deleted_at IS NULL', userId),
      termine: zahl(db, 'SELECT COUNT(*) AS n FROM termine WHERE created_by = ? AND deleted_at IS NULL', userId),
    },
  };
}

/**
 * Den Inhalt eines Kontos löschen (nicht das Konto selbst, nicht seine Anhängsel — das macht der Aufrufer
 * danach mit reste.nachLoeschen). Öffnet KEINE Transaktion: Der Aufrufer fasst alles in eine.
 * Liefert { zahlen, notizen } — die Notiz-Nummern, damit der Aufrufer offene Live-Räume schließen kann.
 */
function inhaltLoeschen(db, userId) {
  const notizen = db.prepare('SELECT id FROM notes WHERE user_id = ?').all(userId).map(r => r.id);
  for (const id of notizen) {
    for (const t of ['note_shares', 'note_offers', 'note_gesehen', 'note_gaeste', 'notiz_erinnerungen']) db.prepare(`DELETE FROM ${t} WHERE note_id = ?`).run(id);
    db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  }
  // Mitbring-Posten, die das Konto für seine Familie übernommen hat, bleiben der Familie; nur der Verweis fällt weg
  db.prepare('UPDATE termin_beitraege SET user_id = NULL WHERE user_id = ?').run(userId);
  return { zahlen: { notizen: notizen.length }, notizen };
}

/** Profilbild-Dateien des Kontos von der Platte (die Zeile in user_avatars ist ein Anhängsel, reste.js). */
function profilbildWeg(userId) {
  try {
    const { dateiFuer, GROESSEN } = require('./routes/avatare');
    for (const g of [...Object.keys(GROESSEN), 'original']) { try { fs.unlinkSync(dateiFuer(userId, g)); } catch (_) { /* schon weg */ } }
  } catch (_) { /* ohne Profilbild-Modul nichts zu tun */ }
}

/** Ein Konto mit allem, was nur ihm gehört, entfernen. Öffnet KEINE Transaktion. */
function kontoEntfernen(db, userId) {
  const weg = inhaltLoeschen(db, userId);
  // Als Bezugsperson eingetragen? Der Eintrag bleibt (mit dem Namen des Kontos), nur die Verbindung zum Zugang fällt weg.
  const u = db.prepare('SELECT name FROM users WHERE id = ?').get(userId);
  db.prepare("UPDATE bezugspersonen SET name = CASE WHEN COALESCE(name, '') = '' THEN ? ELSE name END, user_id = NULL WHERE user_id = ?").run(u ? u.name : '', userId);
  db.prepare('UPDATE abholungen SET uebernommen_von = NULL WHERE uebernommen_von = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  reste.nachLoeschen(db, 'users');
  return weg;
}

/** „3 Notizen" — nur was es gab. */
function beschreiben(z) {
  const teile = [[z.notizen, 'Notiz', 'Notizen'], [z.kinder, 'Kind', 'Kinder'], [z.bezugspersonen, 'Bezugsperson', 'Bezugspersonen'],
    [z.nachrichten, 'Nachricht', 'Nachrichten'], [z.abwesenheiten, 'Abwesenheit', 'Abwesenheiten'], [z.anwesenheit, 'Anwesenheitstag', 'Anwesenheitstage'],
    [z.tagesnotizen, 'Tagesnotiz', 'Tagesnotizen']]
    .filter(([n]) => n).map(([n, e, m]) => `${n} ${n === 1 ? e : m}`);
  return teile.length ? teile.join(', ') : 'kein Inhalt';
}

// ── Kind ──────────────────────────────────────────────────────────────────────────────────────
const KIND_TABELLEN = [['kind_abwesenheit', 'abwesenheiten'], ['anwesenheit', 'anwesenheit'], ['tagesnotizen', 'tagesnotizen'],
  ['abholungen', 'abholungen'], ['vorrat', 'vorrat']];

function kindVorschau(db, kindId) {
  return Object.fromEntries(KIND_TABELLEN.map(([t, name]) => [name, zahl(db, `SELECT COUNT(*) AS n FROM ${t} WHERE kind_id = ?`, kindId)]));
}

/** Ein Kind mit allem, was über es geführt wurde, entfernen. Öffnet KEINE Transaktion. Liefert die Zahlen. */
function kindEntfernen(db, kindId) {
  const z = kindVorschau(db, kindId);
  db.prepare('DELETE FROM kinder WHERE id = ?').run(kindId);
  reste.nachLoeschen(db, 'kinder');
  return { ...z, kinder: 1 };
}

// ── Familie ───────────────────────────────────────────────────────────────────────────────────
function familieVorschau(db, familieId) {
  const kinder = db.prepare('SELECT id FROM kinder WHERE familie_id = ?').all(familieId).map(k => k.id);
  const summe = { kinder: kinder.length, bezugspersonen: zahl(db, 'SELECT COUNT(*) AS n FROM bezugspersonen WHERE familie_id = ?', familieId),
    nachrichten: zahl(db, 'SELECT COUNT(*) AS n FROM nachrichten WHERE familie_id = ?', familieId) };
  for (const id of kinder) for (const [k, n] of Object.entries(kindVorschau(db, id))) summe[k] = (summe[k] || 0) + n;
  return summe;
}
/**
 * Die Zugänge, die nach dem Löschen der Familie zu KEINER Familie mehr gehören (sie bleiben erhalten und warten
 * unter „Familien" auf eine neue Zuordnung). Wer noch mit einer anderen laufenden Familie verbunden ist — als
 * Eltern oder Bezugsperson —, zählt nicht: Für den ändert sich nur, dass diese eine Verbindung fehlt.
 */
function familieZugaenge(db, familieId) {
  return zahl(db, `SELECT COUNT(*) AS n FROM users u WHERE u.role = 'eltern'
    AND (u.familie_id = ? OR EXISTS (SELECT 1 FROM bezugspersonen b WHERE b.user_id = u.id AND b.familie_id = ?))
    AND NOT EXISTS (SELECT 1 FROM familien f WHERE f.id = u.familie_id AND f.id != ? AND f.deleted_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM bezugspersonen b JOIN familien f ON f.id = b.familie_id WHERE b.user_id = u.id AND f.id != ? AND f.deleted_at IS NULL)`,
    familieId, familieId, familieId, familieId);
}

/**
 * Eine Familie mit Kindern, Bezugspersonen-Liste und Faden entfernen. Öffnet KEINE Transaktion.
 * Die Zugänge bleiben: Elternkonten verlieren nur die Familie, Bezugspersonen nur diese Verbindung.
 * Liefert { zahlen, zugaenge } — wie viele Zugänge danach ohne diese Familie sind.
 */
/**
 * Ein Elternkonto verlässt seine Familie (andere Familie zugeteilt, Familie gelöscht). Seine Lesevermerke an den
 * Aushängen galten FÜR DIESE FAMILIE („Familie Sommer hat bestätigt") — sie dürfen nicht in die nächste mitwandern.
 */
function familieVerlassen(db, userId) {
  db.prepare('DELETE FROM bulletin_gelesen WHERE user_id = ?').run(userId);
}

function familieEntfernen(db, familieId) {
  const zahlen = familieVorschau(db, familieId);
  const zugaenge = familieZugaenge(db, familieId);
  for (const u of db.prepare("SELECT id FROM users WHERE familie_id = ? AND role = 'eltern'").all(familieId)) familieVerlassen(db, u.id);
  db.prepare("UPDATE users SET familie_id = NULL WHERE familie_id = ? AND role = 'eltern'").run(familieId);
  // Posten in Mitbring-Listen: vom Team vorgegebene werden wieder frei, eigene der Familie gehen mit
  db.prepare('UPDATE termin_beitraege SET familie_id = NULL, user_id = NULL WHERE familie_id = ? AND vom_team = 1').run(familieId);
  db.prepare('DELETE FROM termin_beitraege WHERE familie_id = ?').run(familieId);
  db.prepare('DELETE FROM familien WHERE id = ?').run(familieId);
  reste.nachLoeschen(db, 'familien');   // Kinder, Bezugspersonen, Faden, Zusagen — und über die Kinder alles Weitere
  return { zahlen, zugaenge };
}

module.exports = { vorschau, inhaltLoeschen, profilbildWeg, kontoEntfernen, beschreiben,
  kindVorschau, kindEntfernen, familieVorschau, familieZugaenge, familieEntfernen, familieVerlassen };
