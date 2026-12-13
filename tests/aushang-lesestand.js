// Aushänge: wer sie sieht, wer gemeldet bekommt — und der Lesestand je Familie mit Bestätigung.
//   node tests/aushang-lesestand.js
(async () => {
  const t = await require('./hilfen/app')('aushang-lesestand');
  const bea = await t.konto({ username: 'bea', role: 'betreuer' });
  const schreiberin = await t.konto({ username: 'sina', role: 'betreuer', can_bulletin: true });
  const sommer = await t.familie('Familie Sommer', ['Emma'], ['mama.sommer', 'papa.sommer']);
  const winter = await t.familie('Familie Winter', ['Finn'], ['mama.winter']);
  await t.familie('Familie Herbst', ['Hanna'], []);   // ohne Konto: zählt beim Lesestand nicht mit
  const [mama, papa] = sommer.eltern, wilma = winter.eltern[0];
  const ALLE = ['admin', 'bea', 'leitung', 'mama.sommer', 'mama.winter', 'papa.sommer', 'sina'];
  const ohne = (...n) => ALLE.filter(x => !n.includes(x));
  await t.gemeldet();
  const zaehler = async (token) => (await t.req('GET', '/api/badges', token)).body.bulletin;
  const liste = async (token) => (await t.req('GET', '/api/bulletin', token)).body.entries;

  t.abschnitt('Schreiben');
  let r = await t.req('POST', '/api/bulletin', bea.token, { title: 'Hallo' });
  t.ok('Betreuer ohne Recht → 403', r.status === 403);
  r = await t.req('POST', '/api/bulletin', mama.token, { title: 'Hallo' });
  t.ok('Eltern → 403', r.status === 403);
  r = await t.req('POST', '/api/bulletin', schreiberin.token, { title: '' });
  t.ok('ohne Überschrift → 400', r.status === 400);
  r = await t.req('POST', '/api/bulletin', schreiberin.token, { title: 'Bitte Wechselwäsche prüfen', text: 'Es wird kälter.' });
  t.ok('Betreuer MIT Recht → 201', r.status === 201);
  const info = r.body.entry.id;
  await t.meldungAn('Meldung an alle außer der Verfasserin', ohne('sina'));

  t.abschnitt('Nur fürs Team');
  r = await t.req('POST', '/api/bulletin', t.leitung, { title: 'Dienstplan Januar', nur_team: true, bestaetigen: true });
  const intern = r.body.entry;
  t.ok('eine Bestätigung der Eltern ergibt hier keinen Sinn — verworfen', intern.nur_team === 1 && intern.bestaetigen === 0, intern);
  await t.meldungAn('Meldung nur ans Team', ['admin', 'bea', 'sina']);
  t.ok('Eltern sehen ihn nicht', !(await liste(mama.token)).some(e => e.id === intern.id));
  t.ok('das Team sieht ihn', (await liste(bea.token)).some(e => e.id === intern.id));
  t.ok('Zähler der Eltern zählt ihn nicht mit (1 = nur der erste Aushang)', await zaehler(mama.token) === 1, await zaehler(mama.token));
  t.ok('Zähler des Betreuers: 2', await zaehler(bea.token) === 2);

  t.abschnitt('Lesestand');
  let e = (await liste(t.leitung)).find(x => x.id === info);
  t.ok('anfangs: 0 von 2 Familien (die ohne Konto zählt nicht)', e.lesestand.familien === 2 && e.lesestand.gelesen === 0 && e.lesestand.offen.length === 2, e.lesestand);
  t.ok('Eltern bekommen keinen Lesestand zu sehen', (await liste(mama.token)).every(x => x.lesestand === undefined));
  await t.req('POST', '/api/bulletin/gelesen', mama.token);
  e = (await liste(t.leitung)).find(x => x.id === info);
  t.ok('eine Mutter öffnet das Brett: 1 von 2, offen ist Familie Winter', e.lesestand.gelesen === 1 && e.lesestand.offen[0] === 'Familie Winter', e.lesestand);
  await t.req('POST', '/api/bulletin/gelesen', papa.token);
  e = (await liste(t.leitung)).find(x => x.id === info);
  t.ok('der Vater derselben Familie auch: bleibt 1 (gezählt wird je Familie)', e.lesestand.gelesen === 1);
  await t.req('POST', '/api/bulletin/gelesen', bea.token);
  t.ok('das Team erzeugt keine Lesevermerke', t.db().prepare('SELECT COUNT(*) AS n FROM bulletin_gelesen WHERE user_id = ?').get(bea.id).n === 0);

  t.abschnitt('Bestätigung');
  r = await t.req('POST', '/api/bulletin', t.leitung, { title: 'Neue Abholregelung ab Januar', text: 'Bitte lesen und bestätigen.', bestaetigen: true });
  const regel = r.body.entry.id;
  let g = await t.gemeldet();
  t.ok('Meldung bittet um Bestätigung', g.meldungen.every(m => /bitte bestätigen/.test(m.body)), g.meldungen[0]);
  r = await t.req('POST', `/api/bulletin/${info}/bestaetigen`, mama.token);
  t.ok('Aushang ohne Bestätigungswunsch → 400', r.status === 400);
  r = await t.req('POST', `/api/bulletin/${regel}/bestaetigen`, bea.token);
  t.ok('das Team bestätigt nicht → 403', r.status === 403);
  r = await t.req('POST', `/api/bulletin/${intern.id}/bestaetigen`, mama.token);
  t.ok('Team-Aushang gibt es für Eltern nicht → 404', r.status === 404);
  t.ok('Zähler der Mutter: 1 (neu UND will bestätigt werden — ein Anlass, nicht zwei)', await zaehler(mama.token) === 1, await zaehler(mama.token));
  await t.req('POST', '/api/bulletin/gelesen', mama.token);
  t.ok('nur ansehen genügt nicht: Zähler bleibt 1', await zaehler(mama.token) === 1, await zaehler(mama.token));
  e = (await liste(t.leitung)).find(x => x.id === regel);
  t.ok('Lesestand: gesehen 1, bestätigt 0, offen beide', e.lesestand.gelesen === 1 && e.lesestand.bestaetigt === 0 && e.lesestand.offen.length === 2, e.lesestand);
  r = await t.req('POST', `/api/bulletin/${regel}/bestaetigen`, papa.token);
  t.ok('der Vater bestätigt → 200', r.status === 200 && r.body.bestaetigt.von === 'papa.sommer');
  t.ok('damit ist es für die ganze Familie erledigt: Zähler der Mutter 0', await zaehler(mama.token) === 0, await zaehler(mama.token));
  e = (await liste(mama.token)).find(x => x.id === regel);
  t.ok('die Mutter sieht, wer bestätigt hat', e.bestaetigt && e.bestaetigt.von === 'papa.sommer', e.bestaetigt);
  e = (await liste(t.leitung)).find(x => x.id === regel);
  t.ok('Lesestand: bestätigt 1 von 2, offen nur Familie Winter', e.lesestand.bestaetigt === 1 && JSON.stringify(e.lesestand.offen) === '["Familie Winter"]', e.lesestand);
  t.ok('Familie Winter hat das Brett nie geöffnet: Zähler 2 (beide Aushänge neu)', await zaehler(wilma.token) === 2, await zaehler(wilma.token));
  await t.req('POST', '/api/bulletin/gelesen', wilma.token);
  t.ok('nach dem Öffnen: 1 — der unbestätigte bleibt stehen', await zaehler(wilma.token) === 1, await zaehler(wilma.token));

  // Umgekehrte Reihenfolge: Die Mutter bestätigt, der Vater schaut danach nur hinein. Die Familie HAT bestätigt —
  // wer je Konto statt je Familie zählt, käme hier (je nach Reihenfolge der Zeilen) auf 0.
  r = await t.req('POST', '/api/bulletin', t.leitung, { title: 'Zweite Regel', bestaetigen: true });
  const zweite = r.body.entry.id;
  await t.req('POST', `/api/bulletin/${zweite}/bestaetigen`, mama.token);
  await t.req('POST', '/api/bulletin/gelesen', papa.token);
  e = (await liste(t.leitung)).find(x => x.id === zweite);
  t.ok('Mutter bestätigt, Vater nur gesehen: Familie zählt als bestätigt (1), gesehen 1 — nicht 2', e.lesestand.bestaetigt === 1 && e.lesestand.gelesen === 1, e.lesestand);
  await t.req('DELETE', `/api/bulletin/${zweite}`, t.leitung);

  t.abschnitt('Ändern');
  await t.gemeldet();
  r = await t.req('PUT', `/api/bulletin/${regel}`, t.leitung, { title: 'Neue Abholregelung ab Januar' });
  t.ok('unverändert speichern → unchanged', r.body.unchanged === true);
  await t.meldungAn('… keine Meldung', []);
  r = await t.req('PUT', `/api/bulletin/${regel}`, t.leitung, { auto_delete_date: '2099-01-31' });
  t.ok('nur das Ablaufdatum geändert → 200', r.status === 200);
  await t.meldungAn('… keine Meldung', []);
  e = (await liste(t.leitung)).find(x => x.id === regel);
  t.ok('… und die Bestätigung bleibt gültig', e.lesestand.bestaetigt === 1, e.lesestand);
  await new Promise(x => setTimeout(x, 20));   // der Zeitstempel der Änderung muss NACH der Bestätigung liegen
  r = await t.req('PUT', `/api/bulletin/${regel}`, t.leitung, { text: 'Geändert: Abholung nur noch bis 15:30 Uhr.' });
  t.ok('Inhalt geändert → 200', r.status === 200);
  await t.meldungAn('… wird allen gemeldet', ohne('leitung'));
  e = (await liste(t.leitung)).find(x => x.id === regel);
  t.ok('… und muss NEU bestätigt werden (bestätigt 0)', e.lesestand.bestaetigt === 0 && e.lesestand.offen.length === 2, e.lesestand);
  t.ok('Zähler der Familie Sommer wieder 1', await zaehler(papa.token) === 1, await zaehler(papa.token));
  e = (await liste(papa.token)).find(x => x.id === regel);
  t.ok('für den Vater steht sie wieder als unbestätigt da', e.bestaetigt === null);

  t.abschnitt('Krankheitshinweis');
  r = await t.req('POST', '/api/bulletin', schreiberin.token, { title: 'Magen-Darm in der Gruppe', art: 'krankheit', text: 'Bitte auf Anzeichen achten.' });
  t.ok('→ 201 mit Art', r.status === 201 && r.body.entry.art === 'krankheit');
  g = await t.gemeldet();
  t.ok('eigener Titel in der Meldung', g.meldungen.every(m => /Erkrankung in der Gruppe/.test(m.title)), g.meldungen[0]);
  r = await t.req('POST', '/api/bulletin', schreiberin.token, { title: 'x', art: 'geheim' });
  t.ok('unbekannte Art → 400', r.status === 400);

  t.abschnitt('Ablauf und Löschen');
  r = await t.req('POST', '/api/bulletin', t.leitung, { title: 'Von gestern', auto_delete_date: '2020-01-01' });
  const alt = r.body.entry.id;
  await t.req('POST', '/api/bulletin/gelesen', mama.token);
  t.ok('abgelaufener Aushang verschwindet beim nächsten Abruf', !(await liste(mama.token)).some(x => x.id === alt));
  t.ok('… samt seinen Lesevermerken', t.db().prepare('SELECT COUNT(*) AS n FROM bulletin_gelesen WHERE entry_id = ?').get(alt).n === 0);
  t.ok('… und steht im Protokoll', !!t.db().prepare("SELECT 1 FROM audit_logs WHERE action = 'bulletin_ablauf' AND details LIKE '%Von gestern%'").get());
  r = await t.req('DELETE', `/api/bulletin/${info}`, bea.token);
  t.ok('Betreuer ohne Recht löscht nicht → 403', r.status === 403);
  r = await t.req('DELETE', `/api/bulletin/${info}`, schreiberin.token);
  t.ok('mit Recht → 200, Lesevermerke mit weg', r.status === 200 && t.db().prepare('SELECT COUNT(*) AS n FROM bulletin_gelesen WHERE entry_id = ?').get(info).n === 0);

  await t.ende();
})();
