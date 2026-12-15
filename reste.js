// Reste beim Löschen.
//
// Die Datenbank läuft OHNE Fremdschlüssel-Schutz (database/init.js schaltet ihn bewusst ab): sql.js
// schaltet ihn beim Speichern ohnehin jedes Mal ab. Die „ON DELETE CASCADE"-Angaben im Schema wirken also
// NIE — sie dokumentieren nur. Was mit abhängigen Zeilen geschieht, steht deshalb HIER, an einer Stelle:
//
//   * ANHAENGSEL — Zeilen, die ohne ihr Gegenstück sinnlos sind (Merker, Einstellung, Verknüpfung — und
//     alles, was an einem Kind oder einer Familie hängt). Wer das Gegenstück HART löscht, ruft danach
//     `nachLoeschen(db, '<tabelle>')`. `aufraeumen()` fängt beim Start, nach dem Zurückspielen und einmal am
//     Tag auf, was trotzdem liegen blieb, und schreibt ins Protokoll, was es entfernt hat.
//   * BLEIBT — Inhalt, der auch ohne sein Gegenstück etwas sagt (ein Aushang, eine Notiz, ein Dokument).
//     Wird hier NIE gelöscht, auch wenn der Verweis ins Leere zeigt.
//
// Wichtig: „Papierkorb" (deleted_at) ist KEIN Löschen in diesem Sinn — dort bleibt alles stehen und lässt
// sich wiederherstellen. Hier geht es nur um das endgültige Entfernen (routes/papierkorb.js, routes/users.js).
//
// Jeder Fremdschlüssel im Schema MUSS in genau einer der beiden Listen stehen — tests/reste.js prüft das
// an einer frisch angelegten Datenbank. Neue Tabelle mit Verweis → hier einordnen, sonst wird der Test rot.
'use strict';

// Reihenfolge zählt: erst, was direkt am Gelöschten hängt, dann dessen Anhängsel (Kinder hängen an der
// Familie, die Anwesenheit am Kind).
const ANHAENGSEL = [
  // Konten
  ['user_seen', 'user_id', 'users', 'Gesehen-Merker gelöschter Konten'],
  ['user_sitzung', 'user_id', 'users', 'Sitzungen gelöschter Konten'],
  ['user_avatars', 'user_id', 'users', 'Profilbilder gelöschter Konten'],
  ['kontakt_profil', 'user_id', 'users', 'Kontakt-Freigaben gelöschter Konten'],
  ['push_prefs', 'user_id', 'users', 'Meldungs-Einstellungen gelöschter Konten'],
  ['push_subscriptions', 'user_id', 'users', 'Push-Anmeldungen gelöschter Konten'],
  ['twofa_secrets', 'user_id', 'users', 'Zwei-Faktor-Schlüssel gelöschter Konten'],
  ['twofa_devices', 'user_id', 'users', 'Gemerkte Geräte gelöschter Konten'],
  ['bulletin_gelesen', 'user_id', 'users', 'Lesevermerke gelöschter Konten'],
  ['nachricht_gelesen', 'user_id', 'users', 'Gelesen-Merker gelöschter Konten'],
  // Aushänge und Notizen
  ['bulletin_gelesen', 'entry_id', 'bulletin_entries', 'Lesevermerke gelöschter Aushänge'],
  ['note_shares', 'note_id', 'notes', 'Freigaben gelöschter Notizen'],
  ['note_shares', 'user_id', 'users', 'Freigaben an gelöschte Konten'],
  ['note_offers', 'note_id', 'notes', 'Angebote gelöschter Notizen'],
  ['note_offers', 'to_user_id', 'users', 'Angebote an gelöschte Konten'],
  ['note_offers', 'from_user_id', 'users', 'Angebote gelöschter Konten'],
  ['notiz_erinnerungen', 'note_id', 'notes', 'Erinnerungen an gelöschte Notizen'],
  ['notiz_erinnerungen', 'user_id', 'users', 'Notiz-Erinnerungen gelöschter Konten'],
  // Familien: mit ihnen gehen Kinder, Nachrichten-Faden und Zusagen
  ['kinder', 'familie_id', 'familien', 'Kinder gelöschter Familien'],
  ['bezugspersonen', 'familie_id', 'familien', 'Bezugspersonen gelöschter Familien'],
  ['nachrichten', 'familie_id', 'familien', 'Nachrichten gelöschter Familien'],
  ['nachricht_gelesen', 'familie_id', 'familien', 'Gelesen-Merker gelöschter Familien'],
  ['termin_zusagen', 'familie_id', 'familien', 'Zusagen gelöschter Familien'],
  // Kinder: mit ihnen geht alles, was über sie geführt wurde
  ['kind_abwesenheit', 'kind_id', 'kinder', 'Abwesenheiten gelöschter Kinder'],
  ['abholungen', 'kind_id', 'kinder', 'Abholmeldungen gelöschter Kinder'],
  ['anwesenheit', 'kind_id', 'kinder', 'Anwesenheit gelöschter Kinder'],
  ['tagesnotizen', 'kind_id', 'kinder', 'Tagesnotizen gelöschter Kinder'],
  ['vorrat', 'kind_id', 'kinder', 'Vorrats-Bitten gelöschter Kinder'],
  // Termine
  ['termin_zusagen', 'termin_id', 'termine', 'Zusagen zu gelöschten Terminen'],
  ['termin_beitraege', 'termin_id', 'termine', 'Mitbring-Listen gelöschter Termine'],
  ['termin_erinnert', 'termin_id', 'termine', 'Versand-Merker gelöschter Termine'],
].map(([tabelle, spalte, auf, text]) => ({ tabelle, spalte, auf, text }));

