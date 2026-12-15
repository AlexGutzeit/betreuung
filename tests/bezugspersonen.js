// Bezugspersonen: Oma, Onkel, Freundin der Familie — mit oder ohne eigenen Zugang, je Person eigene Haken.
// Und: Ein Konto kann mehrere Verbindungen haben (Eltern der einen Familie, Bezugsperson einer anderen).
// Geprüft wird, was eine Bezugsperson je Haken sieht und darf — und dass sie von fremden Familien nichts erfährt.
//   node tests/bezugspersonen.js
(async () => {
  const t = await require('./hilfen/app')('bezugspersonen');
  const b = require('../betreuung');
  const { berlinHeute } = require('../zeit');
  const heute = berlinHeute();
  const monat = heute.slice(0, 7);

  const bea = await t.konto({ username: 'bea', name: 'Bea Betreuerin', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', [{ vorname: 'Emma', allergien: 'SOMMER-ALLERGIE', hinweise: 'SOMMER-HINWEIS', arzt: 'SOMMER-ARZT' }, { vorname: 'Paul' }],
    [{ username: 'mama.sommer', name: 'Maria Sommer' }, { username: 'papa.sommer', name: 'Peter Sommer' }]);
  const winter = await t.familie('Familie WINTER-GEHEIM', [{ vorname: 'Finn-GEHEIM', allergien: 'WINTER-ALLERGIE' }], [{ username: 'wilma.winter', name: 'Wilma Winter' }]);
  const [emma, paul] = sommer.kinder, finn = winter.kinder[0];
  const [mama, papa] = sommer.eltern, wilma = winter.eltern[0];
  const termin = (await t.req('POST', '/api/termine', t.leitung, { titel: 'Laternenfest', datum: b.tagPlus(heute, 20), zusage: true })).body.termin;
  const aushang = (await t.req('POST', '/api/bulletin', t.leitung, { title: 'Bitte bestätigen', bestaetigen: true })).body.entry;
  await t.req('POST', `/api/nachrichten/${winter.id}`, wilma.token, { text: 'WINTER-NACHRICHT' });
  await t.req('PUT', `/api/tagesnotizen/${emma.id}/${heute}`, t.leitung, { essen: 'gut', text: 'SOMMER-TAGESNOTIZ' });
  await t.req('POST', '/api/vorrat', t.leitung, { text: 'SOMMER-WINDELN', kind_ids: [emma.id] });
  await t.gemeldet();
  const GEHEIM = /WINTER|Finn-GEHEIM/;
  const text = (r) => (r.puffer ? r.puffer.toString('utf8') : JSON.stringify(r.body));
  const lesen = (token, pfad) => t.req('GET', pfad, token, null, true);
  const rechteSetzen = (id, rechte, mehr) => t.req('PUT', `/api/familien/bezugspersonen/${id}`, t.leitung, { rechte, ...(mehr || {}) });

  // ── 1. Ohne Zugang: nur ein Eintrag ─────────────────────────────────────────────────────────
  t.abschnitt('Bezugsperson ohne Zugang: steht bei der Familie, mehr nicht');
  let r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Helga Sommer', beziehung: 'Oma', telefon: '0171 1111111', abholen: true, notfall: true });
  t.ok('anlegen → 201, ohne Zugang', r.status === 201 && r.body.bezugsperson.konto === null, r.body);
  const oma = r.body.bezugsperson;
  t.ok('Vorgabe der Haken: Kalender und Aushänge an — Allergien sehen, melden, Nachrichten, Tagesnotiz aus',
    JSON.stringify(oma.rechte) === JSON.stringify({ abholen: true, kalender: true, aushang: true, gesundheit: false, melden: false, nachrichten: false, tagesnotiz: false }) && oma.gesundheit === false, oma);
  r = await t.req('GET', '/api/familien', t.leitung);
  const fam = (id) => r.body.familien.find(f => f.id === id);
  t.ok('die Familienliste des Teams führt sie auf', fam(sommer.id).bezugspersonen.length === 1 && fam(sommer.id).bezugspersonen[0].name === 'Helga Sommer' && fam(winter.id).bezugspersonen.length === 0, fam(sommer.id));

  // ── 2. Zugang anlegen ───────────────────────────────────────────────────────────────────────
  t.abschnitt('Zugang für die Bezugsperson');
  r = await t.req('POST', '/api/users', t.leitung, { username: 'niemand', name: 'Ohne Familie', role: 'eltern', password: t.PASSWORT });
  t.ok('ein Konto der Familienseite ganz ohne Verbindung lässt sich nicht anlegen → 400', r.status === 400, r.body);
  r = await t.req('POST', '/api/users', t.leitung, { username: 'niemand', name: 'Ohne Familie', role: 'eltern', password: t.PASSWORT, bezug_id: 99999 });
  t.ok('unbekannter Eintrag → 400', r.status === 400, r.body);
  r = await t.req('POST', '/api/users', t.leitung, { username: 'oma.helga', name: 'Helga Sommer', role: 'eltern', password: t.PASSWORT, bezug_id: oma.id });
  t.ok('Zugang zum Eintrag anlegen → 201, in keiner Familie Eltern', r.status === 201 && r.body.user.familie_id === null, r.body);
  t.ok('… mit genau einer Verbindung: Bezugsperson bei Familie Sommer',
    r.body.user.verbindungen.length === 1 && r.body.user.verbindungen[0].art === 'bezug' && r.body.user.verbindungen[0].familie_id === sommer.id && r.body.user.ohne_familie === false, r.body.user.verbindungen);
  const omaKonto = r.body.user;
  t.geraet(omaKonto.id, 'oma.helga');
  r = await t.req('POST', '/api/users', t.leitung, { username: 'oma.zwei', name: 'Zweite', role: 'eltern', password: t.PASSWORT, bezug_id: oma.id });
  t.ok('ein Eintrag bekommt nur EINEN Zugang → 400', r.status === 400, r.body);
  r = await t.req('POST', '/api/auth/login', null, { username: 'oma.helga', password: t.PASSWORT });
  t.ok('anmelden geht', r.status === 200, r.body);
  const omaT = r.body.token;
  t.ok('die Anmeldung sagt der Oberfläche: nirgends Eltern, eine Familie, welche Rechte',
    r.body.user.ist_eltern === false && r.body.user.familien === 1 && r.body.user.f_rechte.abholen === true && r.body.user.f_rechte.kalender === true
    && r.body.user.f_rechte.melden === false && r.body.user.f_rechte.nachrichten === false && r.body.user.f_rechte.tagesnotiz === false, r.body.user);

  // ── Kontaktdaten: jeder trägt seine eigenen in sein Profil ein ──────────────────────────────
  t.abschnitt('Die Bezugsperson trägt ihre Kontaktdaten selbst in ihr Profil ein');
  const eintrag = async (token) => (await t.req('GET', `/api/familien/${sommer.id}/bezugspersonen`, token)).body.bezugspersonen.find(x => x.id === oma.id);
  const inListe = async (token) => (await t.req('GET', '/api/kontakte', token)).body.eltern.find(k => k.name === 'Helga Sommer') || null;
  r = await t.req('PUT', '/api/kontakte/mein-profil', omaT, { telefon: '0171 5550001', telefon_zeigen: false, zeigen: false });
  t.ok('Telefon ins eigene Profil → 200', r.status === 200 && r.body.telefon === '0171 5550001', r.body);
  let e1 = await eintrag(t.leitung), e2 = await eintrag(mama.token);
  t.ok('die Betreuung sieht die selbst eingetragene Nummer in der Liste der Bezugspersonen — neben der, die die Familie eingetragen hat',
    e1.telefon_profil === '0171 5550001' && e1.telefon === '0171 1111111', e1);
  t.ok('die Eltern sehen sie erst mit ihrem Haken (bis dahin: was sie selbst eingetragen haben)', e2.telefon_profil === null && e2.telefon === '0171 1111111', e2);
  r = await t.req('GET', `/api/kinder/${emma.id}`, t.leitung);
  t.ok('auch im Steckbrief des Kindes steht sie fürs Team', r.body.kind.bezugspersonen[0].telefon_profil === '0171 5550001');
  let k1 = await inListe(wilma.token), k2 = await inListe(mama.token), k3 = await inListe(t.leitung);
  t.ok('Kontaktliste ohne Haken: Andere Familien finden sie nicht; die eigene Familie und das Team schon', k1 === null && !!k2 && !!k3, [k1, k2, k3]);
  t.ok('… das Team mit Nummer, die eigene Familie ohne', k3.telefon === '0171 5550001' && k2.telefon === null, [k3.telefon, k2.telefon]);
  r = await t.req('PUT', '/api/kontakte/mein-profil', omaT, { telefon: '0171 5550001', telefon_zeigen: true, zeigen: true });
  e2 = await eintrag(mama.token);
  t.ok('mit ihren Haken: Die Eltern sehen die Nummer', r.status === 200 && e2.telefon_profil === '0171 5550001', e2);
  k1 = await inListe(wilma.token); k2 = await inListe(mama.token);
  t.ok('… andere Familien finden SIE in der Kontaktliste — ohne die Familie und ohne die Vornamen der Kinder (die gibt nicht sie frei)',
    !!k1 && k1.bezugsperson === true && k1.telefon === '0171 5550001' && k1.familie === '' && k1.familie_id === null && k1.kinder.length === 0 && !/Emma|Paul|Sommer"/.test(JSON.stringify({ ...k1, name: '' })), k1);
  t.ok('Gegenprobe: Die eigene Familie sieht, wozu sie gehört', k2.familie === 'Familie Sommer' && k2.kinder.length === 2, k2);
  await t.req('PUT', '/api/kontakte/mein-profil', omaT, { telefon: '', zeigen: false });
  e1 = await eintrag(t.leitung);
  t.ok('löscht sie ihre Nummer wieder, gilt die der Familie', e1.telefon_profil === null && e1.telefon === '0171 1111111', e1);

  // ── 3. Was sie mit den Vorgabe-Haken sieht und darf ─────────────────────────────────────────
  t.abschnitt('Mit den Vorgabe-Haken: Kinder der Familie, Kalender, Aushänge — sonst nichts');
  r = await lesen(omaT, '/api/kinder');
  t.ok('sieht Emma und Paul, nicht Finn', r.status === 200 && r.body.kinder.length === 2 && r.body.kinder.every(k => k.familie_id === sommer.id && k.art === 'bezug'), r.body);
  t.ok('… ohne Allergien, Hinweise und Kinderarzt — die haben die Eltern für sie nicht freigegeben', !/SOMMER-ALLERGIE|SOMMER-HINWEIS|SOMMER-ARZT/.test(text(r)) && r.body.kinder[0].rechte.gesundheit === false);
  t.ok('… sieht die Eltern und sich selbst in der Liste der Bezugspersonen', r.body.kinder[0].eltern.length === 2 && r.body.kinder[0].bezugspersonen.length === 1);
  const LESBAR = ['/api/start', '/api/kinder', `/api/kinder/${emma.id}`, '/api/termine', `/api/termine/${termin.id}`, '/api/bulletin', '/api/documents', '/api/abholungen', '/api/badges',
    '/api/abwesenheiten', '/api/tagesnotizen', `/api/tagesnotizen?kind_id=${finn.id}`, '/api/nachrichten', '/api/vorrat', '/api/kontakte', '/api/auth/me', '/api/users/meine-stammdaten', '/api/users/meine-daten', '/api/push/prefs', '/api/avatare'];
  const gesammelt = [];
  for (const pfad of LESBAR) {
    r = await lesen(omaT, pfad);
    gesammelt.push(text(r));
    const fund = GEHEIM.exec(text(r));
    t.ok(`${pfad} → ${r.status}, nichts von der fremden Familie`, (r.status === 200 || r.status === 403) && !fund, r.status + (fund ? ` enthält „${fund[0]}"` : ''));
  }
  const alles = gesammelt.join('\n');
  t.ok('ohne die Haken: keine Tagesnotiz, keine Vorrats-Bitte in irgendeiner Antwort', !/SOMMER-TAGESNOTIZ|SOMMER-WINDELN/.test(alles));
  t.ok('ohne Freigabe der Eltern: Allergie, Hinweis und Kinderarzt in KEINER Antwort', !/SOMMER-ALLERGIE|SOMMER-HINWEIS|SOMMER-ARZT/.test(alles));
  r = await lesen(t.leitung, '/api/kinder');
  t.ok('Gegenprobe: Der Suchbegriff taugt — beim Team steht das Fremde drin', GEHEIM.test(text(r)));
  r = await lesen(mama.token, '/api/start');
  t.ok('Gegenprobe: Die Mutter sieht Tagesnotiz und Vorrats-Bitte', /SOMMER-TAGESNOTIZ/.test(text(r)) && /SOMMER-WINDELN/.test(text(r)));
  r = await lesen(mama.token, '/api/kinder');
  t.ok('Gegenprobe: … und Allergie, Hinweis, Kinderarzt ihres Kindes', /SOMMER-ALLERGIE/.test(text(r)) && /SOMMER-HINWEIS/.test(text(r)) && /SOMMER-ARZT/.test(text(r)));

  const ZU = [
    ['GET', `/api/kinder/${finn.id}`], ['PUT', `/api/kinder/${emma.id}`, { allergien: 'gehackt' }], ['DELETE', `/api/kinder/${emma.id}`],
    ['POST', '/api/abwesenheiten', { kind_id: emma.id, art: 'krank', von: heute, bis: heute }], ['POST', `/api/nachrichten/${sommer.id}`, { text: 'Hallo' }], ['GET', `/api/nachrichten/${sommer.id}`],
    ['GET', `/api/nachrichten/${winter.id}`], ['GET', `/api/nachweis?kind_id=${emma.id}&monat=${monat}`], ['GET', `/api/nachweis/pdf?kind_id=${emma.id}&monat=${monat}`],
    ['POST', `/api/termine/${termin.id}/zusage`, { antwort: 'ja' }], ['POST', `/api/termine/${termin.id}/beitraege`, { text: 'Kuchen' }],
    ['POST', `/api/bulletin/${aushang.id}/bestaetigen`], ['GET', '/api/familien'], ['GET', `/api/familien/${sommer.id}/bezugspersonen`],
    ['POST', `/api/familien/${sommer.id}/bezugspersonen`, { name: 'Freund' }], ['PUT', `/api/familien/bezugspersonen/${oma.id}`, { rechte: { nachrichten: true }, notfall: false }],
    ['DELETE', `/api/familien/bezugspersonen/${oma.id}`], ['POST', '/api/abholungen/anfrage', { kind_id: emma.id }], ['GET', '/api/tag'], ['GET', '/api/users'],
    ['POST', '/api/abholungen', { kind_id: finn.id, wer: 'ich' }],
  ];
  for (const [methode, pfad, body] of ZU) {
    r = await t.req(methode, pfad, omaT, body || null);
    t.ok(`${methode} ${pfad} → ${r.status}`, r.status === 403 || r.status === 404, JSON.stringify(r.body).slice(0, 160));
  }
  const zeile = t.db().prepare('SELECT * FROM bezugspersonen WHERE id = ?').get(oma.id);
  t.ok('Gegenprobe: An ihrem Eintrag hat sich nichts geändert (Rechte vergibt sie sich nicht selbst)', zeile.r_nachrichten === 0 && zeile.notfall === 1 && zeile.user_id === omaKonto.id, zeile);
  t.ok('Gegenprobe: keine Krankmeldung, keine Nachricht, keine Zusage, keine Bestätigung entstanden',
    t.db().prepare('SELECT COUNT(*) AS n FROM kind_abwesenheit').get().n === 0 && t.db().prepare('SELECT COUNT(*) AS n FROM nachrichten WHERE familie_id = ?').get(sommer.id).n === 0
    && t.db().prepare('SELECT COUNT(*) AS n FROM termin_zusagen').get().n === 0 && t.db().prepare('SELECT COUNT(*) AS n FROM bulletin_gelesen WHERE bestaetigt_am IS NOT NULL').get().n === 0);
  await t.gemeldet();

  // ── 4. Jeder Haken einzeln ──────────────────────────────────────────────────────────────────
  t.abschnitt('Jeder Haken wirkt sofort — mit derselben Anmeldung');
  // „Sieht Allergien und Hinweise" ist kein Recht vom Team, sondern eine Freigabe der Eltern (Alex, 15.12.2026: jeder für sich und sein Kind)
  const GESUND = /SOMMER-ALLERGIE|SOMMER-HINWEIS|SOMMER-ARZT/;
  const freigabe = () => t.db().prepare('SELECT gesundheit FROM bezugspersonen WHERE id = ?').get(oma.id).gesundheit;
  r = await rechteSetzen(oma.id, { gesundheit: true });
  t.ok('Allergien sehen: Die Leitung kann das NICHT anhaken (als Recht geschickt) — nichts geändert', r.status === 200 && r.body.unchanged === true && r.body.bezugsperson.gesundheit === false && freigabe() === 0, r.body);
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma.id}`, t.leitung, { gesundheit: true });
  t.ok('… auch nicht als Feld der Person', r.status === 200 && r.body.bezugsperson.gesundheit === false && r.body.bezugsperson.rechte.gesundheit === false && freigabe() === 0, r.body);
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma.id}`, t.admin, { gesundheit: true, rechte: { gesundheit: true } });
  t.ok('… und nicht der Admin', r.status === 200 && freigabe() === 0, r.body);
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma.id}`, omaT, { gesundheit: true });
  t.ok('die Bezugsperson selbst gibt sich nichts frei → 404', r.status === 404 && freigabe() === 0, r.body);
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma.id}`, wilma.token, { gesundheit: true });
  t.ok('Eltern einer ANDEREN Familie auch nicht → 404', r.status === 404 && freigabe() === 0, r.body);
  r = await lesen(omaT, `/api/kinder/${emma.id}`);
  t.ok('nach alledem sieht die Oma weiterhin keine Allergie', r.status === 200 && !GESUND.test(text(r)));
  await t.gemeldet();
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma.id}`, mama.token, { gesundheit: true });
  t.ok('die Mutter gibt frei → 200', r.status === 200 && r.body.bezugsperson.gesundheit === true && r.body.bezugsperson.rechte.gesundheit === true && freigabe() === 1, r.body);
  let prot = t.db().prepare("SELECT username, details FROM audit_logs WHERE action = 'bezugsperson_geaendert' ORDER BY id DESC LIMIT 1").get();
  t.ok('im Protokoll: wer freigegeben hat — ohne ein Wort aus dem Steckbrief', prot.username === 'mama.sommer' && /Helga Sommer — sieht jetzt Allergien und Hinweise/.test(prot.details) && !GESUND.test(prot.details), prot);
  let gm = await t.gemeldet();
  t.ok('das Team erfährt es (wie jede Änderung der Eltern an den Bezugspersonen)', gm.an.includes('leitung') && !gm.an.includes('helga.sommer') && gm.meldungen.every(m => !GESUND.test(JSON.stringify(m))), gm.an);
  r = await lesen(omaT, '/api/kinder');
  t.ok('jetzt sieht die Oma Allergien, Hinweise und Kinderarzt — mit derselben Anmeldung', r.status === 200 && /SOMMER-ALLERGIE/.test(text(r)) && /SOMMER-HINWEIS/.test(text(r)) && /SOMMER-ARZT/.test(text(r)) && r.body.kinder.length === 2);
  r = await lesen(omaT, `/api/kinder/${emma.id}`);
  t.ok('… auch am einzelnen Kind, weiterhin ohne Einwilligungen und nur lesend', r.status === 200 && /SOMMER-ALLERGIE/.test(text(r)) && r.body.kind.einwilligungen.length === 0 && r.body.kind.art === 'bezug');
  r = await t.req('PUT', `/api/kinder/${emma.id}`, omaT, { allergien: 'gehackt' });
  t.ok('… ändern darf sie daran nichts → 403', r.status === 403, r.body);
  r = await t.req('GET', '/api/auth/me', omaT);
  t.ok('/me meldet die Freigabe (die Oberfläche zeigt die Karte danach)', r.body.user.f_rechte.gesundheit === true, r.body.user.f_rechte);
  r = await lesen(omaT, '/api/users/meine-daten');
  t.ok('Datenauskunft der Oma: dass sie Allergien sehen darf — den Steckbrief des Kindes selbst nicht',
    r.status === 200 && r.body.als_bezugsperson.length === 1 && r.body.als_bezugsperson[0].sieht_allergien_und_hinweise === 1 && !GESUND.test(text(r)), r.body.als_bezugsperson);
  r = await lesen(mama.token, '/api/users/meine-daten');
  t.ok('Datenauskunft der Mutter: für wen sie freigegeben hat', r.status === 200 && r.body.bezugspersonen_der_familie.length === 1 && r.body.bezugspersonen_der_familie[0].sieht_allergien_und_hinweise === 1, r.body.bezugspersonen_der_familie);
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma.id}`, t.leitung, { notiz: 'nur dienstags', gesundheit: false, rechte: { gesundheit: false } });
  t.ok('ändert das Team etwas anderes, bleibt die Freigabe der Eltern stehen — zurücknehmen kann es sie auch nicht', r.status === 200 && r.body.bezugsperson.notiz === 'nur dienstags' && r.body.bezugsperson.gesundheit === true && freigabe() === 1, r.body);
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma.id}`, papa.token, { gesundheit: false });
  t.ok('der Vater nimmt die Freigabe zurück → 200', r.status === 200 && r.body.bezugsperson.gesundheit === false && freigabe() === 0, r.body);
  prot = t.db().prepare("SELECT username, details FROM audit_logs WHERE action = 'bezugsperson_geaendert' ORDER BY id DESC LIMIT 1").get();
  t.ok('… steht im Protokoll', prot.username === 'papa.sommer' && /sieht Allergien und Hinweise nicht mehr/.test(prot.details), prot);
  r = await lesen(omaT, '/api/kinder');
  t.ok('sofort: Steckbrief wieder ohne Allergien, Hinweise, Arzt', r.status === 200 && !GESUND.test(text(r)) && r.body.kinder.length === 2);
  r = await lesen(omaT, `/api/kinder/${emma.id}`);
  t.ok('… auch am einzelnen Kind', r.status === 200 && !GESUND.test(text(r)));
  r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Tante Test', gesundheit: true, rechte: { gesundheit: true } });
  t.ok('neu angelegt vom Team: nie freigegeben, was auch geschickt wird', r.status === 201 && r.body.bezugsperson.gesundheit === false && r.body.bezugsperson.rechte.gesundheit === false, r.body);
  await t.req('DELETE', `/api/familien/bezugspersonen/${r.body.bezugsperson.id}`, t.leitung);
  r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, mama.token, { name: 'Onkel Test', gesundheit: true });
  t.ok('neu angelegt von den Eltern: Die Freigabe können sie gleich mitgeben', r.status === 201 && r.body.bezugsperson.gesundheit === true, r.body);
  await t.req('DELETE', `/api/familien/bezugspersonen/${r.body.bezugsperson.id}`, mama.token);
  await t.gemeldet();

  await rechteSetzen(oma.id, { melden: true });
  r = await t.req('POST', '/api/abwesenheiten', omaT, { kind_id: emma.id, art: 'krank', von: heute, bis: heute, kommentar: 'Fieber' });
  t.ok('Melden an: Krankmeldung → 201', r.status === 201, r.body);
  await t.meldungAn('… geht an die Betreuung und an die Eltern (die sollen es wissen)', ['bea', 'leitung', 'mama.sommer', 'papa.sommer']);
  r = await t.req('POST', '/api/abwesenheiten', omaT, { kind_id: finn.id, art: 'krank', von: heute, bis: heute });
  t.ok('… für ein fremdes Kind bleibt es bei 404', r.status === 404);

  await rechteSetzen(oma.id, { nachrichten: true });
  r = await t.req('POST', `/api/nachrichten/${sommer.id}`, omaT, { text: 'Hallo von der Oma' });
  t.ok('Nachrichten an: schreiben → 201', r.status === 201, r.body);
  await t.meldungAn('… an die Betreuung und die Eltern im Faden', ['bea', 'leitung', 'mama.sommer', 'papa.sommer']);
  r = await t.req('GET', '/api/nachrichten', omaT);
  t.ok('… genau ein Faden (Familie Sommer)', r.body.faeden.length === 1 && r.body.faeden[0].familie_id === sommer.id, r.body);
  r = await t.req('GET', `/api/nachrichten/${winter.id}`, omaT);
  t.ok('… der Faden der fremden Familie bleibt zu', r.status === 403 || r.status === 404);

  await rechteSetzen(oma.id, { tagesnotiz: true });
  r = await lesen(omaT, '/api/tagesnotizen');
  t.ok('Tagesnotiz an: sieht die Tagesnotiz', r.status === 200 && /SOMMER-TAGESNOTIZ/.test(text(r)));
  r = await lesen(omaT, `/api/nachweis?kind_id=${emma.id}&monat=${monat}`);
  t.ok('… und den Stundennachweis', r.status === 200);
  r = await lesen(omaT, '/api/vorrat');
  t.ok('… die Vorrats-Bitten bleiben Sache der Eltern', !/SOMMER-WINDELN/.test(text(r)), r.status);

  await rechteSetzen(oma.id, { kalender: false });
  r = await t.req('GET', '/api/termine', omaT);
  t.ok('Kalender aus: Termine → 403', r.status === 403);
  await rechteSetzen(oma.id, { aushang: false });
  r = await t.req('GET', '/api/bulletin', omaT);
  const dok = await t.req('GET', '/api/documents', omaT);
  t.ok('Aushänge aus: Brett und Dokumente → 403', r.status === 403 && dok.status === 403, [r.status, dok.status]);
  r = await t.req('GET', '/api/auth/me', omaT);
  t.ok('/me meldet die neuen Rechte (die Oberfläche richtet das Menü danach)',
    r.body.user.f_rechte.kalender === false && r.body.user.f_rechte.aushang === false && r.body.user.f_rechte.melden === true && r.body.user.f_rechte.tagesnotiz === true, r.body.user.f_rechte);
  r = await t.req('GET', '/api/badges', omaT);
  t.ok('Zähler: nichts von Aushängen oder Terminen, die sie nicht sehen darf', r.status === 200 && r.body.bulletin === 0 && r.body.bestaetigen === 0, r.body);
  await rechteSetzen(oma.id, { kalender: true, aushang: true, gesundheit: true, melden: false, nachrichten: false, tagesnotiz: false });
  await t.gemeldet();

  // ── 5. Ein Konto, zwei Verbindungen ─────────────────────────────────────────────────────────
  t.abschnitt('Ein Konto, mehrere Verbindungen: Mutter von Finn und Bezugsperson bei Familie Sommer');
  r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { beziehung: 'Freundin', konto_id: wilma.id, rechte: { gesundheit: false } });
  t.ok('vorhandenes Elternkonto verbinden → 201, der Name kommt vom Konto', r.status === 201 && r.body.bezugsperson.name === 'Wilma Winter' && r.body.bezugsperson.konto && r.body.bezugsperson.konto.id === wilma.id, r.body);
  const freundin = r.body.bezugsperson;
  r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Wilma nochmal', konto_id: wilma.id });
  t.ok('dasselbe Konto ein zweites Mal → 400', r.status === 400, r.body);
  r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Maria', konto_id: mama.id });
  t.ok('wer in der Familie schon Eltern ist, wird dort nicht Bezugsperson → 400', r.status === 400, r.body);
  r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Bea', konto_id: bea.id });
  t.ok('ein Teamkonto lässt sich nicht verbinden → 400', r.status === 400, r.body);
  r = await t.req('POST', `/api/familien/${winter.id}/bezugspersonen`, wilma.token, { name: 'Peter Sommer', konto_id: papa.id, rechte: { nachrichten: true, tagesnotiz: true } });
  t.ok('Eltern tragen jemanden ein — einen Zugang verbinden und Rechte vergeben kann aber nur das Team',
    r.status === 201 && r.body.bezugsperson.konto === null && r.body.bezugsperson.rechte.nachrichten === false && r.body.bezugsperson.rechte.tagesnotiz === false, r.body);
  const peterEintrag = r.body.bezugsperson;
  r = await t.req('GET', '/api/kinder', papa.token);
  t.ok('Gegenprobe: Der Vater der Familie Sommer sieht deshalb NICHT das Kind der Familie Winter', r.body.kinder.length === 2 && !GEHEIM.test(JSON.stringify(r.body)));
  await t.req('DELETE', `/api/familien/bezugspersonen/${peterEintrag.id}`, wilma.token);
  await t.gemeldet();

  r = await t.req('GET', '/api/auth/me', wilma.token);
  t.ok('/me: Eltern (in einer Familie), zwei Familien', r.body.user.ist_eltern === true && r.body.user.familien === 2, r.body.user);
  r = await lesen(wilma.token, '/api/kinder');
  const kinder = r.body.kinder;
  t.ok('sieht drei Kinder: das eigene als Eltern, zwei als Bezugsperson',
    kinder.length === 3 && kinder.find(k => k.id === finn.id).art === 'eltern' && kinder.filter(k => k.art === 'bezug').length === 2, kinder.map(k => [k.vorname, k.art]));
  t.ok('… die Allergie des eigenen Kindes ja, die des anderen nein (Haken aus)', /WINTER-ALLERGIE/.test(text(r)) && !/SOMMER-ALLERGIE/.test(text(r)));
  r = await t.req('PUT', `/api/kinder/${finn.id}`, wilma.token, { allergien: 'WINTER-ALLERGIE, Nüsse' });
  t.ok('den Steckbrief des eigenen Kindes pflegt sie', r.status === 200);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, wilma.token, { allergien: 'gehackt' });
  t.ok('… den des anderen nicht → 403', r.status === 403);
  r = await t.req('POST', '/api/abwesenheiten', wilma.token, { kind_id: finn.id, art: 'urlaub', von: b.tagPlus(heute, 30), bis: b.tagPlus(heute, 32) });
  t.ok('meldet das eigene Kind ab → 201', r.status === 201);
  r = await t.req('POST', '/api/abwesenheiten', wilma.token, { kind_id: paul.id, art: 'krank', von: heute, bis: heute });
  t.ok('… das andere nicht (kein Haken „melden") → 404', r.status === 404);
  r = await t.req('GET', '/api/nachrichten', wilma.token);
  t.ok('Nachrichten: nur der Faden der eigenen Familie', r.body.faeden.length === 1 && r.body.faeden[0].familie_id === winter.id, r.body.faeden);
  r = await t.req('POST', `/api/termine/${termin.id}/zusage`, wilma.token, { antwort: 'ja', personen: 2 });
  t.ok('Zusage zum Fest → gilt für die Familie, in der sie Eltern ist', r.status === 200 && t.db().prepare('SELECT familie_id FROM termin_zusagen').get().familie_id === winter.id, r.body);
  r = await t.req('POST', `/api/bulletin/${aushang.id}/bestaetigen`, wilma.token);
  t.ok('Aushang bestätigen → 200', r.status === 200, r.body);
  r = await t.req('GET', '/api/bulletin', t.leitung);
  const stand = r.body.entries.find(e => e.id === aushang.id).lesestand;
  t.ok('… beim Team zählt das für Familie Winter, nicht für Familie Sommer', stand.bestaetigt === 1 && stand.offen.length === 1 && stand.offen[0] === 'Familie Sommer', stand);
  r = await t.req('GET', '/api/start', wilma.token);
  t.ok('Startseite: alle drei Kinder, je mit Familie und Art', r.body.kinder.length === 3 && r.body.ist_eltern === true
    && r.body.kinder.find(k => k.id === emma.id).familie === 'Familie Sommer' && r.body.kinder.find(k => k.id === emma.id).art === 'bezug', r.body.kinder.map(k => [k.vorname, k.familie, k.art]));
  r = await t.req('GET', '/api/users/meine-stammdaten', wilma.token);
  t.ok('„Mein Konto" nennt beide Verbindungen', r.body.verbindungen.length === 2 && r.body.verbindungen.some(v => v.art === 'eltern') && r.body.verbindungen.some(v => v.art === 'bezug'), r.body.verbindungen);
  r = await t.req('GET', '/api/users', t.leitung);
  const wz = r.body.users.find(u => u.id === wilma.id);
  t.ok('die Kontenliste des Teams auch', wz.verbindungen.length === 2 && wz.verbindungen.find(v => v.art === 'bezug').bezug_id === freundin.id, wz.verbindungen);
  await t.gemeldet();

  // ── 6. Familienwechsel ──────────────────────────────────────────────────────────────────────
  t.abschnitt('Elternkonto wechselt die Familie: Was es für die alte bestätigt hat, wandert nicht mit');
  await t.req('POST', `/api/bulletin/${aushang.id}/bestaetigen`, papa.token);
  r = await t.req('GET', '/api/bulletin', t.leitung);
  t.ok('Vorher: beide Familien haben bestätigt', r.body.entries.find(e => e.id === aushang.id).lesestand.bestaetigt === 2);
  const berg = await t.familie('Familie Berg', [{ vorname: 'Lina' }], []);
  r = await t.req('PUT', `/api/users/${papa.id}`, t.leitung, { familie_id: berg.id });
  t.ok('die Leitung teilt den Vater Familie Berg zu → 200', r.status === 200, r.body);
  r = await t.req('GET', '/api/bulletin', t.leitung);
  const stand2 = r.body.entries.find(e => e.id === aushang.id).lesestand;
  t.ok('Familie Berg gilt NICHT als „hat bestätigt" — Familie Sommer auch nicht mehr (es war seine Bestätigung)', stand2.bestaetigt === 1 && stand2.offen.includes('Familie Berg') && stand2.offen.includes('Familie Sommer'), stand2);
  r = await t.req('GET', '/api/kinder', papa.token);
  t.ok('er sieht jetzt Lina, nicht mehr Emma und Paul', r.body.kinder.length === 1 && r.body.kinder[0].vorname === 'Lina', r.body.kinder.map(k => k.vorname));
  await t.req('PUT', `/api/users/${papa.id}`, t.leitung, { familie_id: sommer.id });
  await t.gemeldet();

  // ── 7. Verbindung lösen, Konto ruht ─────────────────────────────────────────────────────────
  t.abschnitt('Verbindung weg: Das Konto bleibt, ruht aber, bis es wieder zu einer Familie gehört');
  r = await t.req('DELETE', `/api/familien/bezugspersonen/${oma.id}`, mama.token);
  t.ok('die Eltern entfernen die Oma (auch mit Zugang) → 200', r.status === 200, r.body);
  await t.meldungAn('… die Betreuung erfährt es', ['bea', 'leitung']);
  r = await t.req('GET', '/api/kinder', omaT);
  t.ok('ihre laufende Anmeldung endet sofort (401, Konto ruht)', r.status === 401 && r.body.code === 'KONTO_AUSGESTELLT', r.body);
  r = await t.req('POST', '/api/auth/login', null, { username: 'oma.helga', password: t.PASSWORT });
  t.ok('neu anmelden geht nicht (403)', r.status === 403, r.body);
  r = await t.req('GET', '/api/users', t.leitung);
  t.ok('das Konto steht beim Team als „ohne Familie"', r.body.users.find(u => u.id === omaKonto.id).ohne_familie === true);
  r = await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { beziehung: 'Oma', konto_id: omaKonto.id, abholen: true, notfall: true });
  t.ok('die Leitung verbindet es wieder → 201', r.status === 201, r.body);
  const oma2 = r.body.bezugsperson;
  r = await t.req('POST', '/api/auth/login', null, { username: 'oma.helga', password: t.PASSWORT });
  t.ok('… dann geht die Anmeldung wieder, mit demselben Passwort', r.status === 200, r.body);
  const omaT2 = r.body.token;
  r = await t.req('PUT', `/api/familien/bezugspersonen/${oma2.id}`, t.leitung, { konto_id: null });
  t.ok('Zugang lösen (Eintrag bleibt) → 200', r.status === 200 && r.body.bezugsperson.konto === null && r.body.bezugsperson.abholen === true, r.body);
  r = await t.req('GET', '/api/kinder', omaT2);
  t.ok('… das Konto ruht wieder', r.status === 401);
  await t.req('PUT', `/api/familien/bezugspersonen/${oma2.id}`, t.leitung, { konto_id: omaKonto.id });

  t.abschnitt('Familie im Papierkorb und endgültig gelöscht');
  await t.req('DELETE', `/api/familien/${sommer.id}`, t.leitung);
  r = await t.req('GET', '/api/kinder', omaT2);
  t.ok('Familie im Papierkorb: Die Oma (nur dort verbunden) ruht', r.status === 401, r.status);
  r = await t.req('GET', '/api/kinder', wilma.token);
  t.ok('… die Freundin (Eltern einer anderen Familie) bleibt angemeldet und sieht nur noch ihr eigenes Kind', r.status === 200 && r.body.kinder.length === 1 && r.body.kinder[0].id === finn.id, r.body);
  await t.req('POST', `/api/papierkorb/familie/${sommer.id}/wiederherstellen`, t.leitung);
  r = await t.req('GET', '/api/kinder', wilma.token);
  t.ok('wiederhergestellt: Die Verbindung ist wieder da', r.body.kinder.length === 3);
  r = await t.req('POST', '/api/auth/login', null, { username: 'oma.helga', password: t.PASSWORT });
  t.ok('… auch die Oma kann sich wieder anmelden', r.status === 200);

  await t.req('DELETE', `/api/familien/${sommer.id}`, t.leitung);
  r = await t.req('GET', `/api/papierkorb/familie/${sommer.id}/vorschau`, t.admin);
  t.ok('Vorschau: zwei Bezugspersonen-Einträge gehen mit; drei Zugänge stehen danach ohne Familie da (Eltern und Oma — die Freundin hat ja noch ihre eigene)',
    r.body.geht.bezugspersonen === 2 && r.body.zugaenge_bleiben === 3, r.body);
  r = await t.req('DELETE', `/api/papierkorb/familie/${sommer.id}`, t.admin);
  t.ok('endgültig löschen → 200', r.status === 200, r.body);
  const db = t.db();
  t.ok('alle vier Konten gibt es noch', db.prepare("SELECT COUNT(*) AS n FROM users WHERE username IN ('mama.sommer', 'papa.sommer', 'oma.helga', 'wilma.winter')").get().n === 4);
  t.ok('die Einträge der Familie sind weg — die der anderen stehen', db.prepare('SELECT COUNT(*) AS n FROM bezugspersonen WHERE familie_id = ?').get(sommer.id).n === 0);
  r = await t.req('GET', '/api/users', t.leitung);
  const ohne = r.body.users.filter(u => u.ohne_familie).map(u => u.username).sort();
  t.ok('ohne Familie: Mutter, Vater und Oma — die Freundin nicht', JSON.stringify(ohne) === JSON.stringify(['mama.sommer', 'oma.helga', 'papa.sommer']), ohne);
  r = await t.req('GET', '/api/kinder', wilma.token);
  t.ok('die Freundin sieht wieder nur ihr Kind — angemeldet geblieben', r.status === 200 && r.body.kinder.length === 1);
  r = await t.req('POST', `/api/familien/${winter.id}/bezugspersonen`, t.leitung, { beziehung: 'Patin', konto_id: mama.id });
  t.ok('ein Zugang ohne Familie lässt sich als Bezugsperson neu verbinden', r.status === 201, r.body);
  const patin = r.body.bezugsperson;
  r = await t.req('POST', '/api/auth/login', null, { username: 'mama.sommer', password: t.PASSWORT });
  t.ok('… und meldet sich an: nirgends mehr Eltern, eine Familie', r.status === 200 && r.body.user.ist_eltern === false && r.body.user.familien === 1, r.body);

  t.abschnitt('Konto löschen: Der Eintrag der Bezugsperson bleibt (sie darf weiter abholen)');
  r = await t.req('DELETE', `/api/users/${mama.id}`, t.leitung);
  t.ok('Konto löschen → 200', r.status === 200, r.body);
  const rest = db.prepare('SELECT name, user_id, abholen FROM bezugspersonen WHERE id = ?').get(patin.id);
  t.ok('der Eintrag steht noch — ohne Zugang', !!rest && rest.user_id === null && rest.name === 'Maria Sommer', rest);
  t.ok('Aufräumer findet nichts Liegengebliebenes', require('../reste').aufraeumen(db, 'Test').length === 0);

  await t.ende();
})();
