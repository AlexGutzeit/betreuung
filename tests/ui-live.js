// Zwei Menschen gleichzeitig in der App: Was die eine tut, sieht die andere OHNE neu zu laden.
//   node tests/ui-live.js
// Und die Gegenrichtung, die genauso wichtig ist: Wer gerade tippt oder einen Dialog offen hat, dem wird die
// Seite NICHT unter den Fingern neu aufgebaut.
(async () => {
  const t = await require('./hilfen/browser')('ui-live', 3404);
  const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
  const tagPlus = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  const l = await t.anmelden('leitung', { breite: 1200 });
  const j = await t.anmelden('jana');
  const m = await t.anmelden('maria.sommer');
  const kinder = (await t.api(l, 'GET', '/api/kinder')).body.kinder;
  const emma = kinder.find(k => k.vorname === 'Emma'), paul = kinder.find(k => k.vorname === 'Paul');
  const zeile = (id) => `.heute-zeile[data-kind="${id}"]`;
  const zahl = (seite, name) => seite.$eval('#nav-badge-' + name, e => e.style.display === 'none' ? 0 : Number(e.textContent.trim()));
  // Warten, bis die Bedingung in der Seite von selbst eintritt (höchstens 5 s) — ohne Klick, ohne Neuladen
  const kommt = async (seite, bedingung, ...werte) => { try { await seite.waitForFunction(bedingung, { timeout: 5000 }, ...werte); return true; } catch (_) { return false; } };
  const steht = (seite, auswahl, muster) => kommt(seite, (a, mu) => { const el = document.querySelector(a); return !!el && new RegExp(mu).test(el.innerText.replace(/\s+/g, ' ')); }, auswahl, muster);

  t.abschnitt('Nachrichten: die Antwort erscheint von selbst — und das halb Getippte bleibt stehen');
  await t.gehe(l, 'nachrichten/' + emma.familie_id);
  await t.gehe(m, 'nachrichten');
  await t.sleep(400); await t.geladen(m);
  await l.type('#faden-text', 'Ich schreibe gerade etwas Längeres');
  const janaVorher = await zahl(j, 'nachrichten');
  await m.type('#faden-text', 'Können wir Emma morgen schon um 7:30 bringen?');
  await m.click('#faden-senden');
  t.ok('bei der Leitung steht die Nachricht im offenen Faden, ohne neu zu laden', await steht(l, '#faden-verlauf', 'schon um 7:30 bringen'));
  t.ok('ihr halb getippter Text ist noch da', await l.$eval('#faden-text', e => e.value) === 'Ich schreibe gerade etwas Längeres');
  t.ok('bei der Mutter wird aus „gesendet" von selbst „gelesen"', await kommt(m, () => { const n = document.querySelector('#faden-verlauf .nachricht:last-child'); return !!n && /gelesen/.test(n.innerText) && !/zurücknehmen/.test(n.innerText); }),
    await t.text(m, '#faden-verlauf .nachricht:last-child'));
  t.ok('die Betreuerin (auf der Startseite) bekommt den Zähler am Menü', await kommt(j, (v) => { const e = document.getElementById('nav-badge-nachrichten'); return e.style.display !== 'none' && Number(e.textContent) === v + 1; }, janaVorher), await zahl(j, 'nachrichten'));
  await l.click('#faden-senden');
  t.ok('die Antwort der Leitung kommt bei der Mutter von selbst an', await steht(m, '#faden-verlauf', 'Ich schreibe gerade etwas Längeres'));
  t.fehlerfrei();

  t.abschnitt('Tagesübersicht: Meldungen der Eltern erscheinen von selbst');
  await t.gehe(l, 'heute');
  const krankVorher = await zahl(l, 'abwesenheit'), heuteVorher = await zahl(l, 'heute');
  await t.gehe(m, 'start');
  await m.click(`[data-krank="${paul.id}"]`);
  await t.dialogAuf(m);
  await t.klick(m, 'Melden');
  await t.dialogZu(m);
  t.ok('Paul steht bei der Leitung als krank — ohne neu zu laden', await steht(l, zeile(paul.id), 'krank'), await t.text(l, zeile(paul.id)));
  t.ok('der Zähler „Krank / Urlaub" ist um eins gestiegen', await kommt(l, (v) => { const e = document.getElementById('nav-badge-abwesenheit'); return e.style.display !== 'none' && Number(e.textContent) === v + 1; }, krankVorher), await zahl(l, 'abwesenheit'));
  await t.api(m, 'POST', '/api/abholungen', { kind_id: emma.id, wer: 'Tante Ida', uhrzeit: '12:15' });
  t.ok('„heute holt Tante Ida ab" erscheint in Emmas Zeile, mit dem Knopf zum Abhaken', await steht(l, zeile(emma.id), 'Tante Ida') && !!(await l.$(`${zeile(emma.id)} [data-abholung-gesehen]`)), await t.text(l, zeile(emma.id)));
  t.ok('der Zähler „Heute" zählt mit', await kommt(l, (v) => { const e = document.getElementById('nav-badge-heute'); return e.style.display !== 'none' && Number(e.textContent) >= Math.max(1, v); }, heuteVorher), await zahl(l, 'heute'));
  t.fehlerfrei();

  t.abschnitt('Ein offener Dialog wird nicht weggerissen');
  await l.click(`${zeile(emma.id)} [data-akt="mehr"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Tagesnotiz schreiben');
  await l.waitForSelector('.modal-overlay #tn-text');
  // Das Feld kann vorbelegt sein (an Betreuungstagen hat Emma in den Beispieldaten schon eine Notiz) — leeren
  await t.fuelle(l, '#tn-text', '');
  await l.type('#tn-text', 'Emma hat heute');
  // Währenddessen tut sich etwas: Die Betreuerin trägt ein, dass Emma da ist
  await t.api(j, 'PUT', `/api/tag/${emma.id}`, { gebracht: '07:55' });
  await t.sleep(1500);
  const getippt = await l.$eval('.modal-overlay #tn-text', e => e.value).catch(() => null);
  t.ok('der Dialog ist noch offen, der Text steht noch da', getippt === 'Emma hat heute', getippt);
  await l.type('#tn-text', ' prima gegessen.');
  await t.klick(l, 'Speichern');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('nach dem Speichern zeigt die Seite den neuen Stand (Emma ist da, seit 07:55)', await steht(l, zeile(emma.id), '07:55'), await t.text(l, zeile(emma.id)));
  t.ok('die Mutter hat die Tagesnotiz auf ihrer Startseite — von selbst', await steht(m, '.main', 'prima gegessen'), (await t.text(m)).slice(0, 300));
  t.ok('… und sieht dort auch, dass Emma gebracht wurde', await steht(m, `.start-kind[data-kind="${emma.id}"]`, '07:55'), await t.text(m, `.start-kind[data-kind="${emma.id}"]`));
  t.fehlerfrei();

  t.abschnitt('Wer gerade in der Seite tippt, dem wird sie nicht neu aufgebaut');
  // Ein Dialog übersteht einen Neuaufbau ohnehin (er hängt außerhalb der Seite) — heikel ist das Tippen IN der
  // Seite: Baute sie sich neu auf, wäre die Schreibmarke weg und der nächste Buchstabe ginge ins Leere.
  // Ab sieben Kindern hat die Kinderliste ein Suchfeld.
  for (const vorname of ['Ole', 'Ida']) await t.api(l, 'POST', '/api/kinder', { familie_id: emma.familie_id, vorname, nachname: 'Sommer', geburtsdatum: '2024-03-03' });
  await t.gehe(j, 'kinder');
  await j.click('#ls-kinder');
  await j.type('#ls-kinder', 'Em');
  const sichtbar = () => j.evaluate(() => [...document.querySelectorAll('.main [data-suchtext]')].filter(e => e.checkVisibility()).map(e => e.innerText.replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ')));
  t.ok('die Suche grenzt die Liste ein', (await sichtbar()).length === 1 && /Emma/.test((await sichtbar())[0]), await sichtbar());
  await t.api(l, 'POST', '/api/kinder', { familie_id: emma.familie_id, vorname: 'Emil', nachname: 'Sommer', geburtsdatum: '2024-04-04' });
  await t.sleep(1500);
  t.ok('ein Live-Signal währenddessen: die Schreibmarke steht noch im Suchfeld', await j.evaluate(() => document.activeElement && document.activeElement.id === 'ls-kinder' && document.activeElement.value === 'Em'),
    await j.evaluate(() => (document.activeElement || {}).id + ' / ' + (document.getElementById('ls-kinder') || {}).value));
  t.ok('… und die Liste ist noch die alte (Emil fehlt, obwohl er auf „Em" passt)', (await sichtbar()).length === 1, await sichtbar());
  await j.keyboard.type('m');
  t.ok('Weitertippen landet im Feld', await j.$eval('#ls-kinder', e => e.value) === 'Emm');
  await t.gehe(j, 'start'); await t.gehe(j, 'kinder');
  await t.fuelle(j, '#ls-kinder', 'Em');
  t.ok('beim nächsten eigenen Schritt ist der neue Stand da (Emma und Emil)', (await sichtbar()).length === 2, await sichtbar());
  t.fehlerfrei();

  t.abschnitt('Kalender, Aushänge und Vorrat bei den Eltern');
  await t.gehe(m, 'kalender');
  const naechste = tagPlus(heute, 1);
  await t.api(l, 'POST', '/api/termine', { titel: 'Puppentheater', datum: naechste, von_zeit: '10:00', mitbringen: ['Sitzkissen'] });
  // Der Termin kann im nächsten Monat liegen — dann ist er in dieser Ansicht nicht zu sehen; geprüft wird die Liste des Monats, in dem er liegt
  if (naechste.slice(0, 7) !== heute.slice(0, 7)) { await m.click('#kal-vor'); await t.geladen(m); await t.api(l, 'POST', '/api/termine', { titel: 'Puppentheater 2', datum: tagPlus(naechste, 1) }); }
  t.ok('der neue Termin steht im offenen Kalender der Mutter', await steht(m, '.kal-liste', 'Puppentheater'), (await t.text(m, '.kal-liste')).slice(0, 300));
  await t.gehe(m, 'start');
  const aushangVorher = await zahl(m, 'bulletin');
  await t.api(l, 'POST', '/api/bulletin', { title: 'Morgen bitte Gummistiefel', text: 'Wir gehen in den Wald.' });
  t.ok('ein neuer Aushang: Zähler am Menü der Mutter steigt', await kommt(m, (v) => { const e = document.getElementById('nav-badge-bulletin'); return e.style.display !== 'none' && Number(e.textContent) === v + 1; }, aushangVorher), await zahl(m, 'bulletin'));
  await t.api(j, 'POST', '/api/vorrat', { text: 'Taschentücher', kind_ids: [paul.id] });
  t.ok('eine neue Bitte steht von selbst auf ihrer Startseite', await steht(m, `.start-kind[data-kind="${paul.id}"]`, 'Taschentücher'), await t.text(m, `.start-kind[data-kind="${paul.id}"]`));
  await t.api(l, 'POST', '/api/termine', { titel: 'Betreuung fällt aus — krank', art: 'geschlossen', datum: tagPlus(heute, 2) });
  t.ok('„Betreuung fällt aus" erscheint auf der Startseite der Mutter', await steht(m, '.main', 'Betreuung fällt aus — krank'), (await t.text(m)).slice(0, 400));
  t.fehlerfrei();

  t.abschnitt('Lesestand am Aushang läuft beim Team mit');
  await t.gehe(l, 'bulletin');
  const aushang = (await t.api(l, 'POST', '/api/bulletin', { title: 'Bitte bestätigen: neue Abholzeiten', bestaetigen: true })).body;
  const aushangId = (aushang.entry || aushang).id;
  await t.neuLaden(l);
  await t.api(m, 'POST', `/api/bulletin/${aushangId}/bestaetigen`);
  t.ok('„1 von … Familien haben bestätigt" erscheint ohne neu zu laden', await steht(l, '.main', 'neue Abholzeiten[^]*1 von \\d Familien haben bestätigt'), (await t.text(l)).slice(0, 300));
  t.fehlerfrei();

  t.abschnitt('Ein ausgestelltes Konto fliegt aus der offenen App');
  const p = await t.anmelden('peter.sommer');
  const peterId = (await t.api(l, 'GET', '/api/users')).body.users.find(u => u.username === 'peter.sommer').id;
  await t.api(l, 'POST', `/api/users/${peterId}/deactivate`);
  await p.evaluate(() => { window.location.hash = '#/kalender'; });
  t.ok('beim nächsten Schritt steht die Anmeldung da — keine halb geladene Seite', await kommt(p, () => !!document.getElementById('login-form') && !document.querySelector('.sidebar')), (await p.evaluate(() => document.body.innerText)).slice(0, 200));
  t.erwartet(/40[13]/);
  t.fehlerfrei();

  await t.ende();
})();
