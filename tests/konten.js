// Konten: wer wen anlegen, ändern, sperren und löschen darf — Team und Eltern.
//   node tests/konten.js
(async () => {
  const t = await require('./hilfen/app')('konten');
  const PW = t.PASSWORT;
  const fam = (await t.req('POST', '/api/familien', t.leitung, { name: 'Familie Sommer' })).body.familie;
  const fam2 = (await t.req('POST', '/api/familien', t.leitung, { name: 'Familie Winter' })).body.familie;

  t.abschnitt('Anlegen');
  let r = await t.req('POST', '/api/users', t.leitung, { username: 'bea', name: 'Bea', role: 'betreuer', password: PW, can_bulletin: true, can_kinder: true });
  t.ok('Leitung legt Betreuerin mit Rechten an', r.status === 201 && r.body.user.can_bulletin === true && r.body.user.can_termine === false, r.body);
  const bea = { id: r.body.user.id, token: await t.login('bea') };
  r = await t.req('POST', '/api/users', t.leitung, { username: 'zweite', name: 'Zweite Leitung', role: 'leitung', password: PW, can_bulletin: true });
  t.ok('Leitung legt Leitung an; Einzelrechte werden dort nicht gespeichert', r.status === 201 && r.body.user.can_bulletin === false);
  r = await t.req('POST', '/api/users', t.leitung, { username: 'root2', name: 'Zweiter Admin', role: 'admin', password: PW });
  t.ok('Leitung vergibt KEINE Admin-Rolle → 403', r.status === 403);
  r = await t.req('POST', '/api/users', t.admin, { username: 'root2', name: 'Zweiter Admin', role: 'admin', password: PW });
  t.ok('Admin schon', r.status === 201);
  const root2 = r.body.user.id;
  r = await t.req('POST', '/api/users', t.leitung, { username: 'mama.sommer', name: 'Maria Sommer', role: 'eltern', password: PW });
  t.ok('Elternkonto ohne Familie → 400', r.status === 400);
  r = await t.req('POST', '/api/users', t.leitung, { username: 'mama.sommer', name: 'Maria Sommer', role: 'eltern', familie_id: fam.id, password: PW, can_bulletin: true });
  t.ok('Elternkonto mit Familie → 201, ohne Einzelrechte, Startpasswort vermerkt', r.status === 201 && r.body.user.familie === 'Familie Sommer' && r.body.user.can_bulletin === false && r.body.user.passwort_selbst === 0, r.body.user);
  const mama = { id: r.body.user.id, token: await t.login('mama.sommer') };
  for (const [name, body] of [['doppelter Benutzername (andere Schreibweise)', { username: 'BEA', name: 'x', role: 'betreuer', password: PW }],
    ['schwaches Passwort', { username: 'neu1', name: 'x', role: 'betreuer', password: 'kurz' }], ['Passwort = Benutzername', { username: 'Geheim-12345!', name: 'x', role: 'betreuer', password: 'geheim-12345!' }],
    ['unbekannte Rolle', { username: 'neu2', name: 'x', role: 'chef', password: PW }], ['Benutzername mit Leerzeichen', { username: 'a b c', name: 'x', role: 'betreuer', password: PW }],
    ['ohne Namen', { username: 'neu3', name: ' ', role: 'betreuer', password: PW }]]) {
    r = await t.req('POST', '/api/users', t.leitung, body);
    t.ok(`${name} → ${name.startsWith('doppelt') ? 409 : 400}`, r.status === (name.startsWith('doppelt') ? 409 : 400), r.status + ' ' + JSON.stringify(r.body));
  }

  t.abschnitt('Das Recht „Familien pflegen" reicht nur bis zu den Elternkonten');
  r = await t.req('POST', '/api/users', bea.token, { username: 'papa.sommer', name: 'Peter Sommer', role: 'eltern', familie_id: fam.id, password: PW });
  t.ok('Betreuerin mit Recht legt Elternkonto an', r.status === 201);
  const papa = r.body.user.id;
  r = await t.req('POST', '/api/users', bea.token, { username: 'kollegin', name: 'x', role: 'betreuer', password: PW });
  t.ok('… aber kein Teamkonto → 403', r.status === 403);
  r = await t.req('GET', '/api/users', bea.token);
  t.ok('sie sieht in der Kontenliste nur Eltern', r.status === 200 && r.body.users.length === 2 && r.body.users.every(u => u.role === 'eltern'), r.body.users.map(u => u.username));
  r = await t.req('PUT', `/api/users/${bea.id}`, bea.token, { can_termine: true });
  t.ok('sie gibt sich selbst kein weiteres Recht → 403', r.status === 403);
  r = await t.req('POST', `/api/users/${papa}/reset-password`, bea.token, { password: 'Neues-Pw-99!' });
  t.ok('sie setzt ein Eltern-Passwort zurück', r.status === 200);
  const leitungId = t.db().prepare("SELECT id FROM users WHERE username = 'leitung'").get().id;
  r = await t.req('POST', `/api/users/${leitungId}/reset-password`, bea.token, { password: 'Neues-Pw-99!' });
  t.ok('… aber nicht das der Leitung → 403', r.status === 403);
  r = await t.req('GET', '/api/users', mama.token);
  t.ok('Eltern bekommen keine Kontenliste → 403', r.status === 403);
  r = await t.req('GET', '/api/users/list', mama.token);
  t.ok('… und auch nicht die Teamliste → 403', r.status === 403);
  r = await t.req('GET', '/api/users', t.leitung);
  t.ok('Leitung sieht alle außer Admin-Konten', r.body.users.length === 5 && !r.body.users.some(u => u.role === 'admin'), r.body.users.map(u => u.username));
  r = await t.req('GET', '/api/users', t.admin);
  t.ok('Admin sieht alle', r.body.users.length === 7);

  t.abschnitt('Ändern');
  r = await t.req('PUT', `/api/users/${mama.id}`, t.leitung, { familie_id: fam2.id });
  t.ok('Elternkonto in eine andere Familie hängen', r.status === 200 && r.body.user.familie === 'Familie Winter');
  r = await t.req('GET', '/api/auth/me', mama.token);
  t.ok('wirkt sofort, ohne neue Anmeldung', r.body.user.familie_id === fam2.id);
  r = await t.req('PUT', `/api/users/${mama.id}`, t.leitung, { role: 'betreuer' });
  t.ok('Eltern → Team: kein Seitenwechsel (400)', r.status === 400, r.body);
  r = await t.req('PUT', `/api/users/${bea.id}`, t.leitung, { role: 'eltern', familie_id: fam.id });
  t.ok('Team → Eltern: ebenso (400)', r.status === 400);
  r = await t.req('PUT', `/api/users/${root2}`, t.leitung, { name: 'Umbenannt' });
  t.ok('Leitung fasst kein Admin-Konto an → 403', r.status === 403);
  r = await t.req('PUT', `/api/users/${leitungId}`, t.leitung, { role: 'betreuer' });
  t.ok('die eigene Rolle ändern → 400', r.status === 400);
  r = await t.req('PUT', `/api/users/${bea.id}`, t.leitung, { role: 'leitung' });
  t.ok('Betreuerin zur Leitung machen: Einzelrechte fallen weg', r.status === 200 && r.body.user.can_bulletin === false && r.body.user.can_kinder === false);
  r = await t.req('PUT', `/api/users/${bea.id}`, t.leitung, { role: 'betreuer' });
  t.ok('zurück zur Betreuerin: die Rechte kommen NICHT von selbst wieder', r.body.user.can_kinder === false);
  const audit = t.db().prepare("SELECT details FROM audit_logs WHERE action = 'user_update' ORDER BY id DESC LIMIT 1").get();
  t.ok('Änderung steht mit vorher → nachher im Protokoll', /Rolle: Leitung.*→.*Rolle: Betreuer/.test(audit.details), audit.details);

  await t.req('PUT', `/api/users/${bea.id}`, t.leitung, { can_kinder: true });

  t.abschnitt('Passwort');
  r = await t.req('GET', '/api/start', mama.token);
  t.ok('Startseite bittet, das Startpasswort zu ändern', r.status === 200 && r.body.passwort_aendern === true, r.body.passwort_aendern);
  r = await t.req('PUT', '/api/auth/password', mama.token, { aktuell: PW, neu: 'Mein-Eigenes-7!' });
  t.ok('Eltern ändern ihr Passwort selbst', r.status === 200 && !!r.body.token);
  mama.token = r.body.token;
  r = await t.req('GET', '/api/start', mama.token);
  t.ok('danach bittet die Startseite nicht mehr', r.body.passwort_aendern === false);
  r = await t.req('POST', `/api/users/${mama.id}/reset-password`, t.leitung, { password: PW });
  t.ok('Leitung setzt zurück', r.status === 200);
  r = await t.req('GET', '/api/start', mama.token);
  t.ok('die alte Anmeldung ist damit beendet (401)', r.status === 401);
  mama.token = await t.login('mama.sommer');
  r = await t.req('GET', '/api/start', mama.token);
  t.ok('… und es ist wieder ein fremdvergebenes Passwort', r.body.passwort_aendern === true);
  t.ok('kein Passwort im Protokoll', !t.db().prepare('SELECT 1 FROM audit_logs WHERE details LIKE ? OR details LIKE ?').get('%' + PW + '%', '%Mein-Eigenes-7!%'));

  t.abschnitt('Sperren und Sperre aufheben');
  r = await t.req('POST', `/api/users/${leitungId}/deactivate`, t.leitung);
  t.ok('sich selbst sperren → 400', r.status === 400);
  t.db().prepare('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)').run(mama.id, 'sub://mama', 'p', 'a');
  r = await t.req('POST', `/api/users/${mama.id}/deactivate`, bea.token);
  t.ok('Betreuerin mit Recht stellt Elternkonto aus', r.status === 200);
  r = await t.req('GET', '/api/start', mama.token);
  t.ok('Anmeldung endet sofort', r.status === 401);
  t.ok('Push-Geräte sind abgemeldet', t.db().prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(mama.id).n === 0);
  r = await t.req('POST', '/api/auth/login', null, { username: 'mama.sommer', password: PW });
  t.ok('neue Anmeldung abgewiesen (403)', r.status === 403);
  r = await t.req('POST', `/api/users/${mama.id}/deactivate`, t.leitung);
  t.ok('zweimal sperren → 409', r.status === 409);
  r = await t.req('POST', `/api/users/${mama.id}/reactivate`, t.leitung);
  t.ok('wieder aktivieren', r.status === 200 && (await t.req('POST', '/api/auth/login', null, { username: 'mama.sommer', password: PW })).status === 200);

  t.abschnitt('Der letzte Admin');
  r = await t.req('POST', `/api/users/${root2}/deactivate`, t.admin);
  t.ok('zweiten Admin sperren geht', r.status === 200);
  const adminId = t.db().prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  r = await t.req('PUT', `/api/users/${adminId}`, t.admin, { role: 'leitung' });
  t.ok('eigene Rolle ändern → 400', r.status === 400);
  await t.req('POST', `/api/users/${root2}/reactivate`, t.admin);
  const root2Token = await t.login('root2');
  await t.req('POST', `/api/users/${root2}/deactivate`, t.admin);
  r = await t.req('PUT', `/api/users/${adminId}`, root2Token, { role: 'leitung' });
  t.ok('ein gesperrter Admin ändert nichts mehr (401)', r.status === 401);

  t.abschnitt('Löschen — ohne Umweg über das Sperren');
  // An einem Konto hängt hier nichts, was aufbewahrt werden müsste: Was über ein Kind geführt wird, gehört zur Familie.
  await t.req('POST', `/api/nachrichten/${fam2.id}`, t.leitung, { text: 'Hallo' });
  t.db().prepare('INSERT INTO nachrichten (familie_id, von_user, von_name, vom_team, text) VALUES (?, ?, ?, 0, ?)').run(fam2.id, mama.id, 'Maria Sommer', 'Antwort der Mutter');
  await t.req('POST', '/api/kinder', t.leitung, { familie_id: fam2.id, vorname: 'Finn', geburtsdatum: '2024-01-01' });
  const kinderVorher = t.db().prepare('SELECT COUNT(*) AS n FROM kinder WHERE familie_id = ?').get(fam2.id).n;
  const mamaToken = await t.login('mama.sommer');
  r = await t.req('GET', `/api/users/${mama.id}/loeschen-vorschau`, mamaToken);
  t.ok('Eltern sehen keine Lösch-Vorschau und löschen niemanden → 403', r.status === 403 && (await t.req('DELETE', `/api/users/${mama.id}`, mamaToken)).status === 403);
  r = await t.req('GET', `/api/users/${mama.id}/loeschen-vorschau`, t.leitung);
  t.ok('Vorschau für die Leitung: ihre Nachricht BLEIBT', r.status === 200 && r.body.bleibt.nachrichten === 1, r.body);
  r = await t.req('DELETE', `/api/users/${mama.id}`, t.leitung);
  t.ok('die Leitung löscht ein AKTIVES Elternkonto direkt', r.status === 200, r.body);
  t.ok('… die offene Anmeldung der Mutter gilt sofort nicht mehr (401)', (await t.req('GET', '/api/start', mamaToken)).status === 401);
  t.ok('… und anmelden kann sie sich auch nicht mehr', (await t.req('POST', '/api/auth/login', null, { username: 'mama.sommer', password: 'Test-1234!' })).status === 401);
  t.ok('… die Kinder der Familie sind unberührt', t.db().prepare('SELECT COUNT(*) AS n FROM kinder WHERE familie_id = ?').get(fam2.id).n === kinderVorher && kinderVorher > 0);
  r = await t.req('DELETE', `/api/users/${leitungId}`, t.leitung);
  t.ok('sich selbst löscht man nicht → 400', r.status === 400, r.status);
  r = await t.req('DELETE', `/api/users/${adminId}`, t.leitung);
  t.ok('die Leitung löscht keinen Administrator → 403', r.status === 403, r.status);
  r = await t.req('DELETE', '/api/users/987654', t.leitung);
  t.ok('ein Konto, das es nicht gibt → 404', r.status === 404);
  r = await t.req('GET', `/api/nachrichten/${fam2.id}`, t.leitung);
  t.ok('im Faden steht ihre Nachricht weiter mit ihrem Namen', r.body.nachrichten.some(n => n.text === 'Antwort der Mutter' && n.von === 'Maria Sommer'));
  t.ok('Anhängsel sind weg', require('../reste').aufraeumen(t.db(), 'Test').length === 0);

  t.abschnitt('Datenauskunft');
  r = await t.req('GET', '/api/users/meine-daten', bea.token);
  t.ok('Team: Konto und eigene Inhalte, kein Passwort-Hash', r.status === 200 && r.body.konto.username === 'bea' && !/password_hash|\$2[aby]\$/.test(JSON.stringify(r.body)));
  const papaToken = await t.login('papa.sommer', 'Neues-Pw-99!');
  await t.req('POST', '/api/kinder', t.leitung, { familie_id: fam.id, vorname: 'Emma', allergien: 'Erdnüsse' });
  await t.req('POST', '/api/kinder', t.leitung, { familie_id: fam2.id, vorname: 'Finn', allergien: 'Bienenstich' });
  r = await t.req('GET', '/api/users/meine-daten', papaToken);
  t.ok('Eltern: die Daten IHRER Kinder gehören dazu', r.body.kinder.length === 1 && r.body.kinder[0].steckbrief.allergien === 'Erdnüsse', r.body.kinder);
  t.ok('… die anderer Familien nie', !/Finn|Bienenstich|Winter/.test(JSON.stringify(r.body)));
  r = await t.req('GET', '/api/users/meine-stammdaten', papaToken);
  t.ok('Stammdaten: Rolle, Familie, Kinder', r.body.rolle === 'Eltern' && r.body.familie === 'Familie Sommer' && r.body.kinder[0] === 'Emma', r.body);

  await t.ende();
})();