// Inhalt: bleibt stehen, auch wenn der Verweis ins Leere zeigt. Grund steht dabei.
const BLEIBT = [
  ['bezugspersonen', 'user_id', 'users', 'der EINTRAG der Bezugsperson bleibt, wenn ihr Zugang gelöscht wird (sie darf weiter abholen) — konto-loeschen.js löst nur die Verbindung'],
  ['notes', 'user_id', 'users', 'Notiz-Inhalt — das Löschen eines Kontos entfernt seine Notizen ausdrücklich (konto-loeschen.js)'],
  ['bulletin_entries', 'created_by', 'users', 'Aushang (Name dann „Gelöschtes Konto"); läuft nach seiner Frist von selbst ab'],
  ['documents', 'folder_id', 'doc_folders', 'Dokument mit Datei auf der Platte — nur der Ordner-Löschweg entfernt es'],
  ['documents', 'uploaded_by', 'users', 'nur Vermerk, wer hochgeladen hat'],
  ['doc_folders', 'parent_id', 'doc_folders', 'Ordner mit Inhalt — nur der Ordner-Löschweg entfernt ihn'],
  ['doc_folders', 'created_by', 'users', 'nur Vermerk, wer angelegt hat'],
].map(([tabelle, spalte, auf, grund]) => ({ tabelle, spalte, auf, grund }));

const loeschSql = (a) =>
  `DELETE FROM ${a.tabelle} WHERE ${a.spalte} IS NOT NULL AND ${a.spalte} NOT IN (SELECT id FROM ${a.auf})`;

// Welche Beziehungen hängen (auch über eine Stufe) an diesen Tabellen?
function betroffen(tabellen) {
  const eltern = new Set(tabellen);
  let mehr = true;
  while (mehr) {
    mehr = false;
    for (const a of ANHAENGSEL) if (eltern.has(a.auf) && !eltern.has(a.tabelle)) { eltern.add(a.tabelle); mehr = true; }
  }
  return ANHAENGSEL.filter(a => eltern.has(a.auf));
}

function entfernen(db, liste) {
  const weg = [];
  for (const a of liste) {
    let n = 0;
    try { n = db.prepare(loeschSql(a)).run().changes; } catch (_) { /* Tabelle fehlt (ältere Sicherung) */ }
    if (n) weg.push({ text: a.text, anzahl: n });
  }
  return weg;
}

/**
 * Nach einem harten Löschen: die Anhängsel der genannten Tabelle(n) mit entfernen. Leise, ohne Protokoll —
 * das Löschen selbst ist protokolliert (oder bewusst nicht). Liefert [{ text, anzahl }].
 */
function nachLoeschen(db, ...tabellen) {
  return entfernen(db, betroffen(tabellen));
}

/**
 * Alles Liegengebliebene entfernen (Start, Zurückspielen, Tageslauf). Schreibt ins Protokoll, wenn etwas
 * da war. Liefert [{ text, anzahl }].
 */
function aufraeumen(db, anlass) {
  const weg = entfernen(db, ANHAENGSEL);
  if (weg.length) {
    const details = `${anlass || 'Aufräumen'}: ` + weg.map(w => `${w.anzahl} ${w.text}`).join(', ');
    console.log('[reste] ' + details);
    try {
      require('./audit').logAudit(db, { userId: null, username: 'System', action: 'reste_aufgeraeumt', details });
    } catch (e) { console.error('reste: Protokoll fehlgeschlagen:', e.message); }
  }
  return weg;
}

module.exports = { ANHAENGSEL, BLEIBT, nachLoeschen, aufraeumen };
