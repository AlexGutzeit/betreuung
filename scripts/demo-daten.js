#!/usr/bin/env node
// Beispieldaten für eine LEERE Datenbank — zum Ausprobieren, für Bildschirmfotos und für Oberflächentests.
//
//   DB_PATH=./data/demo.db node scripts/demo-daten.js
//
// Legt eine kleine Tagespflege an: zwei Teamkonten neben den Erstkonten, vier Familien mit fünf Kindern,
// Elternkonten, Termine (auch eine Serie und Schließtage), Aushänge, Nachrichten, Vorrat, Abwesenheiten,
// Anwesenheit der letzten Wochen. Alle Namen sind erfunden. Alle Konten bekommen dasselbe Passwort
// (Vorgabe „Demo-1234!", sonst DEMO_PASSWORT) — NIE auf einer Datenbank mit echten Daten ausführen:
// Das Skript weigert sich, sobald es schon eine Familie gibt.
'use strict';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'demo-geheimnis-mindestens-32-zeichen-lang';
const path = require('path');
const bcrypt = require(path.join(__dirname, '..', 'node_modules', 'bcryptjs'));
const { initDatabase, getDb, saveToFile } = require('../database/init');
const b = require('../betreuung');
const { berlinHeute } = require('../zeit');

(async () => {
  const still = console.log; console.log = () => {};
  await initDatabase();
  console.log = still;
  const db = getDb();
  if (db.prepare('SELECT COUNT(*) AS n FROM familien').get().n) { console.error('Abbruch: In dieser Datenbank gibt es schon Familien. Beispieldaten nur in eine leere Datenbank.'); process.exit(1); }
  const PASSWORT = process.env.DEMO_PASSWORT || 'Demo-1234!';
  const hash = bcrypt.hashSync(PASSWORT, 8);
  const heute = berlinHeute();
  const tag = (n) => b.tagPlus(heute, n);
  // Der nächste Werktag ab heute + n (Termine sollen nicht aufs Wochenende fallen)
  const werktag = (n) => { let d = tag(n); while (b.wochentag(d) > 5) d = b.tagPlus(d, 1); return d; };
  const ein = (sql, ...p) => db.prepare(sql).run(...p).lastInsertRowid;

  db.prepare('UPDATE users SET password_hash = ?, passwort_selbst = 1').run(hash);
  db.prepare("UPDATE users SET name = 'Sabine Lindner' WHERE username = 'leitung'").run();
  const leitung = db.prepare("SELECT id FROM users WHERE username = 'leitung'").get().id;
  const konto = (username, name, role, extra = {}) => ein(`INSERT INTO users (username, password_hash, name, role, familie_id, can_bulletin, can_termine, can_upload, can_kinder, passwort_selbst)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, username, hash, name, role, extra.familie || null, extra.bulletin ? 1 : 0, extra.termine ? 1 : 0, extra.upload ? 1 : 0, 0, extra.start ? 0 : 1);
  const jana = konto('jana', 'Jana Albrecht', 'betreuer', { bulletin: true, termine: true });

  for (const [k, v] of [['company_name', 'Kindertagespflege Wiesenkinder'], ['app_name', 'Wiesenkinder'], ['app_short_name', 'Wiesenkinder'], ['company_street', 'Am Anger 4'], ['bundesland', 'BY']]) {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, v);
  }

  const familie = (name) => ein('INSERT INTO familien (name) VALUES (?)', name);
  const kind = (fid, vorname, nachname, geburt, zeiten, extra = {}) => ein(`INSERT INTO kinder (familie_id, vorname, nachname, geburtsdatum, betreuung_von, zeiten, allergien, hinweise, arzt, einwilligungen)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, fid, vorname, nachname, geburt, tag(-200), JSON.stringify(zeiten), extra.allergien || '', extra.hinweise || '', extra.arzt || '',
    JSON.stringify(extra.einwilligungen || ['Sonnencreme auftragen', 'Ausflüge in die Umgebung']));
  const jahr = Number(heute.slice(0, 4));
  const woche = (von, bis, tage) => Object.fromEntries(tage.map(t => [t, [von, bis]]));

  const fSommer = familie('Familie Sommer'), fWinter = familie('Familie Winter'), fBerg = familie('Familie Berger'), fKlee = familie('Familie Klee');
  const emma = kind(fSommer, 'Emma', 'Sommer', `${jahr - 2}-03-14`, woche('08:00', '15:00', [1, 2, 3, 4, 5]), { allergien: 'Erdnüsse', arzt: 'Dr. Beispiel, Tel. 0000 12345', einwilligungen: ['Sonnencreme auftragen', 'Zecken entfernen', 'Ausflüge in die Umgebung', 'Fotos für die Eltern der Gruppe'] });
  const paul = kind(fSommer, 'Paul', 'Sommer', `${jahr - 1}-${tag(4).slice(5)}`, woche('08:00', '13:00', [1, 2, 3, 4]));
  const finn = kind(fWinter, 'Finn', 'Winter', `${jahr - 2}-08-02`, woche('07:30', '14:30', [1, 2, 3, 4, 5]), { hinweise: 'Schläft nur mit seinem Stoffhasen ein.' });
  const lina = kind(fBerg, 'Lina', 'Berger', `${jahr - 3}-11-20`, woche('08:30', '15:00', [1, 3, 5]), { allergien: 'Kuhmilch (Laktose)' });
  const noah = kind(fKlee, 'Noah', 'Klee', `${jahr - 1}-01-09`, woche('08:00', '12:30', [2, 3, 4]));
  const maria = konto('maria.sommer', 'Maria Sommer', 'eltern', { familie: fSommer });
  const peter = konto('peter.sommer', 'Peter Sommer', 'eltern', { familie: fSommer, start: true });
  const wilma = konto('wilma.winter', 'Wilma Winter', 'eltern', { familie: fWinter });
  const tom = konto('tom.berger', 'Tom Berger', 'eltern', { familie: fBerg });
  // Bezugspersonen: Menschen rund um eine Familie — mit oder ohne eigenen Zugang, je Person eigene Haken.
  //  · Oma Helga hat einen Zugang und darf abholen: Sie bekommt „Wer holt ab?" und kann übernehmen.
  //  · Die Nachbarin steht nur in der Liste (kein Zugang).
  //  · Wilma Winter ist Mutter von Finn UND Bezugsperson bei Familie Sommer (ein Konto, zwei Verbindungen).
  const helga = konto('helga.sommer', 'Helga Sommer', 'eltern', {});
  const bezug = (fid, name, bez, tel, felder = {}) => ein(`INSERT INTO bezugspersonen (familie_id, user_id, name, beziehung, telefon, abholen, notfall, r_kalender, r_aushang, gesundheit, r_melden, r_nachrichten, r_tagesnotiz, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, fid, felder.konto || null, name, bez, tel, felder.abholen === false ? 0 : 1, felder.notfall ? 1 : 0,
    felder.kalender === false ? 0 : 1, felder.aushang === false ? 0 : 1, felder.gesundheit ? 1 : 0, felder.melden ? 1 : 0, felder.nachrichten ? 1 : 0, felder.tagesnotiz ? 1 : 0, leitung);
  // Allergien und Hinweise haben die Eltern nur für die Oma freigegeben — für die Freundin nicht (Vorgabe).
  bezug(fSommer, 'Helga Sommer', 'Oma', '0000 111111', { konto: helga, notfall: true, tagesnotiz: true, gesundheit: true });
  bezug(fSommer, 'Wilma Winter', 'Freundin der Familie', '0000 444444', { konto: wilma });
  bezug(fWinter, 'Ute Brandt', 'Nachbarin', '0000 222222');
  bezug(fBerg, 'Karl Berger', 'Opa', '0000 333333', { notfall: true });
  db.prepare('INSERT INTO kontakt_profil (user_id, zeigen, telefon, telefon_zeigen, email, email_zeigen, info) VALUES (?, 1, ?, 1, ?, 0, ?)').run(wilma, '0000 444444', 'wilma@example.org', 'Wir suchen eine Fahrgemeinschaft aus Richtung Bahnhof.');
  // Geburtstage: Die Leitung hat ihren freigegeben (in sechs Tagen), Maria hat ihren hinterlegt, aber nicht freigegeben.
  db.prepare('INSERT INTO kontakt_profil (user_id, zeigen, telefon, telefon_zeigen, geburtstag, geburtstag_zeigen) VALUES (?, 0, ?, 1, ?, 1)').run(leitung, '0000 555555', tag(6).slice(5));
  db.prepare('INSERT INTO kontakt_profil (user_id, zeigen, geburtstag, geburtstag_zeigen) VALUES (?, 0, ?, 0)').run(maria, tag(2).slice(5));
  // Pauls Eltern haben seinen Geburtstag freigegeben — er steht bei allen im Kalender. Die übrigen Kinder nicht.
  db.prepare('UPDATE kinder SET geburtstag_zeigen = 1 WHERE id = ?').run(paul);

  // Anwesenheit der letzten vier Wochen (ohne heute) — damit der Stundennachweis etwas zeigt
  for (let n = -28; n < 0; n++) {
    const d = tag(n);
    for (const k of db.prepare('SELECT * FROM kinder').all()) {
      const z = b.gebuchtAm(k, d);
      if (!Array.isArray(z) || b.freierTag(db, d, 'BY')) continue;
      if ((n + k.id) % 11 === 0) continue;   // ab und zu fehlt ein Tag
      const [h, m] = z[0].split(':').map(Number), [h2, m2] = z[1].split(':').map(Number);
      const fmt = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
      db.prepare('INSERT INTO anwesenheit (kind_id, datum, gebracht, abgeholt, geaendert_von) VALUES (?, ?, ?, ?, ?)').run(k.id, d, fmt(h * 60 + m + ((n * 7 + k.id * 3) % 12)), fmt(h2 * 60 + m2 - ((n * 5 + k.id) % 14 + 14) % 14), leitung);
    }
  }
  // Heute: zwei sind schon da — nur an einem Betreuungstag (am Wochenende wäre „2 sind da" Unsinn)
  const betreuungHeute = b.wochentag(heute) <= 5 && !b.freierTag(db, heute, 'BY');
  if (betreuungHeute) {
    db.prepare('INSERT INTO anwesenheit (kind_id, datum, gebracht, geaendert_von) VALUES (?, ?, ?, ?)').run(emma, heute, '07:52', leitung);
    db.prepare('INSERT INTO anwesenheit (kind_id, datum, gebracht, geaendert_von) VALUES (?, ?, ?, ?)').run(lina, heute, '08:34', jana);
  }

  const abw = (kid, art, von, bis, text, wer, gesehen) => ein(`INSERT INTO kind_abwesenheit (kind_id, art, von, bis, kommentar, created_by, updated_by, gesehen_am, gesehen_von) VALUES (?, ?, ?, ?, ?, ?, ?, ${gesehen ? "datetime('now')" : 'NULL'}, ?)`, kid, art, von, bis, text, wer, wer, gesehen ? leitung : null);
  abw(finn, 'krank', heute, tag(2), 'Fieber seit gestern Abend', wilma, false);
  abw(lina, 'urlaub', werktag(12), b.tagPlus(werktag(12), 6), 'Wir sind bei den Großeltern', tom, true);
  abw(emma, 'krank', tag(-16), tag(-14), 'Magen-Darm', maria, true);
  ein('INSERT INTO abholungen (kind_id, datum, wer, uhrzeit, kommentar, created_by) VALUES (?, ?, ?, ?, ?, ?)', emma, betreuungHeute ? heute : werktag(1), 'Oma Helga', '14:30', 'hat den Kindersitz dabei', maria);

  const termin = (felder) => ein(`INSERT INTO termine (titel, beschreibung, ort, datum, bis_datum, von_zeit, bis_zeit, art, nur_team, mitbringen, zusage, zusage_bis, serie_id, created_by, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, felder.titel, felder.text || '', felder.ort || '', felder.datum, felder.bis || null, felder.von || null, felder.ende || null,
    felder.art || 'termin', felder.team ? 1 : 0, (felder.mit || []).join('\n'), felder.zusage ? 1 : 0, felder.frist || null, felder.serie || null, leitung, leitung);
  termin({ titel: 'Waldtag', art: 'ausflug', datum: werktag(1), von: '09:00', ende: '12:00', ort: 'Stadtwald, Treffpunkt am Parkplatz', mit: ['Matschhose', 'Wechselsocken', 'Trinkflasche'], text: 'Wir sammeln Kastanien und Blätter.' });
  const fest = termin({ titel: 'Laternenfest', art: 'fest', datum: werktag(9), von: '17:00', ende: '19:00', ort: 'Garten der Tagespflege', zusage: true, frist: werktag(5), text: 'Mit Laternenumzug und Punsch. Geschwister und Großeltern sind willkommen.' });
  termin({ titel: 'Elternabend', art: 'elternabend', datum: werktag(16), von: '19:30', ende: '21:00', zusage: true });
  termin({ titel: 'Fortbildung Erste Hilfe am Kind', art: 'geschlossen', datum: werktag(6) });
  termin({ titel: 'Betriebsferien', art: 'geschlossen', datum: werktag(30), bis: b.tagPlus(werktag(30), 4) });
  termin({ titel: 'Teambesprechung', datum: werktag(3), von: '15:15', team: true });
  // Serie: jede Woche Turnen, zehnmal
  const serie = 'demo-turnen';
  const start = werktag(2);
  db.prepare(`INSERT INTO termin_serien (serie_id, freq, anchor_date, interval_weeks, end_type, end_count, vorlage, erzeugt_bis, created_by) VALUES (?, 'weekly', ?, 1, 'count', 10, ?, ?, ?)`)
    .run(serie, start, JSON.stringify({ titel: 'Turnen', datum: start, von_zeit: '10:00', bis_zeit: '11:00', art: 'termin', mitbringen: 'Turnschläppchen', erinnern: 1 }), b.tagPlus(start, 70), leitung);
  for (let i = 0; i < 10; i++) termin({ titel: 'Turnen', datum: b.tagPlus(start, i * 7), von: '10:00', ende: '11:00', mit: ['Turnschläppchen'], serie });
  db.prepare("INSERT INTO termin_zusagen (termin_id, familie_id, antwort, personen, kommentar, user_id) VALUES (?, ?, 'ja', 4, 'Oma kommt mit', ?)").run(fest, fSommer, maria);
  db.prepare("INSERT INTO termin_zusagen (termin_id, familie_id, antwort, user_id) VALUES (?, ?, 'nein', ?)").run(fest, fBerg, tom);
  for (const [text, fid] of [['Kinderpunsch', fWinter], ['Kuchen', null], ['Brezeln', null]]) db.prepare('INSERT INTO termin_beitraege (termin_id, text, familie_id, vom_team) VALUES (?, ?, ?, 1)').run(fest, text, fid);
  db.prepare('INSERT INTO termin_beitraege (termin_id, text, familie_id, user_id, vom_team) VALUES (?, ?, ?, ?, 0)').run(fest, 'Kürbissuppe', fSommer, maria);

  const aushang = (titel, text, extra = {}) => ein('INSERT INTO bulletin_entries (created_by, updated_by, title, text, art, bestaetigen, nur_team, auto_delete_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    extra.von || leitung, extra.von || leitung, titel, text, extra.art || 'info', extra.bestaetigen ? 1 : 0, extra.team ? 1 : 0, extra.ablauf || null);
  const regel = aushang('Neue Abholregelung ab nächstem Monat', 'Liebe Eltern,\n\nbitte holt eure Kinder künftig bis spätestens 15:00 Uhr ab. Wer es einmal nicht schafft, sagt bitte kurz über „Nachrichten" Bescheid.\n\nDanke euch!', { bestaetigen: true });
  aushang('Magen-Darm-Infekt in der Gruppe', 'In unserer Gruppe ist ein Fall von Magen-Darm-Infekt aufgetreten.\n\nBitte achtet in den nächsten Tagen auf Anzeichen bei eurem Kind und lasst es im Zweifel zu Hause.', { art: 'krankheit', ablauf: tag(10), von: jana });
  aushang('Wechselwäsche bitte durchsehen', 'Es wird kälter — schaut bitte, ob die Wechselwäsche im Fach noch passt.');
  aushang('Dienstplan in der Ablage', 'Der neue Dienstplan liegt im Ordner „Team".', { team: true });
  db.prepare("INSERT INTO bulletin_gelesen (entry_id, user_id, gelesen_am, bestaetigt_am) VALUES (?, ?, datetime('now', '+1 minute'), datetime('now', '+1 minute'))").run(regel, wilma);
  db.prepare("INSERT INTO bulletin_gelesen (entry_id, user_id, gelesen_am) VALUES (?, ?, datetime('now', '+1 minute'))").run(regel, tom);

  const nachricht = (fid, wer, name, team, text, vorMin) => ein(`INSERT INTO nachrichten (familie_id, von_user, von_name, vom_team, text, created_at) VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now', ?))`, fid, wer, name, team, text, `-${vorMin} minutes`);
  nachricht(fSommer, maria, 'Maria Sommer', 0, 'Guten Morgen! Emma hat heute Nacht schlecht geschlafen und ist bestimmt früh müde.', 190);
  nachricht(fSommer, leitung, 'Sabine Lindner', 1, 'Danke für den Hinweis — wir legen sie mittags etwas früher hin.', 175);
  nachricht(fSommer, maria, 'Maria Sommer', 0, 'Super, danke! Heute holt übrigens Oma ab.', 20);
  nachricht(fBerg, leitung, 'Sabine Lindner', 1, 'Hallo Herr Berger, Lina hat ihre Mütze bei uns vergessen — sie hängt an ihrem Haken.', 1500);
  db.prepare("INSERT INTO nachricht_gelesen (user_id, familie_id, gelesen_bis) VALUES (?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now', '-60 minutes'))").run(leitung, fSommer);

  const vorrat = (kid, text, status) => ein(`INSERT INTO vorrat (kind_id, text, status, created_by, updated_by, gebracht_von, gebracht_am) VALUES (?, ?, ?, ?, ?, ?, ${status === 'gebracht' ? "datetime('now')" : 'NULL'})`, kid, text, status, leitung, leitung, status === 'gebracht' ? tom : null);
  vorrat(emma, 'Windeln', 'offen'); vorrat(paul, 'Wechselwäsche', 'offen'); vorrat(finn, 'Feuchttücher', 'offen'); vorrat(lina, 'Hausschuhe', 'gebracht');
  db.prepare("INSERT INTO tagesnotizen (kind_id, datum, essen, schlaf_von, schlaf_bis, stimmung, text, gemeldet, created_by, updated_by) VALUES (?, ?, 'gut', '12:15', '13:40', 'froehlich', ?, 1, ?, ?)")
    .run(emma, heute, 'Hat heute zum ersten Mal allein die Schuhe angezogen und war sehr stolz.', leitung, leitung);
  db.prepare("INSERT INTO tagesnotizen (kind_id, datum, essen, stimmung, text, gemeldet, created_by, updated_by) VALUES (?, ?, 'mittel', 'ausgeglichen', ?, 1, ?, ?)")
    .run(emma, tag(-1), 'Viel im Sandkasten gebaut.', jana, jana);

  const ordner = ein('INSERT INTO doc_folders (name, fuer_eltern, created_by) VALUES (?, 1, ?)', 'Für Eltern', leitung);
  ein('INSERT INTO doc_folders (name, parent_id, created_by) VALUES (?, ?, ?)', 'Speisepläne', ordner, leitung);
  ein('INSERT INTO doc_folders (name, fuer_eltern, created_by) VALUES (?, 0, ?)', 'Team', leitung);

  saveToFile();
  console.log(`Beispieldaten angelegt. Alle Konten haben das Passwort: ${PASSWORT}`);
  console.log('  Team:   admin · leitung (Sabine Lindner) · jana (Betreuerin mit Aushang- und Kalenderrecht)');
  console.log('  Eltern: maria.sommer · peter.sommer (Startpasswort noch nicht geändert) · wilma.winter (auch Bezugsperson bei Familie Sommer) · tom.berger');
  console.log('  Bezugsperson: helga.sommer (Oma bei Familie Sommer, darf abholen)');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
