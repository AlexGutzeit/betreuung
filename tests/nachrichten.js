// Nachrichten: ein Faden je Familie zwischen Eltern und Team — wer liest mit, wer bekommt die Meldung,
// wann gilt etwas als gelesen, was lässt sich zurücknehmen.
//   node tests/nachrichten.js
(async () => {
  const t = await require('./hilfen/app')('nachrichten');
  const bea = await t.konto({ username: 'bea', name: 'Bea Betreuerin', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', ['Emma'], [{ username: 'mama.sommer', name: 'Maria Sommer' }, { username: 'papa.sommer', name: 'Peter Sommer' }]);
  const winter = await t.familie('Familie Winter', ['Finn'], [{ username: 'mama.winter', name: 'Wilma Winter' }]);
  const [mama, papa] = sommer.eltern, fremd = winter.eltern[0];
  await t.gemeldet();
  const zaehler = async (token) => (await t.req('GET', '/api/badges', token)).body.nachrichten;

  t.abschnitt('Eltern schreiben der Betreuung');
  let r = await t.req('POST', `/api/nachrichten/${sommer.id}`, mama.token, { text: 'Emma hat heute Nacht schlecht geschlafen.' });
  t.ok('→ 201', r.status === 201);
  const erste = r.body.id;
  let g = await t.meldungAn('Meldung an Leitung und Betreuer — nicht an den Admin, nicht an den zweiten Elternteil', ['bea', 'leitung']);
  t.ok('Meldung nennt Absender und Familie', /Maria Sommer \(Familie Sommer\)/.test(g.meldungen[0].title), g.meldungen[0]);
  r = await t.req('POST', `/api/nachrichten/${winter.id}`, mama.token, { text: 'in den falschen Faden' });
  t.ok('in den Faden einer anderen Familie schreiben → 404', r.status === 404);
  r = await t.req('GET', `/api/nachrichten/${sommer.id}`, fremd.token);
  t.ok('den Faden einer anderen Familie lesen → 404', r.status === 404);
  r = await t.req('POST', `/api/nachrichten/${sommer.id}`, mama.token, { text: '   ' });
  t.ok('leere Nachricht → 400', r.status === 400);
  r = await t.req('POST', `/api/nachrichten/${sommer.id}`, mama.token, { text: 'x'.repeat(4001) });
  t.ok('zu lang → 400', r.status === 400);

  t.abschnitt('Zähler und „gelesen"');
  t.ok('Zähler: Leitung 1, Betreuer 1, Admin 1 (liest mit), Absenderin 0, anderer Elternteil 0',
    await zaehler(t.leitung) === 1 && await zaehler(bea.token) === 1 && await zaehler(t.admin) === 1 && await zaehler(mama.token) === 0 && await zaehler(papa.token) === 0);
  t.ok('andere Familie: 0', await zaehler(fremd.token) === 0);
  r = await t.req('GET', `/api/nachrichten/${sommer.id}`, mama.token);
  t.ok('Absenderin sieht ihre Nachricht als noch nicht gelesen', r.body.nachrichten[0].meine === true && r.body.nachrichten[0].gelesen === false, r.body.nachrichten[0]);
  r = await t.req('GET', '/api/nachrichten', t.leitung);
  t.ok('Übersicht des Teams: alle Familien, die mit Ungelesenem zuerst', r.body.faeden.length === 2 && r.body.faeden[0].familie === 'Familie Sommer' && r.body.faeden[0].ungelesen === 1 && r.body.faeden[0].kinder[0] === 'Emma', r.body.faeden);
  r = await t.req('GET', '/api/nachrichten', mama.token);
  t.ok('Übersicht der Eltern: nur der eigene Faden', r.body.faeden.length === 1 && r.body.faeden[0].familie_id === sommer.id);
  r = await t.req('GET', `/api/nachrichten/${sommer.id}`, bea.token);
  t.ok('Betreuer öffnet den Faden: Nachricht als neu markiert', r.body.nachrichten[0].neu === true && r.body.nachrichten[0].von === 'Maria Sommer');
  t.ok('danach: Betreuer 0, Leitung weiterhin 1 (Zähler ist persönlich)', await zaehler(bea.token) === 0 && await zaehler(t.leitung) === 1);
  r = await t.req('GET', `/api/nachrichten/${sommer.id}`, mama.token);
  t.ok('für die Absenderin gilt sie jetzt als gelesen (irgendwer im Team hat sie geöffnet)', r.body.nachrichten[0].gelesen === true);

  t.abschnitt('Das Team antwortet');
  r = await t.req('POST', `/api/nachrichten/${sommer.id}`, bea.token, { text: 'Danke, wir lassen sie mittags länger schlafen.' });
  t.ok('→ 201', r.status === 201);
  const antwort = r.body.id;
  g = await t.meldungAn('Meldung an BEIDE Eltern der Familie — an niemanden sonst', ['mama.sommer', 'papa.sommer']);
  t.ok('Meldung nennt die Absenderin', /Bea Betreuerin/.test(g.meldungen[0].title));
  t.ok('Zähler: Mutter 1, Vater 1, andere Familie 0', await zaehler(mama.token) === 1 && await zaehler(papa.token) === 1 && await zaehler(fremd.token) === 0);
  await t.req('GET', `/api/nachrichten/${sommer.id}`, papa.token);
  t.ok('Vater liest: sein Zähler 0, der der Mutter bleibt 1', await zaehler(papa.token) === 0 && await zaehler(mama.token) === 1);
  r = await t.req('GET', `/api/nachrichten/${sommer.id}`, bea.token);
  t.ok('die Betreuerin sieht ihre Antwort als gelesen', r.body.nachrichten.find(n => n.id === antwort).gelesen === true);

  t.abschnitt('Zurücknehmen');
  r = await t.req('DELETE', `/api/nachrichten/nachricht/${antwort}`, bea.token);
  t.ok('schon gelesen → lässt sich nicht mehr zurücknehmen (409)', r.status === 409, r.body);
  r = await t.req('POST', `/api/nachrichten/${winter.id}`, bea.token, { text: 'Vertippt, gehört nicht hierher' });
  const vertippt = r.body.id;
  r = await t.req('DELETE', `/api/nachrichten/nachricht/${vertippt}`, t.leitung);
  t.ok('die Leitung entfernt jede Nachricht', r.status === 200);
  const audit = t.db().prepare("SELECT details FROM audit_logs WHERE action = 'nachricht_entfernt'").get();
  t.ok('Eingriff steht im Protokoll — ohne den Text', !!audit && !/Vertippt/.test(audit.details), audit);
  r = await t.req('GET', `/api/nachrichten/${winter.id}`, fremd.token);
  t.ok('im Faden bleibt ein Vermerk, der Text ist weg', r.body.nachrichten[0].entfernt === true && r.body.nachrichten[0].text === '');
  r = await t.req('POST', `/api/nachrichten/${winter.id}`, fremd.token, { text: 'Kann Finn morgen später kommen?' });
  const frage = r.body.id;
  r = await t.req('DELETE', `/api/nachrichten/nachricht/${frage}`, mama.token);
  t.ok('fremde Familie: Nachricht gibt es für sie nicht (404)', r.status === 404);
  r = await t.req('DELETE', `/api/nachrichten/nachricht/${frage}`, bea.token);
  t.ok('Betreuer entfernt keine Nachricht der Eltern (403)', r.status === 403);
  r = await t.req('DELETE', `/api/nachrichten/nachricht/${frage}`, fremd.token);
  t.ok('ungelesen: die Absenderin nimmt sie zurück', r.status === 200);
  t.ok('zurückgenommene Nachrichten zählen nicht mehr', await zaehler(bea.token) === 0, await zaehler(bea.token));
  await t.gemeldet();

  t.abschnitt('Lange Fäden kommen in Seiten');
  const ins = t.db().prepare('INSERT INTO nachrichten (familie_id, von_user, von_name, vom_team, text) VALUES (?, ?, ?, 1, ?)');
  for (let i = 1; i <= 70; i++) ins.run(winter.id, bea.id, 'Bea Betreuerin', `Nachricht ${i}`);
  r = await t.req('GET', `/api/nachrichten/${winter.id}`, fremd.token);
  t.ok('die letzten 60, mit Hinweis auf ältere', r.body.nachrichten.length === 60 && r.body.mehr === true && r.body.nachrichten[59].text === 'Nachricht 70', r.body.nachrichten.length);
  const aelteste = r.body.nachrichten[0].id;
  r = await t.req('GET', `/api/nachrichten/${winter.id}?vor=${aelteste}`, fremd.token);
  t.ok('ältere nachladen: der Rest, ohne weiteres „mehr"', r.body.nachrichten.length === 12 && r.body.mehr === false, r.body.nachrichten.length);

  t.abschnitt('Familie im Papierkorb');
  await t.req('DELETE', `/api/familien/${winter.id}`, t.leitung);
  r = await t.req('GET', '/api/nachrichten', t.leitung);
  t.ok('ihr Faden steht nicht mehr in der Übersicht', !r.body.faeden.some(f => f.familie_id === winter.id));
  r = await t.req('GET', `/api/nachrichten/${winter.id}`, t.leitung);
  t.ok('… und lässt sich nicht öffnen (404)', r.status === 404);

  await t.ende();
})();
