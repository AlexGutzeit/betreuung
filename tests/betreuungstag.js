// Der Betreuungstag: Tagesübersicht, Bring- und Abholzeiten, Abholmeldungen, Tagesnotizen, Vorrat.
//   node tests/betreuungstag.js
//
// Feste Tage liegen bewusst in der VERGANGENHEIT (Woche ab Montag, 02.11.2026) — die bleibt vergangen,
// egal wann der Test läuft. Alles, was „heute" braucht, rechnet vom heutigen Tag aus.
(async () => {
  const t = await require('./hilfen/app')('betreuungstag');
  const b = require('../betreuung');
  const { berlinHeute } = require('../zeit');
  const heute = berlinHeute(), morgen = b.tagPlus(heute, 1), gestern = b.tagPlus(heute, -1);
  const MO = '2026-11-02', DI = '2026-11-03', SA = '2026-11-07';

  const bea = await t.konto({ username: 'bea', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', [
    { vorname: 'Emma', geburtsdatum: '2024-11-03', zeiten: { 1: ['08:00', '15:00'], 3: ['08:00', '12:00'] }, allergien: 'Erdnüsse' },
    { vorname: 'Paul' }], ['mama.sommer', 'papa.sommer']);
  const winter = await t.familie('Familie Winter', [{ vorname: 'Finn', betreuung_von: '2026-11-03' }], ['mama.winter']);
  const [emma, paul] = sommer.kinder, finn = winter.kinder[0];
  const [mama, papa] = sommer.eltern, fremd = winter.eltern[0];
  await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Oma Helga', beziehung: 'Oma', abholen: true });
  await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Tante Rita', beziehung: 'Tante', abholen: false });
  await t.gemeldet();

  t.abschnitt('Tagesübersicht');
  let r = await t.req('GET', `/api/tag?datum=${MO}`, t.leitung);
  const zeile = (name) => r.body.kinder.find(k => k.vorname === name);
  t.ok('Montag: Emma gebucht 08–15, Paul ohne feste Zeiten gilt als gebucht', r.status === 200 && zeile('Emma').gebucht[1] === '15:00' && zeile('Paul').gebucht === true, r.body.kinder);
  t.ok('Finn fehlt am Montag (Betreuung beginnt erst Dienstag)', !zeile('Finn'));
  // Abholen dürfen: die Eltern (mit Zugang) und die Bezugspersonen mit dem Haken — Tante Rita ohne Haken fehlt
  const ab = zeile('Emma').abholberechtigte;
  t.ok('Abholberechtigte stehen an der Zeile: beide Eltern und die Oma, nicht die Tante',
    ab.length === 3 && ab.filter(x => x.eltern).length === 2 && ab.some(x => x.text === 'Oma Helga (Oma)' && !x.konto && !x.eltern) && !ab.some(x => /Rita/.test(x.text)), ab);
  t.ok('Allergien stehen an der Zeile', zeile('Emma').allergien === 'Erdnüsse');
  t.ok('erwartet: 2', r.body.zahlen.erwartet === 2, r.body.zahlen);
  r = await t.req('GET', `/api/tag?datum=${DI}`, t.leitung);
  t.ok('Dienstag: Emma NICHT gebucht (nur Mo und Mi), Finn dabei, Emma hat Geburtstag', zeile('Emma').gebucht === null && !!zeile('Finn') && zeile('Emma').geburtstag === true && zeile('Emma').alter === 2, r.body.kinder);
  r = await t.req('GET', `/api/tag?datum=${SA}`, t.leitung);
  t.ok('Samstag: niemand erwartet', r.body.zahlen.erwartet === 0);
  r = await t.req('GET', '/api/tag', mama.token);
  t.ok('Eltern bekommen die Tagesübersicht nicht → 403', r.status === 403);
  r = await t.req('GET', '/api/tag', bea.token);
  t.ok('Betreuer schon', r.status === 200);

  t.abschnitt('Schließtag und Feiertag: niemand ist gebucht');
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Brückentag', art: 'geschlossen', datum: '2026-11-04' });
  r = await t.req('GET', '/api/tag?datum=2026-11-04', t.leitung);
  t.ok('Schließtag: frei mit Namen, erwartet 0', r.body.frei && r.body.frei.art === 'geschlossen' && r.body.zahlen.erwartet === 0, r.body.frei);
  r = await t.req('GET', '/api/tag?datum=2026-12-25', t.leitung);
  t.ok('1. Weihnachtstag: Feiertag', r.body.frei && r.body.frei.art === 'feiertag' && /Weihnacht/.test(r.body.frei.name));
  await t.req('POST', '/api/termine', t.leitung, { titel: 'ab mittags zu', art: 'geschlossen', datum: '2026-11-05', von_zeit: '12:00' });
  r = await t.req('GET', '/api/tag?datum=2026-11-05', t.leitung);
  // Donnerstag: Emma ist nicht gebucht (nur Mo und Mi) — erwartet werden Paul und Finn
  t.ok('„ab 12 Uhr geschlossen" schließt den Tag NICHT', r.body.frei === null && r.body.zahlen.erwartet === 2, r.body.zahlen);
  await t.gemeldet();

  t.abschnitt('Bring- und Abholzeit');
  r = await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { jetzt: 'gebracht' });
  t.ok('ein Tipp: gebracht = jetzt', r.status === 200 && /^\d\d:\d\d$/.test(r.body.anwesenheit.gebracht), r.body);
  r = await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { datum: MO, jetzt: 'gebracht' });
  t.ok('„jetzt" gilt nur für heute → 400', r.status === 400);
  r = await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { datum: morgen, gebracht: '08:00' });
  t.ok('im Voraus eintragen → 400', r.status === 400);
  r = await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { datum: MO, abgeholt: '15:00' });
  t.ok('abgeholt ohne gebracht → 400', r.status === 400);
  r = await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { datum: MO, gebracht: '08:05', abgeholt: '08:00' });
  t.ok('abgeholt vor gebracht → 400', r.status === 400);
  r = await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { datum: MO, gebracht: '25:00' });
  t.ok('unmögliche Uhrzeit → 400', r.status === 400);
  r = await t.req('PUT', `/api/tag/${emma.id}`, bea.token, { datum: MO, gebracht: '08:05', abgeholt: '14:50', abgeholt_von: 'Oma Helga' });
  t.ok('Nachtrag durch Betreuer → 200', r.status === 200 && r.body.anwesenheit.abgeholt === '14:50');
  let audit = t.db().prepare("SELECT details FROM audit_logs WHERE action = 'anwesenheit_nachtrag' ORDER BY id DESC LIMIT 1").get();
  t.ok('Nachtrag steht im Protokoll (vorher → nachher)', !!audit && /08:05–14:50/.test(audit.details), audit);
  const vorher = t.db().prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'anwesenheit_nachtrag'").get().n;
  await t.req('PUT', `/api/tag/${paul.id}`, t.leitung, { jetzt: 'gebracht' });
  t.ok('das tägliche Antippen steht NICHT im Protokoll', t.db().prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'anwesenheit_nachtrag'").get().n === vorher);
  r = await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { datum: MO, gebracht: null, abgeholt: null, abgeholt_von: '' });
  t.ok('alles geleert → Eintrag weg', r.body.anwesenheit === null && !t.db().prepare('SELECT 1 FROM anwesenheit WHERE kind_id = ? AND datum = ?').get(emma.id, MO));
  r = await t.req('PUT', `/api/tag/${emma.id}`, mama.token, { gebracht: '08:00' });
  t.ok('Eltern tragen keine Anwesenheit ein → 403', r.status === 403);
  r = await t.req('GET', `/api/tag?datum=${heute}`, t.leitung);
  t.ok('Zahlen: 2 Kinder da', r.body.zahlen.da === 2, r.body.zahlen);

  t.abschnitt('Abholmeldung');
  r = await t.req('POST', '/api/abholungen', mama.token, { kind_id: emma.id, wer: 'Oma Helga', uhrzeit: '14:30', kommentar: 'hat den Kindersitz dabei' });
  t.ok('Eltern melden für heute → 201', r.status === 201);
  // Die Betreuung erfährt es (Leitung + Betreuer, nicht der Admin) — und die übrigen der Familie, damit keiner umsonst kommt
  let g = await t.meldungAn('Meldung an die Betreuung und an den anderen Elternteil — nicht an den Admin, nicht an die Absenderin', ['bea', 'leitung', 'papa.sommer']);
  const anTeam = g.meldungen.filter(m => m.an !== 'papa.sommer'), anFamilie = g.meldungen.filter(m => m.an === 'papa.sommer');
  t.ok('… ans Team dringend, weil heute; nennt Kind und Abholer', anTeam.length === 2 && anTeam.every(m => m.dringend === true && /Emma/.test(m.title) && /Oma Helga/.test(m.body)), anTeam);
  t.ok('… an die Familie führt sie zur Startseite, nicht zur Tagesübersicht', anFamilie.length === 1 && anFamilie[0].url === '/#/start' && /Oma Helga/.test(anFamilie[0].body), anFamilie);
  r = await t.req('POST', '/api/abholungen', mama.token, { kind_id: emma.id, wer: 'Papa' });
  t.ok('zweite Meldung für denselben Tag ERSETZT die erste', r.status === 201 && t.db().prepare('SELECT COUNT(*) AS n FROM abholungen WHERE kind_id = ? AND datum = ?').get(emma.id, heute).n === 1);
  r = await t.req('POST', '/api/abholungen', mama.token, { kind_id: emma.id, datum: gestern, wer: 'Oma' });
  t.ok('für gestern → 400', r.status === 400);
  r = await t.req('POST', '/api/abholungen', mama.token, { kind_id: finn.id, wer: 'Oma' });
  t.ok('für ein fremdes Kind → 404', r.status === 404);
  r = await t.req('POST', '/api/abholungen', mama.token, { kind_id: emma.id, wer: '' });
  t.ok('ohne Abholer → 400', r.status === 400);
  r = await t.req('GET', '/api/abholungen', fremd.token);
  t.ok('andere Familie sieht die Meldung nicht', r.body.abholungen.length === 0);
  r = await t.req('GET', '/api/abholungen', papa.token);
  t.ok('der zweite Elternteil sieht sie', r.body.abholungen.length === 1 && r.body.abholungen[0].wer === 'Papa');
  r = await t.req('GET', `/api/tag?datum=${heute}`, bea.token);
  t.ok('steht in der Tagesübersicht, noch nicht gesehen', zeile('Emma').abholung.wer === 'Papa' && zeile('Emma').abholung.gesehen === false);
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('Zähler der Betreuung am Menüpunkt „Heute": 1 — nicht bei „Krank / Urlaub"', r.body.heute === 1 && r.body.abwesenheit === 0, r.body);
  r = await t.req('PUT', `/api/tag/${emma.id}`, bea.token, { jetzt: 'abgeholt' });
  t.ok('„abgeholt" geht auch in derselben Minute wie „gebracht"', r.status === 200, r.body);
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('mit dem Abholen gilt die Meldung als erledigt (Zähler 0)', r.body.heute === 0, r.body);
  await t.gemeldet();
  const idMorgen = (await t.req('POST', '/api/abholungen', papa.token, { kind_id: paul.id, datum: morgen, wer: 'Nachbarin Frau Lenz' })).body.id;
  g = await t.gemeldet();
  t.ok('Meldung für morgen ist nicht dringend', g.meldungen.length === 3 && g.meldungen.every(m => !m.dringend), g.meldungen);
  r = await t.req('DELETE', `/api/abholungen/${idMorgen}`, fremd.token);
  t.ok('fremde Familie nimmt sie nicht zurück → 404', r.status === 404);
  r = await t.req('DELETE', `/api/abholungen/${idMorgen}`, mama.token);
  t.ok('die eigene Familie schon (auch der andere Elternteil)', r.status === 200);
  await t.meldungAn('Zurücknehmen wird der Betreuung gemeldet — und dem anderen Elternteil', ['bea', 'leitung', 'papa.sommer']);
  audit = t.db().prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action IN ('abholung_gemeldet', 'abholung_zurueckgenommen')").get().n;
  t.ok('jede Abholmeldung steht im Protokoll', audit === 4, audit);

  t.abschnitt('Tagesnotiz');
  r = await t.req('PUT', `/api/tagesnotizen/${emma.id}/${heute}`, bea.token, { essen: 'gut', schlaf_von: '12:15', schlaf_bis: '13:40', stimmung: 'froehlich', text: 'Hat zum ersten Mal allein die Schuhe angezogen.' });
  t.ok('Betreuer schreibt → 200', r.status === 200 && r.body.notiz.essen === 'gut', r.body);
  g = await t.meldungAn('EINE Meldung an beide Eltern', ['mama.sommer', 'papa.sommer']);
  t.ok('Meldung ohne den Inhalt der Notiz', !/Schuhe/.test(JSON.stringify(g.meldungen)));
  r = await t.req('PUT', `/api/tagesnotizen/${emma.id}/${heute}`, bea.token, { essen: 'gut', schlaf_von: '12:15', schlaf_bis: '13:40', stimmung: 'muede', text: 'Nachmittags müde.' });
  await t.meldungAn('Ergänzen am selben Tag meldet nicht noch einmal', []);
  r = await t.req('GET', '/api/tagesnotizen', mama.token);
  t.ok('Eltern lesen die Notiz ihres Kindes', r.body.notizen.length === 1 && r.body.notizen[0].text === 'Nachmittags müde.');
  r = await t.req('GET', '/api/tagesnotizen', fremd.token);
  t.ok('andere Familie liest sie NICHT', r.body.notizen.length === 0);
  r = await t.req('GET', `/api/tagesnotizen?kind_id=${emma.id}`, fremd.token);
  t.ok('… auch nicht mit der Kindernummer', r.body.notizen.length === 0);
  r = await t.req('GET', '/api/badges', mama.token);
  t.ok('Zähler der Eltern: 1 neue Tagesnotiz', r.body.tagesnotiz === 1, r.body);
  await t.req('POST', '/api/badges/tagesnotiz', mama.token);
  r = await t.req('GET', '/api/badges', mama.token);
  t.ok('nach dem Ansehen 0', r.body.tagesnotiz === 0);
  r = await t.req('PUT', `/api/tagesnotizen/${emma.id}/${heute}`, mama.token, { text: 'von Eltern' });
  t.ok('Eltern schreiben keine Tagesnotiz → 403', r.status === 403);
  r = await t.req('PUT', `/api/tagesnotizen/${emma.id}/${morgen}`, bea.token, { text: 'zu früh' });
  t.ok('für morgen → 400', r.status === 400);
  r = await t.req('PUT', `/api/tagesnotizen/${emma.id}/${heute}`, bea.token, { essen: 'reichlich' });
  t.ok('unbekannte Auswahl → 400', r.status === 400);
  r = await t.req('PUT', `/api/tagesnotizen/${emma.id}/${heute}`, bea.token, {});
  t.ok('leer speichern entfernt die Notiz', r.body.notiz === null && (await t.req('GET', '/api/tagesnotizen', mama.token)).body.notizen.length === 0);
  await t.gemeldet();

  t.abschnitt('Vorrat');
  r = await t.req('POST', '/api/vorrat', bea.token, { kind_ids: [emma.id, finn.id], text: 'Windeln' });
  t.ok('für zwei Kinder auf einmal → 2 angelegt', r.status === 201 && r.body.angelegt === 2);
  g = await t.meldungAn('jede Familie bekommt IHRE Meldung', ['mama.sommer', 'mama.winter', 'papa.sommer']);
  t.ok('die Meldung an Familie Winter nennt Finn, nicht Emma', g.meldungen.filter(m => m.an === 'mama.winter').every(m => /Finn/.test(m.title) && !/Emma/.test(m.title)));
  r = await t.req('POST', '/api/vorrat', bea.token, { kind_id: emma.id, text: 'windeln' });
  t.ok('dieselbe Bitte noch einmal (andere Schreibweise) → nicht doppelt', r.body.angelegt === 0 && r.body.schon_offen === 1);
  r = await t.req('POST', '/api/vorrat', mama.token, { kind_id: emma.id, text: 'Kekse' });
  t.ok('Eltern legen keine Bitte an → 403', r.status === 403);
  r = await t.req('GET', '/api/vorrat', mama.token);
  t.ok('Eltern sehen nur die Bitten für ihre Kinder', r.body.vorrat.length === 1 && r.body.vorrat[0].vorname === 'Emma');
  const vEmma = r.body.vorrat[0].id;
  const vFinn = t.db().prepare('SELECT id FROM vorrat WHERE kind_id = ?').get(finn.id).id;
  r = await t.req('GET', '/api/badges', mama.token);
  t.ok('Zähler der Eltern: 1 offen', r.body.vorrat === 1);
  r = await t.req('POST', `/api/vorrat/${vFinn}/gebracht`, mama.token);
  t.ok('fremde Bitte abhaken → 404', r.status === 404);
  r = await t.req('POST', `/api/vorrat/${vEmma}/gebracht`, papa.token);
  t.ok('Eltern haken „gebracht" ab', r.status === 200);
  await t.meldungAn('Betreuung wird benachrichtigt', ['bea', 'leitung']);
  r = await t.req('POST', `/api/vorrat/${vEmma}/gebracht`, mama.token);
  t.ok('zweimal abhaken → 409', r.status === 409);
  r = await t.req('GET', '/api/badges', mama.token);
  t.ok('Zähler der Eltern fällt auf 0', r.body.vorrat === 0);
  r = await t.req('GET', '/api/badges', bea.token);
  t.ok('Zähler der Betreuung: 1 gebracht, noch nicht abgehakt', r.body.vorrat === 1, r.body);
  r = await t.req('POST', `/api/vorrat/${vEmma}/offen`, bea.token);
  t.ok('Betreuung: „war doch nicht dabei" → wieder offen', r.status === 200);
  await t.meldungAn('Eltern erfahren es', ['mama.sommer', 'papa.sommer']);
  await t.req('POST', `/api/vorrat/${vEmma}/gebracht`, mama.token);
  r = await t.req('POST', `/api/vorrat/${vEmma}/offen`, mama.token);
  t.ok('Eltern nehmen ihr eigenes „gebracht" zurück', r.status === 200);
  await t.req('POST', `/api/vorrat/${vEmma}/gebracht`, mama.token);
  r = await t.req('POST', `/api/vorrat/${vEmma}/erledigt`, bea.token);
  t.ok('Betreuung hakt ab → erledigt', r.status === 200);
  r = await t.req('POST', `/api/vorrat/${vEmma}/offen`, mama.token);
  t.ok('Eltern öffnen Erledigtes nicht wieder → 403', r.status === 403);
  r = await t.req('POST', `/api/vorrat/${vFinn}/gebracht`, bea.token);
  t.ok('nimmt die Betreuung es an der Tür entgegen, ist es gleich erledigt', r.status === 200 && t.db().prepare('SELECT status FROM vorrat WHERE id = ?').get(vFinn).status === 'erledigt');
  r = await t.req('DELETE', `/api/vorrat/${vEmma}`, mama.token);
  t.ok('Eltern löschen nicht → 403', r.status === 403);

  await t.ende();
})();
