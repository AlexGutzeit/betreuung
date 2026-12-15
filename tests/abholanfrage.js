// „Wer holt ab?" — die Abholanfrage: Eltern oder die Betreuung fragen, alle mit „darf abholen" bekommen die Meldung,
// wer zuerst übernimmt, hat es. Dazu: wieder freigeben, Erinnerung, Zähler, und wer das alles NICHT darf.
//   node tests/abholanfrage.js
(async () => {
  const t = await require('./hilfen/app')('abholanfrage');
  const b = require('../betreuung');
  const { berlinHeute } = require('../zeit');
  const tag = require('../routes/tag');
  const heute = berlinHeute(), morgen = b.tagPlus(heute, 1), gestern = b.tagPlus(heute, -1);

  const bea = await t.konto({ username: 'bea', name: 'Bea Betreuerin', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', [{ vorname: 'Emma' }, { vorname: 'Paul' }], [{ username: 'mama.sommer', name: 'Maria Sommer' }, { username: 'papa.sommer', name: 'Peter Sommer' }]);
  const winter = await t.familie('Familie Winter', [{ vorname: 'Finn' }], [{ username: 'wilma.winter', name: 'Wilma Winter' }]);
  const berg = await t.familie('Familie Berg', [{ vorname: 'Lina' }], []);
  const [emma, paul] = sommer.kinder, finn = winter.kinder[0], lina = berg.kinder[0];
  const [mama, papa] = sommer.eltern, wilma = winter.eltern[0];
  // Bezugspersonen der Familie Sommer: Oma (darf abholen, mit Zugang), Tante (Zugang, darf NICHT abholen), Nachbar (darf abholen, ohne Zugang)
  const bezug = async (familie, felder, username) => {
    const e = (await t.req('POST', `/api/familien/${familie.id}/bezugspersonen`, t.leitung, felder)).body.bezugsperson;
    if (!username) return { eintrag: e };
    const k = await t.konto({ username, name: felder.name, role: 'eltern', bezug_id: e.id });
    return { eintrag: e, ...k };
  };
  const oma = await bezug(sommer, { name: 'Helga Sommer', beziehung: 'Oma', abholen: true }, 'oma.helga');
  const tante = await bezug(sommer, { name: 'Rita Sommer', beziehung: 'Tante', abholen: false }, 'tante.rita');
  await bezug(sommer, { name: 'Herr Lenz', beziehung: 'Nachbar', abholen: true });
  await t.gemeldet();
  const zeileHeute = async (name, datum) => (await t.req('GET', `/api/tag?datum=${datum || heute}`, bea.token)).body.kinder.find(k => k.vorname === name);
  const zaehler = async (token) => (await t.req('GET', '/api/badges', token)).body;
  const start = async (token, name) => (await t.req('GET', '/api/start', token)).body.kinder.find(k => k.vorname === name);

  // ── 1. Anfragen ─────────────────────────────────────────────────────────────────────────────
  t.abschnitt('Eltern fragen: „Wer kann abholen?"');
  let r = await t.req('POST', '/api/abholungen/anfrage', mama.token, { kind_id: emma.id, uhrzeit: '15:00', kommentar: 'Ich stecke im Stau' });
  t.ok('Anfrage → 201; sie ging an zwei Zugänge (Vater und Oma)', r.status === 201 && r.body.empfaenger === 2, r.body);
  const anfrage = r.body.id;
  let g = await t.meldungAn('Meldung an alle, die abholen dürfen (nicht die Tante, nicht die Fragende) — und an die Betreuung', ['bea', 'leitung', 'oma.helga', 'papa.sommer']);
  const anOma = g.meldungen.find(m => m.an === 'oma.helga');
  t.ok('… nennt Kind, Uhrzeit und Grund; führt zur Startseite; ist dringend, weil heute',
    /Emma/.test(anOma.title) && /15:00/.test(anOma.body) && /Stau/.test(anOma.body) && /Maria Sommer/.test(anOma.body) && anOma.url === '/#/start' && anOma.dringend === true && /cat-abholen/.test(anOma.icon), anOma);
  let z = await zeileHeute('Emma');
  t.ok('Tagesübersicht der Betreuung: Abholung offen, von den Eltern gefragt', z.abholung.offen === true && z.abholung.vom_team === false && z.abholung.wer === '', z.abholung);
  t.ok('Zähler: bei Oma und Vater 1, bei der Fragenden 0, bei der Tante 0',
    (await zaehler(oma.token)).abholen === 1 && (await zaehler(papa.token)).abholen === 1 && (await zaehler(mama.token)).abholen === 0 && (await zaehler(tante.token)).abholen === 0);
  t.ok('Zähler der Betreuung am Menüpunkt „Heute": 1', (await zaehler(bea.token)).heute === 1, await zaehler(bea.token));
  let s = await start(oma.token, 'Emma');
  t.ok('Startseite der Oma zeigt die offene Frage', s.heute.abholung && s.heute.abholung.offen === true && s.heute.abholung.kommentar === 'Ich stecke im Stau' && s.heute.abholung.ich === false, s.heute);
  s = await start(tante.token, 'Emma');
  t.ok('die Tante (ohne „darf abholen") sieht das Kind, aber nichts vom Abholen', !!s && s.heute.abholung === null, s);
  r = await t.req('GET', '/api/abholungen', tante.token);
  t.ok('… auch nicht über die Liste', r.status === 200 && r.body.abholungen.length === 0, r.body);
  r = await t.req('GET', '/api/abholungen', wilma.token);
  t.ok('eine andere Familie sieht nichts', r.body.abholungen.length === 0);

  t.abschnitt('Wer nicht fragen oder übernehmen darf');
  r = await t.req('POST', '/api/abholungen/anfrage', oma.token, { kind_id: paul.id });
  t.ok('Bezugsperson fragt nicht selbst → 403', r.status === 403, r.body);
  r = await t.req('POST', '/api/abholungen/anfrage', wilma.token, { kind_id: emma.id });
  t.ok('fremde Familie → 404', r.status === 404);
  r = await t.req('POST', '/api/abholungen/anfrage', mama.token, { kind_id: emma.id, datum: gestern });
  t.ok('für gestern → 400', r.status === 400);
  r = await t.req('POST', '/api/abholungen/anfrage', mama.token, { kind_id: emma.id, uhrzeit: '25:99' });
  t.ok('unsinnige Uhrzeit → 400', r.status === 400);
  r = await t.req('POST', `/api/abholungen/${anfrage}/uebernehmen`, tante.token);
  t.ok('Tante übernimmt nicht → 404', r.status === 404);
  r = await t.req('POST', `/api/abholungen/${anfrage}/uebernehmen`, wilma.token);
  t.ok('fremde Familie übernimmt nicht → 404', r.status === 404);
  r = await t.req('POST', `/api/abholungen/${anfrage}/uebernehmen`, bea.token);
  t.ok('das Team übernimmt nicht → 403', r.status === 403);
  r = await t.req('POST', `/api/abholungen/${anfrage}/gesehen`, bea.token);
  z = await zeileHeute('Emma');
  t.ok('eine offene Anfrage lässt sich nicht als „gesehen" abhaken — sie bleibt sichtbar', z.abholung.offen === true && z.abholung.gesehen === false && (await zaehler(bea.token)).heute === 1, z.abholung);
  t.ok('Gegenprobe: Die Anfrage steht unverändert offen', t.db().prepare('SELECT status, wer FROM abholungen WHERE id = ?').get(anfrage).status === 'offen');
  await t.gemeldet();

  // ── 2. Übernehmen ───────────────────────────────────────────────────────────────────────────
  t.abschnitt('„Ich hole ab" — wer zuerst tippt, hat es');
  r = await t.req('POST', `/api/abholungen/${anfrage}/uebernehmen`, oma.token);
  t.ok('Oma übernimmt → 200, mit Namen und Beziehung', r.status === 200 && r.body.wer === 'Helga Sommer (Oma)' && r.body.uhrzeit === '15:00', r.body);
  g = await t.meldungAn('alle erfahren es: Eltern und Betreuung (nicht die Oma selbst, nicht die Tante)', ['bea', 'leitung', 'mama.sommer', 'papa.sommer']);
  t.ok('… „Helga Sommer (Oma) holt Emma ab"', g.meldungen.every(m => /Helga Sommer \(Oma\) holt Emma ab/.test(m.title)), g.meldungen[0]);
  r = await t.req('POST', `/api/abholungen/${anfrage}/uebernehmen`, papa.token);
  t.ok('der Vater tippt danach → 409 und erfährt, wer schneller war', r.status === 409 && /Helga Sommer \(Oma\) hat schon übernommen/.test(r.body.error), r.body);
  await t.meldungAn('… das löst keine weitere Meldung aus', []);
  z = await zeileHeute('Emma');
  t.ok('Tagesübersicht: Oma holt ab um 15:00, noch nicht gesehen — mit ihrem Konto (für das Bild)',
    z.abholung.offen === false && z.abholung.wer === 'Helga Sommer (Oma)' && z.abholung.uhrzeit === '15:00' && z.abholung.gesehen === false && z.abholung.konto === oma.id, z.abholung);
  t.ok('Zähler bei Oma und Vater wieder 0', (await zaehler(oma.token)).abholen === 0 && (await zaehler(papa.token)).abholen === 0);
  s = await start(oma.token, 'Emma');
  t.ok('Startseite der Oma: „du holst ab"', s.heute.abholung.offen === false && s.heute.abholung.ich === true, s.heute.abholung);
  s = await start(mama.token, 'Emma');
  t.ok('Startseite der Mutter: Oma holt ab', s.heute.abholung.wer === 'Helga Sommer (Oma)' && s.heute.abholung.ich === false, s.heute.abholung);
  r = await t.req('POST', `/api/abholungen/${anfrage}/gesehen`, bea.token);
  t.ok('jetzt lässt sie sich abhaken', (await zeileHeute('Emma')).abholung.gesehen === true && (await zaehler(bea.token)).heute === 0);

  // ── 3. Wieder freigeben ─────────────────────────────────────────────────────────────────────
  t.abschnitt('„Kann doch nicht" — wieder offen');
  r = await t.req('POST', `/api/abholungen/${anfrage}/freigeben`, papa.token);
  t.ok('freigeben kann nur, wer übernommen hat → 403', r.status === 403);
  r = await t.req('DELETE', `/api/abholungen/${anfrage}`, oma.token);
  t.ok('löschen kann die Bezugsperson nicht → 403', r.status === 403);
  r = await t.req('POST', `/api/abholungen/${anfrage}/freigeben`, oma.token);
  t.ok('Oma gibt frei → 200', r.status === 200, r.body);
  g = await t.meldungAn('wieder an alle mit „darf abholen" und an die Betreuung', ['bea', 'leitung', 'mama.sommer', 'papa.sommer']);
  t.ok('… „Wieder offen", mit dem Grund', g.meldungen.some(m => /Wieder offen/.test(m.title) && /Helga Sommer \(Oma\) kann doch nicht/.test(m.body)), g.meldungen[0]);
  z = await zeileHeute('Emma');
  t.ok('Tagesübersicht: wieder offen, wieder ungesehen', z.abholung.offen === true && z.abholung.gesehen === false && (await zaehler(bea.token)).heute === 1, z.abholung);
  t.ok('Zähler beim Vater wieder 1', (await zaehler(papa.token)).abholen === 1);

  // ── 4. Erinnerung ───────────────────────────────────────────────────────────────────────────
  t.abschnitt('Erinnerung, wenn niemand reagiert');
  const in5 = new Date(Date.now() + 5 * 60000), in16 = new Date(Date.now() + 16 * 60000);
  let e = tag.abholanfragenErinnern(t.db(), in5);
  t.ok('nach 5 Minuten: noch nichts (Vorgabe 15)', e.length === 0, e);
  await t.meldungAn('… keine Meldung', []);
  e = tag.abholanfragenErinnern(t.db(), in16);
  t.ok('nach 16 Minuten: eine Erinnerung', e.length === 1 && e[0].kind === 'Emma', e);
  g = await t.meldungAn('… an alle mit „darf abholen" (auch die Fragende) und an die Betreuung', ['bea', 'leitung', 'mama.sommer', 'oma.helga', 'papa.sommer']);
  t.ok('… „Noch offen"', g.meldungen.some(m => /Noch offen: Wer holt Emma heute ab/.test(m.title)), g.meldungen[0]);
  e = tag.abholanfragenErinnern(t.db(), new Date(Date.now() + 40 * 60000));
  t.ok('ein zweites Mal wird nicht erinnert', e.length === 0);
  await t.meldungAn('… wirklich nicht', []);
  r = await t.req('POST', `/api/abholungen/${anfrage}/uebernehmen`, papa.token, { uhrzeit: '15:30' });
  t.ok('der Vater übernimmt mit eigener Uhrzeit', r.status === 200 && r.body.wer === 'Peter Sommer' && r.body.uhrzeit === '15:30', r.body);
  await t.gemeldet();

  // Abgeschaltet und für morgen
  await t.req('POST', '/api/abholungen/anfrage', papa.token, { kind_id: paul.id, datum: morgen });
  e = tag.abholanfragenErinnern(t.db(), in16);
  t.ok('eine Anfrage für MORGEN wird heute nicht angemahnt', e.length === 0, e);
  await t.req('POST', '/api/abholungen/anfrage', papa.token, { kind_id: paul.id });
  r = await t.req('PUT', '/api/settings', t.leitung, { abholanfrage_erinnerung_min: '0' });
  e = tag.abholanfragenErinnern(t.db(), in16);
  t.ok('0 Minuten in den Einstellungen schaltet die Erinnerung ab', r.status === 200 && e.length === 0, [r.status, e]);
  await t.req('PUT', '/api/settings', t.leitung, { abholanfrage_erinnerung_min: '30' });
  e = tag.abholanfragenErinnern(t.db(), in16);
  const e2 = tag.abholanfragenErinnern(t.db(), new Date(Date.now() + 31 * 60000));
  t.ok('30 Minuten eingestellt: nach 16 noch nicht, nach 31 schon', e.length === 0 && e2.length === 1 && e2[0].kind === 'Paul', [e, e2]);
  await t.gemeldet();

  // ── 5. Zurücknehmen, ersetzen ───────────────────────────────────────────────────────────────
  t.abschnitt('Zurücknehmen und beantworten');
  const offen = t.db().prepare("SELECT id FROM abholungen WHERE kind_id = ? AND datum = ?").get(paul.id, heute).id;
  r = await t.req('DELETE', `/api/abholungen/${offen}`, mama.token);
  t.ok('ein Elternteil nimmt die Anfrage zurück („hat sich erledigt") → 200', r.status === 200);
  g = await t.meldungAn('die Familie und die Betreuung erfahren es', ['bea', 'leitung', 'oma.helga', 'papa.sommer']);
  t.ok('… „Die Anfrage hat sich erledigt."', g.meldungen.every(m => /erledigt/.test(m.body)), g.meldungen[0]);
  await t.req('POST', '/api/abholungen/anfrage', papa.token, { kind_id: paul.id });
  await t.gemeldet();
  r = await t.req('POST', '/api/abholungen', mama.token, { kind_id: paul.id, wer: 'Herr Lenz (Nachbar)', uhrzeit: '14:00' });
  t.ok('eine feste Mitteilung der Eltern beantwortet die offene Anfrage (eine Zeile je Kind und Tag)', r.status === 201
    && JSON.stringify(t.db().prepare('SELECT status, wer FROM abholungen WHERE kind_id = ? AND datum = ?').all(paul.id, heute)) === JSON.stringify([{ status: 'fest', wer: 'Herr Lenz (Nachbar)' }]));
  await t.meldungAn('… alle mit „darf abholen" und die Betreuung erfahren es', ['bea', 'leitung', 'oma.helga', 'papa.sommer']);
  z = await zeileHeute('Paul');
  t.ok('Tagesübersicht: Herr Lenz holt ab — ohne Konto', z.abholung.offen === false && z.abholung.wer === 'Herr Lenz (Nachbar)' && !z.abholung.konto, z.abholung);

  t.abschnitt('Eine Bezugsperson sagt von sich aus Bescheid — aber nur für sich selbst');
  r = await t.req('POST', '/api/abholungen', oma.token, { kind_id: paul.id });
  t.ok('was für heute schon feststeht (Herr Lenz), wirft sie nicht um → 409 mit Erklärung', r.status === 409 && /Herr Lenz/.test(r.body.error)
    && t.db().prepare('SELECT wer FROM abholungen WHERE kind_id = ? AND datum = ?').get(paul.id, heute).wer === 'Herr Lenz (Nachbar)', r.body);
  r = await t.req('POST', '/api/abholungen', oma.token, { kind_id: paul.id, datum: morgen, wer: 'Irgendwer anders', uhrzeit: '13:00' });
  const morgenZeile = t.db().prepare('SELECT * FROM abholungen WHERE kind_id = ? AND datum = ?').get(paul.id, morgen);
  t.ok('„Ich hole morgen ab" → 201; eingetragen ist SIE, egal was im Feld stand', r.status === 201 && morgenZeile.wer === 'Helga Sommer (Oma)' && morgenZeile.status === 'fest' && morgenZeile.uebernommen_von === oma.id, morgenZeile);
  await t.meldungAn('… Eltern und Betreuung erfahren es', ['bea', 'leitung', 'mama.sommer', 'papa.sommer']);
  r = await t.req('POST', `/api/abholungen/${morgenZeile.id}/freigeben`, oma.token);
  t.ok('sie kann es auch wieder freigeben — dann ist es eine offene Frage an die anderen', r.status === 200 && t.db().prepare('SELECT status FROM abholungen WHERE id = ?').get(morgenZeile.id).status === 'offen');
  await t.gemeldet();
  r = await t.req('POST', '/api/abholungen', tante.token, { kind_id: paul.id, datum: morgen });
  t.ok('die Tante (ohne Haken) kann das nicht → 404', r.status === 404);

  // ── 6. Die Betreuung bittet ─────────────────────────────────────────────────────────────────
  t.abschnitt('Die Betreuung lässt abholen („Finn hat Fieber") — das kommt immer an');
  await t.req('PUT', '/api/push/prefs', wilma.token, { abholen: false });
  r = await t.req('POST', '/api/abholungen/anfrage', papa.token, { kind_id: emma.id, datum: morgen });
  await t.req('PUT', '/api/push/prefs', oma.token, { abholen: false });
  await t.gemeldet();
  r = await t.req('POST', '/api/abholungen/anfrage', mama.token, { kind_id: emma.id, datum: b.tagPlus(heute, 2) });
  g = await t.gemeldet();
  t.ok('Gegenprobe: Fragen ELTERN, gilt der Schalter „Abholen" — die Oma hat ihn aus und bekommt nichts', !g.an.includes('oma.helga') && g.an.includes('papa.sommer'), g.an);
  r = await t.req('POST', '/api/abholungen/anfrage', bea.token, { kind_id: finn.id, kommentar: 'Finn hat Fieber' });
  t.ok('Betreuerin bittet → 201, ein Zugang erreicht', r.status === 201 && r.body.empfaenger === 1, r.body);
  g = await t.meldungAn('die Mutter bekommt die Meldung TROTZ abgeschaltetem Schalter — das Team nicht (es weiß es ja)', ['wilma.winter']);
  t.ok('… dringend, mit Grund, „Die Betreuung bittet darum"', g.meldungen[0].dringend === true && /Fieber/.test(g.meldungen[0].body) && /Betreuung bittet/.test(g.meldungen[0].body) && /cat-abholen/.test(g.meldungen[0].icon), g.meldungen[0]);
  z = await zeileHeute('Finn');
  t.ok('Tagesübersicht: offen, von der Betreuung gefragt', z.abholung.offen === true && z.abholung.vom_team === true, z.abholung);
  t.ok('Zähler der Mutter: 1', (await zaehler(wilma.token)).abholen === 1);
  e = tag.abholanfragenErinnern(t.db(), new Date(Date.now() + 31 * 60000));
  t.ok('Erinnerung auch hier', e.some(x => x.kind === 'Finn'), e);
  g = await t.gemeldet();
  t.ok('… und auch die kommt trotz Schalter an', g.an.includes('wilma.winter'), g.an);
  const finnId = t.db().prepare('SELECT id FROM abholungen WHERE kind_id = ?').get(finn.id).id;
  r = await t.req('POST', `/api/abholungen/${finnId}/uebernehmen`, wilma.token, { uhrzeit: '11:15' });
  t.ok('die Mutter übernimmt', r.status === 200 && r.body.wer === 'Wilma Winter');
  await t.meldungAn('… die Betreuung erfährt es', ['bea', 'leitung']);
  r = await t.req('PUT', `/api/tag/${finn.id}`, bea.token, { jetzt: 'gebracht' });
  r = await t.req('PUT', `/api/tag/${finn.id}`, bea.token, { jetzt: 'abgeholt' });
  const anw = t.db().prepare('SELECT abgeholt_von FROM anwesenheit WHERE kind_id = ? AND datum = ?').get(finn.id, heute);
  t.ok('beim Tipp auf „abgeholt" steht gleich dabei, wer abgeholt hat', r.status === 200 && anw && anw.abgeholt_von === 'Wilma Winter', anw);

  r = await t.req('POST', '/api/abholungen/anfrage', t.leitung, { kind_id: lina.id, kommentar: 'Lina hat sich wehgetan' });
  t.ok('Familie ohne einen einzigen Zugang: eingetragen, aber 0 erreicht — die Oberfläche sagt dann „bitte anrufen"', r.status === 201 && r.body.empfaenger === 0, r.body);
  await t.meldungAn('… niemand bekommt eine Meldung', []);
  r = await t.req('DELETE', `/api/abholungen/${r.body.id}`, bea.token);
  t.ok('die Betreuung nimmt ihre Bitte zurück → 200', r.status === 200);

  // ── 7. Protokoll ────────────────────────────────────────────────────────────────────────────
  t.abschnitt('Protokoll');
  const prot = Object.fromEntries(t.db().prepare("SELECT action, COUNT(*) AS n FROM audit_logs WHERE action LIKE 'abholung_%' GROUP BY action").all().map(x => [x.action, x.n]));
  t.ok('anfragen, übernehmen, freigeben, mitteilen und zurücknehmen stehen im Protokoll',
    prot.abholung_angefragt === 8 && prot.abholung_uebernommen === 3 && prot.abholung_freigegeben === 2 && prot.abholung_gemeldet === 2 && prot.abholung_zurueckgenommen === 2, prot);
  const eine = t.db().prepare("SELECT username, details FROM audit_logs WHERE action = 'abholung_uebernommen' ORDER BY id LIMIT 1").get();
  t.ok('… mit Kind, Tag und Person', eine.username === 'oma.helga' && /Emma/.test(eine.details) && /Helga Sommer \(Oma\)/.test(eine.details), eine);

  await t.ende();
})();
