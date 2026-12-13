// Familien, Kinder und Steckbrief: anlegen, ändern, Papierkorb — und was Eltern am Steckbrief dürfen.
//   node tests/familien-kinder.js
(async () => {
  const t = await require('./hilfen/app')('familien-kinder');
  const betreuer = await t.konto({ username: 'bea', name: 'Bea Betreuerin', role: 'betreuer' });
  const pflegerin = await t.konto({ username: 'pia', name: 'Pia Pflegerin', role: 'betreuer', can_kinder: true });

  t.abschnitt('Familie anlegen');
  let r = await t.req('POST', '/api/familien', t.leitung, { name: 'Familie Sommer', notiz: 'zahlt bar' });
  t.ok('Leitung legt Familie an → 201', r.status === 201 && r.body.familie.name === 'Familie Sommer', r.status);
  const fid = r.body.familie.id;
  r = await t.req('POST', '/api/familien', t.leitung, { name: '   ' });
  t.ok('ohne Namen → 400', r.status === 400);
  r = await t.req('POST', '/api/familien', betreuer.token, { name: 'Familie X' });
  t.ok('Betreuer ohne Recht → 403', r.status === 403);
  r = await t.req('POST', '/api/familien', pflegerin.token, { name: 'Familie Winter' });
  t.ok('Betreuer MIT Recht „Familien" → 201', r.status === 201);
  const fid2 = r.body.familie.id;
  r = await t.req('GET', '/api/familien', betreuer.token);
  t.ok('Betreuer ohne Recht darf die Liste LESEN', r.status === 200 && r.body.familien.length === 2);

  t.abschnitt('Kind anlegen');
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: fid, vorname: 'Emma', nachname: 'Sommer', geburtsdatum: '2024-03-14',
    betreuung_von: '2026-09-01', zeiten: { 1: ['08:00', '15:00'], 2: ['08:00', '15:00'], 3: ['08:00', '12:00'] }, allergien: 'Erdnüsse' });
  t.ok('Kind mit Zeiten → 201', r.status === 201 && r.body.kind.zeiten['3'][1] === '12:00', r.body);
  const emma = r.body.kind;
  t.ok('Alter wird berechnet', emma.alter === 2, emma.alter);
  t.ok('Name zusammengesetzt', emma.name === 'Emma Sommer');
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: fid, vorname: '' });
  t.ok('ohne Vornamen → 400', r.status === 400);
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: 9999, vorname: 'Niemand' });
  t.ok('unbekannte Familie → 400', r.status === 400);
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: fid, vorname: 'Zukunft', geburtsdatum: '2999-01-01' });
  t.ok('Geburtsdatum in der Zukunft → 400', r.status === 400);
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: fid, vorname: 'Paul', zeiten: { 1: ['15:00', '08:00'] } });
  t.ok('Zeiten: Ende vor Beginn → 400 mit Wochentag', r.status === 400 && /Montag/.test(r.body.error), r.body);
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: fid, vorname: 'Paul', betreuung_von: '2026-09-01', betreuung_bis: '2026-08-01' });
  t.ok('letzter Betreuungstag vor dem ersten → 400', r.status === 400);
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: fid, vorname: 'Paul' });
  const paul = r.body.kind;
  t.ok('Kind ohne Zeiten → 201, Zeiten leer', r.status === 201 && Object.keys(paul.zeiten).length === 0);

  t.abschnitt('Einwilligungen kommen nur aus der Liste der Einstellungen');
  r = await t.req('PUT', `/api/kinder/${emma.id}`, t.leitung, { einwilligungen: ['Sonnencreme auftragen', 'Erfunden'] });
  t.ok('unbekannter Text wird verworfen', r.status === 200 && JSON.stringify(r.body.kind.einwilligungen) === '["Sonnencreme auftragen"]', r.body.kind && r.body.kind.einwilligungen);
  await t.req('PUT', '/api/settings', t.leitung, { einwilligungen_liste: 'Zecken entfernen' });
  r = await t.req('PUT', `/api/kinder/${emma.id}`, t.leitung, { einwilligungen: ['Sonnencreme auftragen', 'Zecken entfernen'] });
  t.ok('bereits erteilte bleibt, auch wenn sie aus der Liste gestrichen wurde', r.body.kind.einwilligungen.length === 2, r.body.kind.einwilligungen);

  t.abschnitt('Eltern und der Steckbrief');
  const sommer = await t.konto({ username: 'mama.sommer', name: 'Maria Sommer', role: 'eltern', familie_id: fid });
  const winter = await t.konto({ username: 'papa.winter', name: 'Wim Winter', role: 'eltern', familie_id: fid2 });
  await t.gemeldet();
  r = await t.req('GET', '/api/kinder', sommer.token);
  t.ok('Eltern sehen ihre Kinder', r.status === 200 && r.body.kinder.length === 2 && r.body.kinder.every(k => k.familie_id === fid));
  r = await t.req('GET', '/api/kinder', winter.token);
  t.ok('andere Familie sieht KEIN Kind', r.status === 200 && r.body.kinder.length === 0);
  r = await t.req('GET', `/api/kinder/${emma.id}`, winter.token);
  t.ok('fremdes Kind einzeln → 404', r.status === 404);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, winter.token, { allergien: 'gehackt' });
  t.ok('fremdes Kind ändern → 404', r.status === 404);
  r = await t.req('GET', '/api/familien', sommer.token);
  t.ok('Eltern bekommen die Familienliste nicht → 403', r.status === 403);

  r = await t.req('PUT', `/api/kinder/${emma.id}`, sommer.token, { allergien: 'Erdnüsse, Kuhmilch', vorname: 'Umbenannt', betreuung_bis: '2026-12-31', zeiten: {} });
  t.ok('Eltern ändern Allergien → 200', r.status === 200 && r.body.kind.allergien === 'Erdnüsse, Kuhmilch');
  t.ok('… aber NICHT Name, Betreuungsende oder Zeiten', r.body.kind.vorname === 'Emma' && r.body.kind.betreuung_bis === null && Object.keys(r.body.kind.zeiten).length === 3, r.body.kind);
  let g = await t.meldungAn('Steckbrief von Eltern geändert: Meldung an die Betreuung (nicht an den Admin)', ['bea', 'leitung', 'pia']);
  t.ok('Meldung nennt das Kind, aber nicht den Inhalt', /Emma/.test(g.meldungen[0].title) && !/Kuhmilch/.test(JSON.stringify(g.meldungen)), g.meldungen[0]);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, sommer.token, { allergien: 'Erdnüsse, Kuhmilch' });
  t.ok('unverändert speichern → unchanged', r.body.unchanged === true);
  await t.meldungAn('… und löst keine Meldung aus', []);
  const audit = t.db().prepare("SELECT details FROM audit_logs WHERE action = 'kind_geaendert' ORDER BY id DESC LIMIT 1").get();
  t.ok('Protokoll: „Allergien geändert" ohne Inhalt', /Allergien geändert/.test(audit.details) && !/Kuhmilch/.test(audit.details), audit.details);

  t.abschnitt('Kontakte (Abholberechtigte, Notfall)');
  r = await t.req('PUT', `/api/kinder/${emma.id}/kontakte`, sommer.token, { kontakte: [
    { name: 'Oma Helga', beziehung: 'Oma', telefon: '0171 2345678', abholberechtigt: true, notfall: true },
    { name: 'Tante Rita', beziehung: 'Tante', abholberechtigt: false }] });
  t.ok('Eltern pflegen Kontakte → 200', r.status === 200 && r.body.kind.kontakte.length === 2, r.body);
  await t.meldungAn('Kontakte geändert: Meldung an die Betreuung', ['bea', 'leitung', 'pia']);
  r = await t.req('PUT', `/api/kinder/${emma.id}/kontakte`, sommer.token, { kontakte: [{ name: '' }] });
  t.ok('Kontakt ohne Namen → 400', r.status === 400);
  r = await t.req('PUT', `/api/kinder/${emma.id}/kontakte`, winter.token, { kontakte: [] });
  t.ok('fremde Familie → 404', r.status === 404);
  r = await t.req('PUT', `/api/kinder/${emma.id}/kontakte`, betreuer.token, { kontakte: [] });
  t.ok('Betreuer ohne Recht → 403', r.status === 403);
  const kontaktAudit = t.db().prepare("SELECT details FROM audit_logs WHERE action = 'kind_kontakte' ORDER BY id DESC LIMIT 1").get();
  t.ok('Protokoll nennt die Abholberechtigten, keine Telefonnummer', /Oma Helga/.test(kontaktAudit.details) && !/0171/.test(kontaktAudit.details), kontaktAudit.details);

  t.abschnitt('Papierkorb: Kind');
  r = await t.req('DELETE', `/api/kinder/${paul.id}`, betreuer.token);
  t.ok('Betreuer ohne Recht löscht nicht → 403', r.status === 403);
  r = await t.req('DELETE', `/api/kinder/${paul.id}`, t.leitung);
  t.ok('Leitung legt Kind in den Papierkorb', r.status === 200);
  r = await t.req('GET', '/api/kinder', sommer.token);
  t.ok('Kind ist aus der Liste der Eltern verschwunden', r.body.kinder.length === 1);
  r = await t.req('GET', '/api/papierkorb', t.leitung);
  t.ok('… und steht im Papierkorb', r.body.kinder.some(k => k.id === paul.id), r.body.kinder);
  r = await t.req('GET', '/api/papierkorb', betreuer.token);
  t.ok('Papierkorb nur für Leitung/Admin → 403', r.status === 403);
  r = await t.req('POST', `/api/papierkorb/kind/${paul.id}/wiederherstellen`, t.leitung);
  t.ok('wiederherstellen → 200', r.status === 200);
  r = await t.req('GET', '/api/kinder', sommer.token);
  t.ok('Kind ist wieder da', r.body.kinder.length === 2);

  t.abschnitt('Papierkorb: Familie — Kinder weg, Elternkonten ruhen');
  r = await t.req('DELETE', `/api/familien/${fid}`, t.leitung);
  t.ok('Familie in den Papierkorb', r.status === 200);
  r = await t.req('GET', '/api/kinder', sommer.token);
  t.ok('laufende Anmeldung der Eltern endet (401, Konto ruht)', r.status === 401 && r.body.code === 'KONTO_AUSGESTELLT', r.body);
  r = await t.req('POST', '/api/auth/login', null, { username: 'mama.sommer', password: t.PASSWORT });
  t.ok('neue Anmeldung wird abgewiesen (403)', r.status === 403);
  r = await t.req('GET', '/api/kinder', t.leitung);
  t.ok('Kinder der Familie fehlen in der Liste des Teams', !r.body.kinder.some(k => k.familie_id === fid));
  r = await t.req('POST', `/api/papierkorb/kind/${emma.id}/wiederherstellen`, t.leitung);
  t.ok('ein Kind dieser Familie liegt nicht EINZELN im Papierkorb → 404', r.status === 404);
  r = await t.req('POST', `/api/papierkorb/familie/${fid}/wiederherstellen`, t.leitung);
  t.ok('Familie wiederherstellen → 200', r.status === 200);
  r = await t.req('POST', '/api/auth/login', null, { username: 'mama.sommer', password: t.PASSWORT });
  t.ok('Eltern können sich wieder anmelden — mit demselben Passwort', r.status === 200);
  r = await t.req('GET', '/api/kinder', r.body.token);
  t.ok('… und sehen ihre Kinder wieder', r.body.kinder.length === 2);

  t.abschnitt('Endgültig löschen: nur Admin, nur aus dem Papierkorb');
  r = await t.req('DELETE', `/api/papierkorb/familie/${fid}`, t.admin);
  t.ok('Familie, die NICHT im Papierkorb liegt → 404', r.status === 404);
  await t.req('PUT', `/api/tag/${emma.id}`, t.leitung, { gebracht: '08:00', abgeholt: '15:00' });
  await t.req('POST', `/api/nachrichten/${fid}`, t.leitung, { text: 'Hallo Familie Sommer' });
  await t.req('DELETE', `/api/familien/${fid}`, t.leitung);
  r = await t.req('DELETE', `/api/papierkorb/familie/${fid}`, t.leitung);
  t.ok('Leitung darf nicht endgültig löschen → 403', r.status === 403);
  r = await t.req('GET', `/api/papierkorb/familie/${fid}/vorschau`, t.admin);
  t.ok('Vorschau zählt, was mitgeht', r.status === 200 && r.body.geht.kinder === 2 && r.body.geht.konten === 1 && r.body.geht.nachrichten === 1 && r.body.geht.anwesenheit === 1, r.body);
  r = await t.req('DELETE', `/api/papierkorb/familie/${fid}`, t.admin);
  t.ok('Admin löscht endgültig → 200', r.status === 200, r.body);
  const db = t.db();
  const rest = (sql, ...p) => db.prepare(sql).get(...p).n;
  t.ok('Kinder weg', rest('SELECT COUNT(*) AS n FROM kinder WHERE familie_id = ?', fid) === 0);
  t.ok('Kontakte, Anwesenheit weg', rest('SELECT COUNT(*) AS n FROM kind_kontakte WHERE kind_id = ?', emma.id) === 0 && rest('SELECT COUNT(*) AS n FROM anwesenheit WHERE kind_id = ?', emma.id) === 0);
  t.ok('Nachrichten-Faden weg', rest('SELECT COUNT(*) AS n FROM nachrichten WHERE familie_id = ?', fid) === 0);
  t.ok('Elternkonto weg (samt Push-Gerät)', rest("SELECT COUNT(*) AS n FROM users WHERE username = 'mama.sommer'") === 0 && rest("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = 'sub://mama.sommer'") === 0);
  t.ok('die andere Familie ist unberührt', rest('SELECT COUNT(*) AS n FROM familien WHERE id = ?', fid2) === 1 && rest("SELECT COUNT(*) AS n FROM users WHERE username = 'papa.winter'") === 1);
  t.ok('Aufräumer findet danach nichts Liegengebliebenes', require('../reste').aufraeumen(db, 'Test').length === 0);

  await t.ende();
})();
