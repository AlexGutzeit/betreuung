// Stundennachweis: Summen aus Bring- und Abholzeiten, Vermerke, PDF.
//   node tests/nachweis.js
// Geprüft wird ein fester, vergangener Monat (November 2026) mit von Hand nachgerechneten Zahlen.
(async () => {
  const t = await require('./hilfen/app')('nachweis');
  const sommer = await t.familie('Familie Sommer', [{ vorname: 'Emma', nachname: 'Sommer', geburtsdatum: '2024-03-14', betreuung_von: '2026-11-03',
    zeiten: { 1: ['08:00', '15:00'], 2: ['08:00', '15:00'], 3: ['08:00', '12:00'] } }], ['mama.sommer']);
  const winter = await t.familie('Familie Winter', ['Finn'], ['mama.winter']);
  const emma = sommer.kinder[0], finn = winter.kinder[0], mama = sommer.eltern[0];
  await t.req('PUT', '/api/settings', t.leitung, { bundesland: 'BY', company_name: 'Tagespflege Sonnenschein' });

  // Mo 02.11.: vor Betreuungsbeginn (zählt nicht) · Di 03.: 08:05–15:00 = 6:55 · Mi 04.: 08:00–12:10 = 4:10
  // Mo 09.: krank (gebucht) · Di 10.: krank (gebucht) · Mi 11.: Schließtag · Mo 16.: gebracht, Abholzeit fehlt
  // Sa 21.: ausnahmsweise betreut 09:00–11:00 = 2:00 · Mo 23.–Mi 25.: Urlaub
  const tag = (datum, body) => t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { datum, ...body });
  await tag('2026-11-03', { gebracht: '08:05', abgeholt: '15:00' });
  await tag('2026-11-04', { gebracht: '08:00', abgeholt: '12:10' });
  await tag('2026-11-16', { gebracht: '08:00' });
  await tag('2026-11-21', { gebracht: '09:00', abgeholt: '11:00' });
  await t.req('POST', '/api/abwesenheiten', t.leitung, { kind_id: emma.id, art: 'krank', von: '2026-11-09', bis: '2026-11-10' });
  await t.req('POST', '/api/abwesenheiten', t.leitung, { kind_id: emma.id, art: 'urlaub', von: '2026-11-23', bis: '2026-11-25' });
  await t.req('POST', '/api/termine', t.leitung, { titel: 'Fortbildung', art: 'geschlossen', datum: '2026-11-11' });

  t.abschnitt('Übersicht November 2026');
  let r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=2026-11`, t.leitung);
  const n = r.body, zeile = (d) => n.tage.find(x => x.datum === d);
  t.ok('→ 200 mit Titel', r.status === 200 && n.titel === 'November 2026' && n.kind.name === 'Emma Sommer', n.titel);
  t.ok('der Tag vor Betreuungsbeginn fehlt', !zeile('2026-11-02'));
  t.ok('Di 03.: 6:55 = 415 Minuten, gebucht 08–15', zeile('2026-11-03').minuten === 415 && zeile('2026-11-03').gebucht[1] === '15:00', zeile('2026-11-03'));
  t.ok('Mi 04.: 250 Minuten', zeile('2026-11-04').minuten === 250);
  t.ok('Do 05.: nicht gebucht, nichts eingetragen — Zeile steht leer da', zeile('2026-11-05').gebucht === null && zeile('2026-11-05').minuten === 0 && zeile('2026-11-05').vermerk === '');
  t.ok('Mo 09.: Vermerk „Krank"', zeile('2026-11-09').vermerk === 'Krank');
  t.ok('Mi 11.: Vermerk „geschlossen: Fortbildung", nicht gebucht', zeile('2026-11-11').vermerk === 'geschlossen: Fortbildung' && zeile('2026-11-11').gebucht === null);
  t.ok('Mo 16.: „Abholzeit fehlt", zählt nicht', zeile('2026-11-16').vermerk === 'Abholzeit fehlt' && zeile('2026-11-16').minuten === 0);
  t.ok('Sa 21.: Wochenende erscheint, weil etwas eingetragen ist', zeile('2026-11-21').minuten === 120 && zeile('2026-11-21').wt === 'Sa');
  t.ok('So 22.: fehlt', !zeile('2026-11-22'));
  t.ok('Summe: 415 + 250 + 120 = 785 Minuten', n.summe.minuten === 785, n.summe);
  t.ok('Tage anwesend: 3', n.summe.anwesend === 3);
  // gebucht: Di 03.,10.,17.,24. (4×7h) + Mi 04.,18.,25. (3×4h, der 11. ist Schließtag) + Mo 09.,16.,23.,30. (4×7h) = 28+12+28 = 68 h
  t.ok('gebucht: 68 Stunden = 4080 Minuten (ohne Schließtag, ab Betreuungsbeginn)', n.summe.gebucht_minuten === 4080, n.summe.gebucht_minuten);
  t.ok('krank: 2 gebuchte Tage, Urlaub: 3', n.summe.krank === 2 && n.summe.urlaub === 3, n.summe);
  t.ok('unvollständig: 1', n.summe.unvollstaendig === 1);

  t.abschnitt('Feiertag je Bundesland');
  r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=2027-01`, t.leitung);
  t.ok('Bayern: Mi 06.01.2027 „Heilige Drei Könige", nicht gebucht', r.body.tage.find(x => x.datum === '2027-01-06').vermerk === 'Heilige Drei Könige' && r.body.tage.find(x => x.datum === '2027-01-06').gebucht === null);
  await t.req('PUT', '/api/settings', t.leitung, { bundesland: '' });
  r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=2027-01`, t.leitung);
  t.ok('ohne Bundesland: derselbe Tag ist gebucht', r.body.tage.find(x => x.datum === '2027-01-06').vermerk === '' && r.body.tage.find(x => x.datum === '2027-01-06').gebucht[1] === '12:00');

  t.abschnitt('Zugriff');
  r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=2026-11`, mama.token);
  t.ok('Eltern: der Nachweis ihres Kindes', r.status === 200 && r.body.summe.minuten === 785);
  r = await t.req('GET', `/api/nachweis?kind_id=${finn.id}&monat=2026-11`, mama.token);
  t.ok('fremdes Kind → 404', r.status === 404);
  r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=2026-13`, t.leitung);
  t.ok('unmöglicher Monat → 400', r.status === 400);
  r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=November`, t.leitung);
  t.ok('Monat als Wort → 400', r.status === 400);

  t.abschnitt('PDF');
  r = await t.req('GET', `/api/nachweis/pdf?kind_id=${emma.id}&monat=2026-11`, mama.token, null, true);
  t.ok('→ 200, application/pdf', r.status === 200 && /application\/pdf/.test(r.headers['content-type']), r.headers['content-type']);
  t.ok('beginnt mit %PDF und ist nicht leer', r.puffer.slice(0, 4).toString() === '%PDF' && r.puffer.length > 1500, r.puffer.length);
  t.ok('Dateiname nennt Kind und Monat', /Stundennachweis_Emma_Sommer_2026-11\.pdf/.test(r.headers['content-disposition']), r.headers['content-disposition']);
  r = await t.req('GET', `/api/nachweis/pdf?kind_id=${finn.id}&monat=2026-11`, mama.token, null, true);
  t.ok('PDF eines fremden Kindes → 404', r.status === 404);
  r = await t.req('GET', `/api/nachweis/pdf?kind_id=${finn.id}&monat=2026-11`, t.leitung, null, true);
  t.ok('leerer Monat ergibt trotzdem ein gültiges PDF', r.status === 200 && r.puffer.slice(0, 4).toString() === '%PDF');

  await t.ende();
})();
