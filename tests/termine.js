// Kalender: Termine, Schließtage, Serien, Zusagen, „wer bringt was", Erinnerung am Vorabend.
//   node tests/termine.js
// Tage rechnen vom heutigen Tag aus; die Erinnerungen laufen mit GESTELLTER Uhr (kein Warten auf 18 Uhr).
(async () => {
  const t = await require('./hilfen/app')('termine');
  const b = require('../betreuung');
  const termine = require('../routes/termine');
  const { berlinHeute } = require('../zeit');
  const heute = berlinHeute();
  const tag = (n) => b.tagPlus(heute, n);
  // Ein Zeitpunkt „an diesem Tag um diese Uhrzeit" in deutscher Ortszeit — unabhängig von Sommer-/Winterzeit
  const um = (datum, uhr) => {
    for (const versatz of ['+01:00', '+02:00']) {
      const d = new Date(`${datum}T${uhr}:00${versatz}`);
      if (require('../zeit').berlinJetzt(d).slice(0, 16) === `${datum} ${uhr}`) return d;
    }
    throw new Error('Zeitpunkt nicht darstellbar');
  };

  const bea = await t.konto({ username: 'bea', role: 'betreuer' });
  const kalenderin = await t.konto({ username: 'kira', role: 'betreuer', can_termine: true });
  const sommer = await t.familie('Familie Sommer', [{ vorname: 'Emma', geburtsdatum: `${Number(heute.slice(0, 4)) - 2}${tag(5).slice(4)}` }], ['mama.sommer', 'papa.sommer']);
  const winter = await t.familie('Familie Winter', ['Finn'], ['mama.winter']);
  const ohneKonto = await t.familie('Familie Herbst', ['Hanna'], []);
  const mama = sommer.eltern[0], papa = sommer.eltern[1], fremd = winter.eltern[0];
  const ALLE = ['admin', 'bea', 'kira', 'leitung', 'mama.sommer', 'mama.winter', 'papa.sommer'];
  const ohne = (...namen) => ALLE.filter(n => !namen.includes(n));
  await t.gemeldet();

  t.abschnitt('Anlegen');
  let r = await t.req('POST', '/api/termine', bea.token, { titel: 'Waldtag', datum: tag(3) });
  t.ok('Betreuer ohne Recht → 403', r.status === 403);
  r = await t.req('POST', '/api/termine', mama.token, { titel: 'Elterntermin', datum: tag(3) });
  t.ok('Eltern → 403', r.status === 403);
  r = await t.req('POST', '/api/termine', kalenderin.token, { titel: 'Waldtag', datum: tag(3), von_zeit: '09:00', bis_zeit: '12:00', art: 'ausflug', ort: 'Stadtwald',
    mitbringen: 'Matschhose\n\n  Wechselsocken  \nTrinkflasche' });
  t.ok('Betreuer MIT Recht → 201', r.status === 201, r.body);
  const wald = r.body.termin;
  t.ok('Mitbringen als saubere Liste', JSON.stringify(wald.mitbringen) === '["Matschhose","Wechselsocken","Trinkflasche"]', wald.mitbringen);
  let g = await t.meldungAn('Meldung an alle außer der Anlegenden', ohne('kira'));
  t.ok('Meldung nennt Titel und Zeit', /Waldtag/.test(g.meldungen[0].title) && /09:00–12:00/.test(g.meldungen[0].body), g.meldungen[0]);
  for (const [name, body] of [['ohne Titel', { datum: tag(3) }], ['ohne Datum', { titel: 'x' }], ['Ende vor Beginn (Tag)', { titel: 'x', datum: tag(3), bis_datum: tag(2) }],
    ['Ende vor Beginn (Zeit)', { titel: 'x', datum: tag(3), von_zeit: '10:00', bis_zeit: '09:00' }], ['Ende ohne Beginn', { titel: 'x', datum: tag(3), bis_zeit: '09:00' }],
    ['unbekannte Art', { titel: 'x', datum: tag(3), art: 'party' }], ['Frist nach dem Termin', { titel: 'x', datum: tag(3), zusage: true, zusage_bis: tag(4) }]]) {
    r = await t.req('POST', '/api/termine', t.leitung, body);
    t.ok(`${name} → 400`, r.status === 400, r.status);
  }
  r = await t.req('POST', '/api/termine', t.leitung, { titel: 'War schon', datum: tag(-3) });
  t.ok('Nachtrag in der Vergangenheit → 201', r.status === 201);
  await t.meldungAn('… ohne Meldung', []);

  t.abschnitt('Nur fürs Team');
  r = await t.req('POST', '/api/termine', t.leitung, { titel: 'Teamsitzung', datum: tag(4), nur_team: true, zusage: true });
  const team = r.body.termin;
  t.ok('Zusage wird bei „nur Team" verworfen', team.nur_team === true && team.zusage === false);
  await t.meldungAn('Meldung nur ans Team', ['admin', 'bea', 'kira']);
  r = await t.req('GET', `/api/termine?von=${heute}&bis=${tag(30)}`, mama.token);
  t.ok('Eltern sehen ihn nicht in der Liste', !r.body.termine.some(x => x.id === team.id) && r.body.termine.some(x => x.id === wald.id));
  r = await t.req('GET', `/api/termine/${team.id}`, mama.token);
  t.ok('… und nicht einzeln (404)', r.status === 404);
  r = await t.req('GET', `/api/termine?von=${heute}&bis=${tag(30)}`, bea.token);
  t.ok('das Team sieht ihn', r.body.termine.some(x => x.id === team.id));

  t.abschnitt('Feiertage und Geburtstage im Kalender');
  r = await t.req('GET', '/api/termine?von=2026-12-20&bis=2026-12-31', mama.token);
  t.ok('Weihnachtstage stehen drin', r.body.feiertage.length === 2 && r.body.feiertage[0].datum === '2026-12-25', r.body.feiertage);
  r = await t.req('GET', `/api/termine?von=${heute}&bis=${tag(30)}`, mama.token);
  t.ok('Eltern sehen den Geburtstag ihres Kindes (wird 2)', r.body.geburtstage.length === 1 && r.body.geburtstage[0].name === 'Emma' && r.body.geburtstage[0].alter === 2, r.body.geburtstage);
  r = await t.req('GET', `/api/termine?von=${heute}&bis=${tag(30)}`, fremd.token);
  t.ok('andere Familien sehen ihn NICHT', r.body.geburtstage.length === 0);
  r = await t.req('GET', `/api/termine?von=${heute}&bis=${tag(30)}`, bea.token);
  t.ok('das Team sieht ihn', r.body.geburtstage.some(x => x.name === 'Emma'));

  t.abschnitt('Schließtag: die Meldung kommt IMMER an');
  await t.req('PUT', '/api/push/prefs', mama.token, { termine: false });
  r = await t.req('POST', '/api/termine', t.leitung, { titel: 'Fortbildung', art: 'geschlossen', datum: tag(1), bis_datum: tag(2), nur_team: true, zusage: true });
  const zu = r.body.termin;
  t.ok('„nur Team" und Zusage ergeben bei einem Schließtag keinen Sinn — verworfen', zu.nur_team === false && zu.zusage === false);
  g = await t.meldungAn('an alle — auch an die Mutter, die „Termine" abgeschaltet hat', ohne('leitung'));
  t.ok('… dringend, weil morgen', g.meldungen.every(m => m.dringend === true) && /geschlossen/i.test(g.meldungen[0].title), g.meldungen[0]);
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Sommerfest', datum: tag(40), art: 'fest' });
  await t.meldungAn('ein gewöhnlicher Termin erreicht sie dagegen nicht', ohne('leitung', 'mama.sommer'));
  await t.req('PUT', '/api/push/prefs', mama.token, { termine: true });

  t.abschnitt('Ändern');
  r = await t.req('PUT', `/api/termine/${wald.id}`, kalenderin.token, { beschreibung: 'Wir sammeln Kastanien.' });
  t.ok('Beschreibung ergänzt → 200', r.status === 200);
  await t.meldungAn('… keine Meldung (nichts, was jemand planen muss)', []);
  r = await t.req('PUT', `/api/termine/${wald.id}`, kalenderin.token, { beschreibung: 'Wir sammeln Kastanien.' });
  t.ok('unverändert → unchanged', r.body.unchanged === true);
  r = await t.req('PUT', `/api/termine/${wald.id}`, kalenderin.token, { mitbringen: ['Matschhose', 'Gummistiefel'] });
  t.ok('Mitbringen geändert', r.body.termin.mitbringen[1] === 'Gummistiefel');
  await t.meldungAn('… wird gemeldet', ohne('kira'));
  const audit = t.db().prepare("SELECT details FROM audit_logs WHERE action = 'termin_geaendert' ORDER BY id DESC LIMIT 1").get();
  t.ok('Protokoll nennt das Feld', /mitbringen/.test(audit.details), audit.details);

  t.abschnitt('Zusage');
  r = await t.req('POST', '/api/termine', t.leitung, { titel: 'Laternenfest', datum: tag(10), von_zeit: '17:00', art: 'fest', zusage: true, zusage_bis: tag(6) });
  const fest = r.body.termin;
  await t.gemeldet();
  r = await t.req('GET', `/api/termine/${fest.id}`, t.leitung);
  t.ok('offen sind die zwei Familien MIT Konto (die ohne Konto kann nicht antworten)', r.body.termin.zusagen.offen.length === 2 && !r.body.termin.zusagen.offen.some(o => o.familie === 'Familie Herbst'), r.body.termin.zusagen);
  r = await t.req('POST', `/api/termine/${fest.id}/zusage`, mama.token, { antwort: 'ja', personen: 4, kommentar: 'Oma kommt mit' });
  t.ok('Familie Sommer sagt zu', r.status === 200 && r.body.termin.zusagen.meine.antwort === 'ja');
  r = await t.req('POST', `/api/termine/${fest.id}/zusage`, papa.token, { antwort: 'ja', personen: 3 });
  t.ok('der zweite Elternteil ändert DIESELBE Zusage (eine je Familie)', r.body.termin.zusagen.ja === 1 && r.body.termin.zusagen.personen === 3, r.body.termin.zusagen);
  r = await t.req('POST', `/api/termine/${fest.id}/zusage`, fremd.token, { antwort: 'nein' });
  t.ok('Familie Winter sagt ab', r.body.termin.zusagen.nein === 1);
  t.ok('Eltern sehen von den anderen nur Zahlen — keine Liste, keine Namen', r.body.termin.zusagen.liste === undefined && !/Sommer/.test(JSON.stringify(r.body.termin.zusagen)), r.body.termin.zusagen);
  r = await t.req('GET', `/api/termine/${fest.id}`, bea.token);
  t.ok('das Team sieht, wer kommt', r.body.termin.zusagen.liste.length === 2 && r.body.termin.zusagen.offen.length === 0);
  r = await t.req('POST', `/api/termine/${fest.id}/zusage`, mama.token, { antwort: 'vielleicht' });
  t.ok('weder ja noch nein → 400', r.status === 400);
  r = await t.req('POST', `/api/termine/${wald.id}/zusage`, mama.token, { antwort: 'ja' });
  t.ok('Termin ohne Zusage → 400', r.status === 400);
  r = await t.req('POST', `/api/termine/${fest.id}/zusage`, kalenderin.token, { antwort: 'ja', familie_id: ohneKonto.id, personen: 2 });
  t.ok('das Team trägt eine mündliche Zusage ein', r.status === 200 && r.body.termin.zusagen.ja === 2);
  r = await t.req('POST', `/api/termine/${fest.id}/zusage`, bea.token, { antwort: 'ja', familie_id: ohneKonto.id });
  t.ok('… aber nur mit dem Recht „Kalender" → 403', r.status === 403);
  t.db().prepare('UPDATE termine SET zusage_bis = ? WHERE id = ?').run(tag(-1), fest.id);
  r = await t.req('POST', `/api/termine/${fest.id}/zusage`, fremd.token, { antwort: 'ja' });
  t.ok('nach Ablauf der Frist → 400 mit Hinweis', r.status === 400 && /Frist/.test(r.body.error), r.body);
  t.db().prepare('UPDATE termine SET zusage_bis = ? WHERE id = ?').run(tag(6), fest.id);
  r = await t.req('PUT', `/api/termine/${fest.id}`, t.leitung, { datum: tag(11), zusage_bis: tag(6) });
  t.ok('Termin verschoben → Zusagen gelten nicht mehr', r.status === 200 && r.body.termin.zusagen.ja === 0 && r.body.termin.zusagen.nein === 0, r.body.termin.zusagen);
  g = await t.meldungAn('Verschieben wird gemeldet', ohne('leitung'));
  t.ok('… mit der Bitte, neu zuzusagen', /verschoben/.test(g.meldungen[0].title) && /neu zu- oder absagen/.test(g.meldungen[0].body), g.meldungen[0]);

  t.abschnitt('Wer bringt was');
  r = await t.req('POST', `/api/termine/${fest.id}/beitraege`, kalenderin.token, { text: 'Kinderpunsch' });
  t.ok('das Team gibt einen Posten vor', r.status === 201 && r.body.termin.beitraege[0].vergeben === false);
  const punsch = r.body.termin.beitraege[0].id;
  r = await t.req('POST', `/api/termine/${fest.id}/beitraege`, mama.token, { text: 'Kürbissuppe' });
  t.ok('eine Familie trägt selbst etwas ein', r.status === 201 && r.body.termin.beitraege.find(x => x.text === 'Kürbissuppe').meiner === true);
  const suppe = r.body.termin.beitraege.find(x => x.text === 'Kürbissuppe').id;
  r = await t.req('POST', `/api/termine/beitraege/${punsch}/uebernehmen`, fremd.token);
  t.ok('Familie Winter übernimmt den Punsch', r.status === 200 && r.body.termin.beitraege.find(x => x.id === punsch).meiner === true);
  r = await t.req('POST', `/api/termine/beitraege/${punsch}/uebernehmen`, mama.token);
  t.ok('ein zweites Mal übernehmen → 409', r.status === 409);
  r = await t.req('GET', `/api/termine/${fest.id}`, mama.token);
  const sicht = r.body.termin.beitraege;
  t.ok('Eltern sehen: vergeben — aber nicht, an wen', sicht.find(x => x.id === punsch).vergeben === true && sicht.find(x => x.id === punsch).familie === null && sicht.find(x => x.id === suppe).familie === 'Familie Sommer', sicht);
  r = await t.req('GET', `/api/termine/${fest.id}`, bea.token);
  t.ok('das Team sieht die Familie', r.body.termin.beitraege.find(x => x.id === punsch).familie === 'Familie Winter');
  r = await t.req('DELETE', `/api/termine/beitraege/${punsch}`, mama.token);
  t.ok('fremden Posten zurückgeben → 403', r.status === 403);
  r = await t.req('DELETE', `/api/termine/beitraege/${punsch}`, fremd.token);
  t.ok('eigenen Posten zurückgeben: Er wird wieder FREI (vom Team vorgegeben)', r.status === 200 && r.body.termin.beitraege.find(x => x.id === punsch).vergeben === false);
  r = await t.req('DELETE', `/api/termine/beitraege/${suppe}`, mama.token);
  t.ok('selbst Eingetragenes verschwindet ganz', r.status === 200 && !r.body.termin.beitraege.some(x => x.id === suppe));
  r = await t.req('POST', `/api/termine/${team.id}/beitraege`, kalenderin.token, { text: 'Kekse' });
  t.ok('bei „nur Team" gibt es keine Mitbringliste → 400', r.status === 400);
  await t.gemeldet();

  t.abschnitt('Serie');
  r = await t.req('POST', '/api/termine', t.leitung, { titel: 'Turnen', datum: tag(7), von_zeit: '10:00', mitbringen: 'Turnschuhe', serie: { freq: 'weekly', end_type: 'count', end_count: 6 } });
  t.ok('wöchentlich, 6 Termine → 6 Vorkommen', r.status === 201 && r.body.anzahl === 6, r.body);
  const turnen = r.body.termin;
  g = await t.meldungAn('EINE Meldung für die ganze Serie', ohne('leitung'));
  t.ok('… nicht sechs', g.meldungen.filter(m => m.an === 'bea').length === 1 && /Serientermin/.test(g.meldungen[0].title), g.meldungen.length);
  r = await t.req('GET', `/api/termine?von=${tag(7)}&bis=${tag(60)}`, mama.token);
  const reihe = r.body.termine.filter(x => x.serie_id === turnen.serie_id);
  t.ok('im Wochenabstand', reihe.length === 6 && reihe.every((x, i) => x.datum === tag(7 + 7 * i)), reihe.map(x => x.datum));
  t.ok('jedes Vorkommen trägt Mitbringen und die Serienangabe', reihe.every(x => x.mitbringen[0] === 'Turnschuhe' && /wöchentlich/.test(x.serie)));
  r = await t.req('PUT', `/api/termine/${reihe[1].id}`, t.leitung, { mitbringen: 'Turnschuhe\nTrinkflasche' });
  t.ok('ein Vorkommen einzeln ändern', r.status === 200 && r.body.betroffen === 1);
  r = await t.req('PUT', `/api/termine/${reihe[2].id}`, t.leitung, { von_zeit: '10:30', umfang: 'folgende' });
  t.ok('„diesen und alle folgenden": 4 betroffen', r.status === 200 && r.body.betroffen === 4, r.body.betroffen);
  r = await t.req('GET', `/api/termine?von=${tag(7)}&bis=${tag(60)}`, mama.token);
  let zeiten = r.body.termine.filter(x => x.serie_id === turnen.serie_id).map(x => x.von_zeit);
  t.ok('die ersten zwei bleiben 10:00, die folgenden 10:30', JSON.stringify(zeiten) === '["10:00","10:00","10:30","10:30","10:30","10:30"]', zeiten);
  // Anderer Wochentag für den Rest: alte Serie endet, neue beginnt
  r = await t.req('PUT', `/api/termine/${reihe[3].id}`, t.leitung, { datum: tag(7 + 21 + 1), umfang: 'folgende' });
  t.ok('ab dem 4. einen Tag später: 3 betroffen', r.status === 200 && r.body.betroffen === 3, r.body.betroffen);
  r = await t.req('GET', `/api/termine?von=${tag(7)}&bis=${tag(60)}`, mama.token);
  const nach = r.body.termine.filter(x => x.titel === 'Turnen').map(x => x.datum);
  t.ok('Tage danach: 3 alte + 3 neue im neuen Rhythmus', JSON.stringify(nach) === JSON.stringify([tag(7), tag(14), tag(21), tag(29), tag(36), tag(43)]), nach);
  r = await t.req('DELETE', `/api/termine/${reihe[0].id}?umfang=folgende`, t.leitung);
  t.ok('ab dem ersten „alle folgenden" absagen: 3 (die alte Serie)', r.body.betroffen === 3, r.body);
  r = await t.req('GET', '/api/papierkorb', t.leitung);
  t.ok('Abgesagtes liegt im Papierkorb', r.body.termine.filter(x => x.titel === 'Turnen').length >= 3);
  await t.gemeldet();

  t.abschnitt('Serie ohne Ende: der Tageslauf zieht nach');
  r = await t.req('POST', '/api/termine', t.leitung, { titel: 'Obsttag', datum: tag(1), serie: { freq: 'weekly', interval_weeks: 2 } });
  const obst = r.body.termin;
  const anfangs = r.body.anzahl;
  t.ok(`zunächst bis zum Horizont (${termine.VORAUS_TAGE} Tage) ausgerollt`, anfangs >= 28 && anfangs <= 30, anfangs);
  t.ok('am selben Tag kommt nichts dazu', termine.serienNachziehen(t.db(), heute) === 0);
  t.ok('einen Monat später: zwei oder drei neue Vorkommen', [2, 3].includes(termine.serienNachziehen(t.db(), tag(30))));
  const zahl = t.db().prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT datum) AS tage FROM termine WHERE serie_id = ?').get(obst.serie_id);
  t.ok('kein Tag doppelt', zahl.n === zahl.tage, zahl);
  await t.gemeldet();

  t.abschnitt('Erinnerung am Vorabend (gestellte Uhr)');
  const protokoll = [];
  const senden = (ids, kategorie, payload) => protokoll.push({ ids: ids.length, kategorie, ...payload });
  // Aufräumen: nur EIN Termin morgen, damit die Erwartung eindeutig ist
  t.db().prepare("UPDATE termine SET deleted_at = '2000-01-01' WHERE datum = ? AND id != ?").run(tag(1), zu.id);
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Zahnputz-Besuch', datum: tag(1), von_zeit: '09:30', mitbringen: 'Zahnbürste\nBecher' });
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Ohne Erinnerung', datum: tag(1), erinnern: false });
  await t.gemeldet();
  let lauf = termine.erinnerungenPruefen(t.db(), um(heute, '17:59'), senden);
  t.ok('um 17:59 passiert nichts', lauf.length === 0, lauf);
  lauf = termine.erinnerungenPruefen(t.db(), um(heute, '18:00'), senden);
  t.ok('um 18:00: zwei Erinnerungen (Termin + Schließtag), nicht die abgewählte', lauf.length === 2 && !lauf.some(l => /Ohne Erinnerung/.test(l.titel)), lauf);
  const zahn = protokoll.find(p => /Zahnputz/.test(p.title));
  t.ok('„Morgen: … · 09:30" mit dem, was mitzubringen ist', zahn && /Morgen: Zahnputz-Besuch · 09:30/.test(zahn.title) && zahn.body === 'Bitte mitbringen: Zahnbürste, Becher', zahn);
  t.ok('der Schließtag geht ohne Kategorie raus (kommt immer an)', protokoll.find(p => /geschlossen/i.test(p.title)).kategorie === null);
  lauf = termine.erinnerungenPruefen(t.db(), um(heute, '18:01'), senden);
  t.ok('eine Minute später nichts mehr (kein Doppelversand)', lauf.length === 0);
  await t.req('PUT', '/api/settings', t.leitung, { erinnerung_uhrzeit: '20:00' });
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Spät angelegt', datum: tag(1) });
  lauf = termine.erinnerungenPruefen(t.db(), um(heute, '19:00'), senden);
  t.ok('mit eingestellter Uhrzeit 20:00 um 19:00 noch nichts', lauf.length === 0);
  lauf = termine.erinnerungenPruefen(t.db(), um(heute, '21:30'), senden);
  t.ok('verspätet (Server lief nicht): wird am selben Abend nachgeholt', lauf.length === 1 && /Spät angelegt/.test(lauf[0].titel), lauf);

  t.abschnitt('Erinnerung an die Zusage-Frist');
  r = await t.req('POST', '/api/termine', t.leitung, { titel: 'Elternabend', datum: tag(8), art: 'elternabend', zusage: true, zusage_bis: tag(1) });
  await t.req('POST', `/api/termine/${r.body.termin.id}/zusage`, mama.token, { antwort: 'ja' });
  protokoll.length = 0;
  lauf = termine.erinnerungenPruefen(t.db(), um(heute, '21:31'), senden);
  t.ok('nur an die Familie, die noch nicht geantwortet hat (1 Konto)', lauf.length === 1 && lauf[0].art === 'zusage' && lauf[0].an === 1, lauf);

  await t.ende();
})();
