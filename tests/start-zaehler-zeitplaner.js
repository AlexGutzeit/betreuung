// Startseite (was Eltern und Team beim Öffnen sehen), Zähler am Menü, Tageslauf des Zeitplaners.
//   node tests/start-zaehler-zeitplaner.js
(async () => {
  const t = await require('./hilfen/app')('start-zaehler-zeitplaner');
  const b = require('../betreuung');
  const start = require('../routes/start');
  const zeitplaner = require('../scheduler');
  const { berlinHeute } = require('../zeit');
  const heute = berlinHeute();
  const tag = (n) => b.tagPlus(heute, n);

  const bea = await t.konto({ username: 'bea', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', ['Emma', 'Paul'], ['mama.sommer']);
  const winter = await t.familie('Familie Winter', ['Finn'], ['mama.winter']);
  const [emma, paul] = sommer.kinder, finn = winter.kinder[0], mama = sommer.eltern[0], wilma = winter.eltern[0];
  await t.gemeldet();

  t.abschnitt('„Morgen" ist der nächste Betreuungstag');
  // Fester Kalender: Fr 18.12.2026 → Mo 21.12.; Do 24.12. → (25./26. Feiertag, 27. So) Mo 28.12.
  ok3('Freitag → Montag', '2026-12-19', '2026-12-21');
  ok3('Heiligabend → Montag nach Weihnachten', '2026-12-25', '2026-12-28');
  ok3('ein gewöhnlicher Dienstag bleibt', '2026-12-15', '2026-12-15');
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Betriebsferien', art: 'geschlossen', datum: '2027-01-04', bis_datum: '2027-01-08' });
  ok3('Schließwoche wird übersprungen', '2027-01-04', '2027-01-11');
  function ok3(text, ab, erwartet) { const d = start.naechsterBetreuungstag(t.db(), ab); t.ok(`${text} (${ab} → ${erwartet})`, d === erwartet, d); }
  await t.gemeldet();

  t.abschnitt('Startseite der Eltern');
  await t.req('POST', '/api/vorrat', t.leitung, { kind_id: emma.id, text: 'Windeln' });
  await t.req('POST', '/api/vorrat', t.leitung, { kind_id: finn.id, text: 'Schnuller' });
  await t.req('POST', '/api/bulletin', t.leitung, { title: 'Bitte bestätigen', bestaetigen: true });
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Waldtag', datum: tag(2), mitbringen: 'Matschhose' });
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Teamsitzung', datum: tag(2), nur_team: true });
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Sommerpause', art: 'geschlossen', datum: tag(60), bis_datum: tag(70) });
  await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { jetzt: 'gebracht' });
  await t.req('PUT', `/api/tagesnotizen/${emma.id}/${heute}`, t.leitung, { essen: 'gut', text: 'Schöner Tag.' });
  let r = await t.req('GET', '/api/start', mama.token);
  const s = r.body, kind = (name) => s.kinder.find(k => k.vorname === name);
  t.ok('→ 200, Rolle eltern, beide eigenen Kinder — kein fremdes', r.status === 200 && s.rolle === 'eltern' && s.kinder.length === 2 && !kind('Finn'), s.kinder && s.kinder.map(k => k.vorname));
  t.ok('Emma: heute gebracht, Tagesnotiz da, Windeln offen', /^\d\d:\d\d$/.test(kind('Emma').heute.gebracht) && kind('Emma').tagesnotiz.text === 'Schöner Tag.' && kind('Emma').vorrat[0].text === 'Windeln', kind('Emma'));
  t.ok('Paul: nichts offen', kind('Paul').vorrat.length === 0 && kind('Paul').tagesnotiz === null);
  t.ok('Termine: Waldtag mit Mitbringen — die Teamsitzung nicht', s.termine.some(x => x.titel === 'Waldtag' && x.mitbringen[0] === 'Matschhose') && !s.termine.some(x => x.titel === 'Teamsitzung'));
  t.ok('Schließtage der nächsten drei Monate stehen drin', s.schliesstage.some(x => x.titel === 'Sommerpause'));
  t.ok('der unbestätigte Aushang wird genannt', s.bestaetigen.length === 1 && s.bestaetigen[0].title === 'Bitte bestätigen');
  t.ok('nichts vom Team (keine Tagesübersicht, kein „ungesehen")', s.tag === undefined && s.ungesehen === undefined && s.vorrat_gebracht === undefined);
  t.ok('kein Wort über das fremde Kind', !/Finn|Schnuller/.test(JSON.stringify(s)));
  await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: paul.id, art: 'krank', von: heute, bis: s.morgen });
  await t.req('POST', '/api/abholungen', mama.token, { kind_id: emma.id, datum: s.morgen, wer: 'Oma' });
  r = await t.req('GET', '/api/start', mama.token);
  t.ok('Paul: heute und morgen krank', r.body.kinder.find(k => k.vorname === 'Paul').heute.abwesend.art === 'krank' && r.body.kinder.find(k => k.vorname === 'Paul').morgen.abwesend.art === 'krank');
  t.ok('Emma: morgen holt Oma ab', r.body.kinder.find(k => k.vorname === 'Emma').morgen.abholung.wer === 'Oma');

  t.abschnitt('Startseite des Teams');
  r = await t.req('GET', '/api/start', bea.token);
  const tm = r.body;
  t.ok('Rolle team, mit Tageszahlen', tm.rolle === 'team' && typeof tm.tag.zahlen.erwartet === 'number' && tm.kinder === undefined, tm.tag);
  t.ok('Emma zählt als „da"', tm.tag.zahlen.da === 1);
  t.ok('Paul steht unter den Abwesenden', tm.tag.abwesend.some(k => k.vorname === 'Paul' && k.art === 'krank'));
  t.ok('ungesehene Krankmeldung wird genannt', tm.ungesehen.some(a => a.vorname === 'Paul'));
  t.ok('das Team sieht auch den internen Termin', tm.termine.some(x => x.titel === 'Teamsitzung'));

  t.abschnitt('Zähler im Zusammenspiel');
  r = await t.req('GET', '/api/badges', mama.token);
  t.ok('Mutter: 1 Aushang, 1 Vorrat, 1 Tagesnotiz — und keine Team-Zähler', r.body.bulletin === 1 && r.body.vorrat === 1 && r.body.tagesnotiz === 1 && r.body.abwesenheit === 0 && r.body.notes === 0, r.body);
  r = await t.req('GET', '/api/badges', wilma.token);
  t.ok('andere Familie: 1 Aushang, 1 Vorrat (ihr eigener), keine Tagesnotiz', r.body.bulletin === 1 && r.body.vorrat === 1 && r.body.tagesnotiz === 0, r.body);
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('Betreuerin: 1 Krankmeldung, 1 Aushang, kein Vorrat (nichts gebracht)', r.body.abwesenheit === 1 && r.body.bulletin === 1 && r.body.vorrat === 0, r.body);
  // Abholmeldungen zählen am Menüpunkt „Heute" — und erst an ihrem Tag: Die Seite dahinter zeigt den heutigen
  // Tag, eine Meldung für morgen ließe sich dort nicht abhaken, und der Zähler stünde bis dahin fest.
  t.ok('die Abholmeldung für MORGEN zählt noch nirgends', r.body.heute === 0, r.body);
  const abHeute = (await t.req('POST', '/api/abholungen', mama.token, { kind_id: paul.id, datum: heute, wer: 'Opa' })).body;
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('eine für HEUTE zählt bei „Heute", nicht bei „Krank / Urlaub"', r.body.heute === 1 && r.body.abwesenheit === 1, r.body);
  t.ok('Eltern haben diesen Zähler nicht', (await t.req('GET', '/api/badges', mama.token)).body.heute === 0);
  await t.req('POST', `/api/abholungen/${(abHeute.abholung || abHeute).id}/gesehen`, bea.token);
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('nach „gesehen" ist er weg', r.body.heute === 0, r.body);
  r = await t.req('POST', '/api/badges/vorrat', mama.token);
  t.ok('„solange offen"-Zähler lassen sich nicht wegklicken (unbekanntes Thema → 400)', r.status === 400);
  await t.req('DELETE', `/api/familien/${winter.id}`, t.leitung);
  await t.req('POST', '/api/abwesenheiten', t.leitung, { kind_id: emma.id, art: 'urlaub', von: tag(10), bis: tag(12) });
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('was das Team selbst einträgt, zählt nicht als ungesehen', r.body.abwesenheit === 1, r.body);

  t.abschnitt('Tageslauf');
  await t.req('POST', '/api/bulletin', t.leitung, { title: 'Abgelaufen', auto_delete_date: '2020-01-01' });
  const alterTermin = (await t.req('POST', '/api/termine', t.leitung, { titel: 'Uralt', datum: tag(-500) })).body.termin.id;
  await t.req('DELETE', `/api/termine/${alterTermin}`, t.leitung);
  const frischGeloescht = (await t.req('POST', '/api/termine', t.leitung, { titel: 'Frisch gelöscht', datum: tag(5) })).body.termin.id;
  await t.req('DELETE', `/api/termine/${frischGeloescht}`, t.leitung);
  t.db().prepare("UPDATE termine SET deleted_at = datetime('now', '-400 days') WHERE id = ?").run(alterTermin);
  t.db().prepare('INSERT INTO termin_zusagen (termin_id, familie_id, antwort) VALUES (?, ?, ?)').run(alterTermin, sommer.id, 'ja');
  let lauf = zeitplaner.tagesLauf(t.db(), new Date());
  t.ok('abgelaufener Aushang wird entfernt, auch wenn niemand das Brett öffnet', lauf.aushaenge === 1 && !t.db().prepare("SELECT 1 FROM bulletin_entries WHERE title = 'Abgelaufen'").get(), lauf);
  t.ok('Papierkorb: nach einem Jahr endgültig weg — samt Zusagen; Frisches bleibt', lauf.papierkorb === 1 && !t.db().prepare('SELECT 1 FROM termine WHERE id = ?').get(alterTermin)
    && !t.db().prepare('SELECT 1 FROM termin_zusagen WHERE termin_id = ?').get(alterTermin) && !!t.db().prepare('SELECT 1 FROM termine WHERE id = ?').get(frischGeloescht), lauf);
  lauf = zeitplaner.tagesLauf(t.db(), new Date());
  t.ok('am selben Tag läuft nichts zweimal', Object.keys(lauf).length === 0, lauf);
  lauf = zeitplaner.tagesLauf(t.db(), new Date(Date.now() + 36 * 3600 * 1000));
  t.ok('am nächsten Tag wieder alle vier Aufgaben', ['serien', 'aushaenge', 'papierkorb', 'reste'].every(k => k in lauf), lauf);
  t.ok('Minutenlauf läuft ohne Fehler durch', typeof zeitplaner.minutenLauf(t.db(), new Date()).termine === 'number');

  await t.ende();
})();
