// Krank- und Urlaubsmeldungen: wer meldet, wer erfährt es, was Eltern an Vergangenem dürfen.
//   node tests/abwesenheit.js
// Alle Tage rechnen vom heutigen Tag aus — die Regeln hängen an „heute", nicht an einem Kalenderdatum.
(async () => {
  const t = await require('./hilfen/app')('abwesenheit');
  const b = require('../betreuung');
  const { berlinHeute } = require('../zeit');
  const heute = berlinHeute();
  const tag = (n) => b.tagPlus(heute, n);

  const bea = await t.konto({ username: 'bea', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', ['Emma', 'Paul'], ['mama.sommer', 'papa.sommer']);
  const winter = await t.familie('Familie Winter', ['Finn'], ['mama.winter']);
  const [emma, paul] = sommer.kinder, finn = winter.kinder[0];
  const [mama, papa] = sommer.eltern, fremd = winter.eltern[0];
  await t.gemeldet();

  t.abschnitt('Eltern melden');
  let r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: emma.id, art: 'krank', von: heute, bis: tag(2), kommentar: 'Fieber' });
  t.ok('krank ab heute → 201', r.status === 201 && r.body.abwesenheit.gesehen === false, r.body);
  const krank = r.body.abwesenheit.id;
  let g = await t.meldungAn('Meldung an die Betreuung, nicht an den anderen Elternteil', ['bea', 'leitung']);
  t.ok('… dringend (betrifft heute)', g.meldungen.every(m => m.dringend === true) && /Emma krank/.test(g.meldungen[0].title), g.meldungen[0]);
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: paul.id, art: 'urlaub', von: tag(20), bis: tag(27) });
  t.ok('Urlaub in drei Wochen → 201', r.status === 201);
  const urlaub = r.body.abwesenheit.id;
  g = await t.gemeldet();
  t.ok('… nicht dringend', g.meldungen.length === 2 && g.meldungen.every(m => m.dringend === false));
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: emma.id, art: 'urlaub', von: tag(1), bis: tag(5) });
  t.ok('überschneidet sich mit „krank" → 409 mit Erklärung', r.status === 409 && /schon etwas eingetragen/.test(r.body.error), r.body);
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: finn.id, art: 'krank', von: heute });
  t.ok('fremdes Kind → 404', r.status === 404);
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: emma.id, art: 'krank', von: tag(-5), bis: tag(-3) });
  t.ok('ganz in der Vergangenheit → 400', r.status === 400);
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: emma.id, art: 'faul', von: tag(10) });
  t.ok('unbekannte Art → 400', r.status === 400);
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: emma.id, art: 'krank', von: tag(10), bis: tag(9) });
  t.ok('Ende vor Beginn → 400', r.status === 400);
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: emma.id, art: 'krank', von: '2026-02-31' });
  t.ok('unmögliches Datum → 400', r.status === 400);
  await t.gemeldet();

  t.abschnitt('Wer sieht was');
  r = await t.req('GET', '/api/abwesenheiten', papa.token);
  t.ok('beide Eltern sehen die Meldungen ihrer Kinder', r.body.abwesenheiten.length === 2);
  r = await t.req('GET', '/api/abwesenheiten', fremd.token);
  t.ok('andere Familie sieht nichts', r.body.abwesenheiten.length === 0);
  r = await t.req('GET', '/api/abwesenheiten', bea.token);
  t.ok('das Team sieht alle', r.body.abwesenheiten.length === 2);
  r = await t.req('GET', `/api/tag?datum=${heute}`, bea.token);
  t.ok('Tagesübersicht: Emma abwesend (krank, mit Hinweis)', r.body.kinder.find(k => k.vorname === 'Emma').abwesend.kommentar === 'Fieber');

  t.abschnitt('Zur Kenntnis nehmen');
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('Zähler der Betreuung: 2 ungesehene', r.body.abwesenheit === 2, r.body);
  r = await t.req('POST', `/api/abwesenheiten/${krank}/gesehen`, mama.token);
  t.ok('Eltern können nicht „gesehen" setzen → 403', r.status === 403);
  await t.req('POST', `/api/abwesenheiten/${krank}/gesehen`, bea.token);
  r = await t.req('GET', '/api/badges', t.leitung);
  t.ok('gesehen durch EINE Person genügt für alle (Zähler 1)', r.body.abwesenheit === 1, r.body);
  r = await t.req('POST', '/api/abwesenheiten/gesehen', t.leitung);
  t.ok('alle auf einmal', r.body.anzahl === 1 && (await t.req('GET', '/api/badges', bea.token)).body.abwesenheit === 0);

  t.abschnitt('Ändern');
  r = await t.req('PUT', `/api/abwesenheiten/${krank}`, papa.token, { bis: tag(4) });
  t.ok('der andere Elternteil verlängert → 200', r.status === 200 && r.body.abwesenheit.bis === tag(4));
  await t.meldungAn('Betreuung erfährt die Änderung', ['bea', 'leitung']);
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('… und muss sie wieder zur Kenntnis nehmen', r.body.abwesenheit === 1);
  r = await t.req('PUT', `/api/abwesenheiten/${krank}`, papa.token, { bis: tag(4) });
  t.ok('unverändert → unchanged, keine Meldung', r.body.unchanged === true);
  await t.meldungAn('…', []);
  r = await t.req('PUT', `/api/abwesenheiten/${krank}`, mama.token, { bis: tag(-1) });
  t.ok('Ende vor dem Beginn (krank seit heute, „bis gestern") → 400', r.status === 400);
  // Damit „bis gestern" überhaupt möglich ist, muss der Eintrag früher begonnen haben — das trägt die Betreuung nach
  await t.req('PUT', `/api/abwesenheiten/${krank}`, bea.token, { von: tag(-2) });
  await t.gemeldet();
  r = await t.req('PUT', `/api/abwesenheiten/${krank}`, mama.token, { bis: tag(-1) });
  t.ok('„seit heute wieder gesund": Ende auf gestern ist erlaubt', r.status === 200, r.body);
  r = await t.req('PUT', `/api/abwesenheiten/${krank}`, mama.token, { bis: tag(3) });
  t.ok('danach liegt der Eintrag ganz in der Vergangenheit — Eltern fassen ihn nicht mehr an → 403', r.status === 403, r.body);
  r = await t.req('PUT', `/api/abwesenheiten/${krank}`, bea.token, { von: tag(-3), bis: tag(-1), kommentar: 'laut Anruf schon seit Montag' });
  t.ok('die Betreuung trägt Vergangenes nach', r.status === 200);
  r = await t.req('PUT', `/api/abwesenheiten/${urlaub}`, fremd.token, { bis: tag(30) });
  t.ok('fremde Familie ändert nicht → 404', r.status === 404);
  r = await t.req('PUT', `/api/abwesenheiten/${urlaub}`, mama.token, { von: tag(-2) });
  t.ok('Eltern verlegen den Beginn nicht in die Vergangenheit → 400', r.status === 400);
  await t.gemeldet();

  t.abschnitt('Das Team trägt ein');
  r = await t.req('POST', '/api/abwesenheiten', bea.token, { kind_id: finn.id, art: 'krank', von: heute, kommentar: 'Anruf der Mutter um 7:10' });
  t.ok('Betreuer trägt Finn krank ein → 201, gilt als gesehen', r.status === 201 && r.body.abwesenheit.gesehen === true && r.body.abwesenheit.vom_team === true, r.body);
  g = await t.meldungAn('die Eltern des Kindes erfahren es — niemand sonst', ['mama.winter']);
  r = await t.req('POST', '/api/abwesenheiten', bea.token, { kind_id: finn.id, art: 'sonstiges', von: tag(-10), bis: tag(-9) });
  t.ok('das Team darf Vergangenes nachtragen', r.status === 201);
  await t.gemeldet();

  t.abschnitt('Zurücknehmen (Papierkorb)');
  r = await t.req('DELETE', `/api/abwesenheiten/${urlaub}`, fremd.token);
  t.ok('fremde Familie → 404', r.status === 404);
  r = await t.req('DELETE', `/api/abwesenheiten/${urlaub}`, mama.token);
  t.ok('Eltern nehmen den Urlaub zurück', r.status === 200);
  await t.meldungAn('Betreuung erfährt es', ['bea', 'leitung']);
  r = await t.req('GET', '/api/abwesenheiten', mama.token);
  t.ok('aus der Liste verschwunden', !r.body.abwesenheiten.some(a => a.id === urlaub));
  r = await t.req('POST', '/api/abwesenheiten', mama.token, { kind_id: paul.id, art: 'krank', von: tag(22), bis: tag(23) });
  t.ok('der Zeitraum ist wieder frei', r.status === 201);
  r = await t.req('POST', `/api/papierkorb/abwesenheit/${urlaub}/wiederherstellen`, t.leitung);
  t.ok('Wiederherstellen scheitert, wenn inzwischen etwas anderes eingetragen ist → 409', r.status === 409, r.body);
  r = await t.req('DELETE', `/api/abwesenheiten/${krank}`, mama.token);
  t.ok('Vergangenes löschen Eltern nicht → 403', r.status === 403);
  const audits = t.db().prepare("SELECT action FROM audit_logs WHERE action LIKE 'abwesenheit_%'").all().map(a => a.action);
  t.ok('Melden, Ändern, Löschen stehen im Protokoll', ['abwesenheit_gemeldet', 'abwesenheit_geaendert', 'abwesenheit_geloescht'].every(a => audits.includes(a)), audits);

  await t.ende();
})();
