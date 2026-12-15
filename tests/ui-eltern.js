// Was Eltern in der App TUN — durchgeklickt am Handy, und jedes Mal nachgesehen, ob es beim Server angekommen ist.
//   node tests/ui-eltern.js
// Krank melden, ändern, zurücknehmen · Abholung melden · Vorrat abhaken · Aushang bestätigen · zusagen und
// etwas mitbringen · Nachricht schreiben · Steckbrief pflegen · Stundennachweis · Startpasswort ändern.
(async () => {
  const t = await require('./hilfen/browser')('ui-eltern', 3402);
  const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
  const m = await t.anmelden('maria.sommer');
  const kinder = (await t.api(m, 'GET', '/api/kinder')).body.kinder;
  const emma = kinder.find(k => k.vorname === 'Emma'), paul = kinder.find(k => k.vorname === 'Paul');

  t.abschnitt('Krank melden von der Startseite');
  await m.click(`[data-krank="${emma.id}"]`);
  let d = await t.dialogAuf(m);
  t.ok('Dialog nennt das Kind schon (vorgewählt) und steht auf „Krank"', await m.$eval('#aw-kind', e => e.selectedOptions[0].textContent) === 'Emma Sommer' && await m.$eval('input[name="aw-art"]:checked', e => e.value) === 'krank', d.slice(0, 80));
  await t.klick(m, 'bis morgen');
  t.ok('„bis morgen" setzt das Ende einen Tag weiter', await m.$eval('#aw-bis', e => e.value) > await m.$eval('#aw-von', e => e.value));
  await t.fuelle(m, '#aw-kommentar', 'Fieber seit der Nacht');
  await t.klick(m, 'Melden');
  await t.dialogZu(m);
  t.ok('Rückmeldung: die Betreuung weiß Bescheid', /Betreuung weiß Bescheid/.test(await t.meldung(m)), await t.meldung(m));
  let abw = (await t.api(m, 'GET', '/api/abwesenheiten')).body.abwesenheiten;
  const krank = abw.find(a => a.kind_id === emma.id && a.art === 'krank' && a.von === heute);
  t.ok('beim Server angekommen: Emma krank ab heute, mit Hinweis', !!krank && krank.kommentar === 'Fieber seit der Nacht', abw);
  await t.geladen(m);
  t.ok('die Startseite zeigt es sofort', /heute krank/.test(await t.text(m, `.start-kind[data-kind="${emma.id}"]`)), await t.text(m, `.start-kind[data-kind="${emma.id}"]`));

  t.abschnitt('Zweimal dasselbe melden geht nicht — mit verständlicher Erklärung');
  await m.click(`[data-krank="${emma.id}"]`);
  await t.dialogAuf(m);
  await t.klick(m, 'Melden');
  await t.sleep(400);
  d = await t.dialogAuf(m);
  t.ok('Dialog bleibt offen und erklärt es', /schon etwas eingetragen/.test(d), d.slice(-200));
  t.ok('der Server hat es abgelehnt (409) — und sonst ist nichts schiefgegangen', t.erwartet(/409/) === 1);
  await t.klick(m, 'Abbrechen');
  await t.dialogZu(m);

  t.abschnitt('Ändern und zurücknehmen auf der Seite „Krank / Urlaub"');
  await t.gehe(m, 'abwesenheit');
  t.ok('die Meldung steht in der Liste, als laufend', /Emma Sommer — Krank/.test(await t.text(m)) && /läuft/.test(await t.text(m)));
  t.ok('Eltern sehen weder Monatsübersicht noch „Gesehen"', !(await m.$('.abwm')) && !/Gesehen/.test(await t.text(m)));
  await m.click(`[data-aendern="${krank.id}"]`);
  await t.dialogAuf(m);
  await t.klick(m, 'nur heute');
  await t.klick(m, 'Speichern');
  await t.dialogZu(m);
  abw = (await t.api(m, 'GET', '/api/abwesenheiten')).body.abwesenheiten;
  t.ok('gespeichert: nur noch heute', abw.find(a => a.id === krank.id).bis === heute);
  await m.click(`[data-aendern="${krank.id}"]`);
  await t.dialogAuf(m);
  await t.klick(m, 'Zurücknehmen');
  t.ok('Zurücknehmen fragt nach', /zurücknehmen\?/.test(await t.dialogAuf(m)));
  await t.klick(m, 'Zurücknehmen');
  await t.dialogZu(m);
  abw = (await t.api(m, 'GET', '/api/abwesenheiten')).body.abwesenheiten;
  t.ok('zurückgenommen: nicht mehr in der Liste des Servers', !abw.some(a => a.id === krank.id));
  t.fehlerfrei();

  t.abschnitt('Abholung melden');
  await t.gehe(m, 'start');
  await m.click(`[data-abholung="${paul.id}"]`);
  d = await t.dialogAuf(m);
  t.ok('die Abholberechtigten des Kindes stehen als Vorschlag da', /Helga Sommer/.test(d), d);
  await t.klick(m, 'Helga Sommer');
  t.ok('Antippen übernimmt den Namen', await m.$eval('#ab-wer', e => e.value) === 'Helga Sommer');
  await t.fuelle(m, '#ab-uhr', '12:45');
  await t.klick(m, 'Melden');
  await t.dialogZu(m);
  const abh = (await t.api(m, 'GET', '/api/abholungen')).body.abholungen.find(a => a.kind_id === paul.id);
  t.ok('beim Server: Paul, heute, Helga Sommer, 12:45', !!abh && abh.datum === heute && abh.wer === 'Helga Sommer' && abh.uhrzeit === '12:45', abh);
  await t.geladen(m);
  t.ok('steht auf der Startseite', /heute holt Helga Sommer ab \(12:45\)/.test(await t.text(m, `.start-kind[data-kind="${paul.id}"]`)), await t.text(m, `.start-kind[data-kind="${paul.id}"]`));
  await m.click(`[data-abholung="${paul.id}"]`);
  await t.dialogAuf(m);
  await t.klick(m, 'Melden');
  await t.sleep(300);
  t.ok('ohne Namen: Dialog bleibt offen mit Hinweis', /Bitte gib an, wer abholt/.test(await t.dialogAuf(m)));
  await t.klick(m, 'Abbrechen');
  await t.dialogZu(m);

  t.abschnitt('Vorrat: „gebracht"');
  t.ok('die Bitte steht auf der Startseite', /Bitte mitbringen: Windeln/.test(await t.text(m, `.start-kind[data-kind="${emma.id}"]`)));
  await m.click(`.start-kind[data-kind="${emma.id}"] [data-gebracht]`);
  await t.sleep(500); await t.geladen(m);
  t.ok('nach „gebracht" ist sie von der Startseite verschwunden', !/Windeln/.test(await t.text(m, `.start-kind[data-kind="${emma.id}"]`)));
  await t.gehe(m, 'vorrat');
  let text = await t.text(m);
  t.ok('auf der Vorrat-Seite steht sie unter „Gebracht" und lässt sich zurücknehmen', /Gebracht.*Windeln/.test(text) && /Doch nicht/.test(text), text);
  t.ok('beim Server: Status „gebracht"', (await t.api(m, 'GET', '/api/vorrat')).body.vorrat.find(v => v.text === 'Windeln').status === 'gebracht');
  t.ok('Zähler am Menü: noch 1 (Pauls Wechselwäsche)', await m.$eval('#nav-badge-vorrat', e => e.textContent.trim()) === '1');
  t.fehlerfrei();

  t.abschnitt('Aushang bestätigen');
  await t.gehe(m, 'start');
  t.ok('die Startseite bittet darum', /Bitte lesen und bestätigen/.test(await t.text(m)) && /Abholregelung/.test(await t.text(m)));
  await m.click('[data-aushang]');
  await t.geladen(m);
  t.ok('führt zum Brett; der Aushang ist hervorgehoben', /Aushänge/.test(await t.text(m)) && !!(await m.$('.bulletin-card.ziel-hervor')));
  await t.klick(m, 'Zur Kenntnis genommen');
  await t.sleep(500); await t.geladen(m);
  t.ok('danach steht da, wer bestätigt hat', /Zur Kenntnis genommen von Maria Sommer/.test(await t.text(m)), (await t.text(m)).slice(0, 300));
  await t.gehe(m, 'start');
  t.ok('die Startseite bittet nicht mehr', !/Bitte lesen und bestätigen/.test(await t.text(m)));
  await t.sleep(300);
  t.ok('Zähler „Aushänge" ist weg', await m.$eval('#nav-badge-bulletin', e => e.style.display) === 'none');

  t.abschnitt('Kalender: zusagen und etwas mitbringen');
  await t.gehe(m, 'kalender');
  // Der Elternabend kann im nächsten Monat liegen — dann einen Monat weiterblättern
  const findeTermin = async (titel) => {
    for (let i = 0; i < 3; i++) {
      const id = await m.evaluate((x) => { const el = [...document.querySelectorAll('.kal-liste [data-termin]')].find(e => e.innerText.includes(x)); return el ? el.dataset.termin : null; }, titel);
      if (id) return id;
      await m.click('#kal-vor'); await t.geladen(m);
    }
    throw new Error('Termin nicht gefunden: ' + titel);
  };
  let id = await findeTermin('Elternabend');
  await m.click(`.kal-liste [data-termin="${id}"]`);
  d = await t.dialogAuf(m);
  t.ok('Termin öffnet sich mit der Frage „Kommt ihr?"', /Elternabend/.test(d) && /Kommt ihr\?/.test(d), d.slice(0, 160));
  t.ok('Eltern haben weder „Ändern" noch „Absagen"', !/Ändern|Absagen/.test(d));
  await t.fuelle(m, '#tz-personen', '2');
  await t.klick(m, 'Wir kommen');
  await t.sleep(400);
  d = await t.dialogAuf(m);
  t.ok('Antwort steht da: Wir kommen (2 Personen)', /Eure Antwort: Wir kommen \(2 Personen\)/.test(d), d);
  t.ok('beim Server: Zusage ja, 2 Personen', (await t.api(m, 'GET', `/api/termine/${id}`)).body.termin.zusagen.meine.personen === 2);
  await t.klick(m, 'Wir kommen nicht');
  await t.sleep(400);
  t.ok('umentscheiden geht: Wir kommen nicht', /Eure Antwort: Wir kommen nicht/.test(await t.dialogAuf(m)));
  await t.klick(m, 'Schließen');
  await t.dialogZu(m);
  await t.geladen(m);
  t.ok('die Liste zeigt „abgesagt"', /Elternabend[^]*abgesagt/.test(await t.text(m, `.kal-liste [data-termin="${id}"]`)), await t.text(m, `.kal-liste [data-termin="${id}"]`));

  await t.gehe(m, 'kalender');
  id = await findeTermin('Laternenfest');
  await m.click(`.kal-liste [data-termin="${id}"]`);
  d = await t.dialogAuf(m);
  t.ok('Mitbringliste: vergebener Posten ohne Namen der anderen Familie', /Kinderpunsch vergeben/.test(d) && !/Winter/.test(d), d);
  t.ok('… eigener Eintrag als „bringen wir"', /Kürbissuppe bringen wir/.test(d));
  await m.click('[data-nehmen]');
  await t.sleep(400);
  d = await t.dialogAuf(m);
  t.ok('freien Posten übernommen', /(Kuchen|Brezeln) bringen wir/.test(d), d);
  await t.fuelle(m, '#tb-text', 'Obstsalat');
  await t.klick(m, 'Eintragen');
  await t.sleep(400);
  t.ok('eigenen Posten eingetragen', /Obstsalat bringen wir/.test(await t.dialogAuf(m)));
  const beitraege = (await t.api(m, 'GET', `/api/termine/${id}`)).body.termin.beitraege;
  t.ok('beim Server: drei Posten von uns', beitraege.filter(b => b.meiner).length === 3, beitraege);
  await t.klick(m, 'Schließen');
  await t.dialogZu(m);
  t.fehlerfrei();

  t.abschnitt('Nachricht an die Betreuung');
  await t.gehe(m, 'nachrichten');
  await t.sleep(400); await t.geladen(m);
  t.ok('Eltern landen direkt in ihrem Faden', /#\/nachrichten\/\d+$/.test(m.url()) && /Nachrichten an die Betreuung/.test(await t.text(m)), m.url());
  t.ok('der bisherige Verlauf steht da', /Danke für den Hinweis/.test(await t.text(m, '#faden-verlauf')));
  await m.type('#faden-text', 'Paul hat heute seinen Schnuller vergessen.');
  await m.click('#faden-senden');
  await t.sleep(600);
  text = await t.text(m, '#faden-verlauf');
  t.ok('die Nachricht steht im Verlauf, das Feld ist leer', /Schnuller vergessen/.test(text) && await m.$eval('#faden-text', e => e.value) === '', text.slice(-200));
  t.ok('als eigene, noch ungelesen (ein Haken, „zurücknehmen")', await m.$eval('#faden-verlauf .nachricht:last-child', e => e.classList.contains('nachricht--meine') && /zurücknehmen/.test(e.innerText) && !/gelesen/.test(e.innerText)));
  await m.click('#faden-senden');
  await t.sleep(300);
  t.ok('leeres Feld schickt nichts', (await m.$$('#faden-verlauf .nachricht')).length === 4);
  t.fehlerfrei();

  t.abschnitt('Steckbrief: was Eltern ändern dürfen');
  await t.gehe(m, 'kinder');
  await t.klick(m, 'Emma Sommer');
  await t.geladen(m);
  text = await t.text(m);
  t.ok('Steckbrief zeigt Zeiten, Allergie, Abholberechtigte, Einwilligungen', /Mo 08:00–15:00/.test(text) && /Erdnüsse/.test(text) && /Helga Sommer \(Oma\)/.test(text) && /Sonnencreme auftragen/.test(text), text.slice(0, 400));
  t.ok('kein „Stammdaten ändern" für Eltern', !/Stammdaten ändern/.test(text));
  await m.click('#kind-gesundheit');
  await t.dialogAuf(m);
  await t.fuelle(m, '#kg-allergien', 'Erdnüsse, Haselnüsse');
  await t.klick(m, 'Speichern');
  await t.dialogZu(m);
  t.ok('Allergie geändert — steht sofort im Steckbrief', /Erdnüsse, Haselnüsse/.test(await t.text(m)));
  await m.click('#kind-kontakte');
  await t.dialogAuf(m);
  await t.klick(m, '+ Person hinzufügen');
  await m.evaluate(() => { const z = [...document.querySelectorAll('.kontakt-zeile')].pop(); const setze = (f, w) => { const el = z.querySelector(`[data-f="${f}"]`); el.value = w; }; setze('name', 'Jonas Sommer'); setze('beziehung', 'Onkel'); setze('telefon', '0000 777777'); });
  await t.klick(m, 'Speichern');
  await t.dialogZu(m);
  text = await t.text(m);
  t.ok('neuer Abholberechtigter steht im Steckbrief', /Jonas Sommer \(Onkel\)/.test(text), text.slice(0, 600));
  const kind = (await t.api(m, 'GET', `/api/kinder/${emma.id}`)).body.kind;
  const onkel = kind.bezugspersonen.find(b => b.name === 'Jonas Sommer');
  t.ok('beim Server: eine Bezugsperson mehr (drei), der neue darf abholen und hat keinen Zugang', kind.bezugspersonen.length === 3 && onkel && onkel.abholen === true && onkel.konto === null && kind.allergien === 'Erdnüsse, Haselnüsse', kind.bezugspersonen);
  t.ok('… die Oma mit Zugang ist dabei unverändert geblieben (Zugang und Haken)', (() => { const o = kind.bezugspersonen.find(b => b.name === 'Helga Sommer'); return o && o.konto && o.abholen === true && o.rechte.tagesnotiz === true; })(), kind.bezugspersonen);
  const paulKind = (await t.api(m, 'GET', '/api/kinder')).body.kinder.find(k => k.vorname === 'Paul');
  t.ok('… und er gilt auch für das Geschwisterkind (die Liste gehört zur Familie)', paulKind.bezugspersonen.some(b => b.name === 'Jonas Sommer'));
  t.fehlerfrei();

  t.abschnitt('Stundennachweis');
  await t.klick(m, 'Stundennachweis');
  await t.geladen(m);
  text = await t.text(m);
  t.ok('zeigt den Monat mit Summen und Tabelle — für das Kind, von dem man kam', /Stunden betreut/.test(text) && /gebracht/.test(text) && await m.$eval('#nw-kind', e => e.selectedOptions[0].textContent) === 'Emma Sommer', text.slice(0, 200));
  t.ok('„Als PDF" ist da', !!(await m.$('#nw-pdf')));
  await m.click('#nw-zurueck'); await t.geladen(m);
  t.ok('einen Monat zurück: Tage mit Zeiten', (await m.$$('.nw-tabelle tbody tr')).length > 10);
  t.fehlerfrei();

  t.abschnitt('Startpasswort: die Startseite bittet, es zu ändern');
  const p = await t.anmelden('peter.sommer');
  t.ok('Hinweis steht da', /Dein Passwort hat jemand für dich vergeben/.test(await t.text(p)));
  await p.click('#start-passwort');
  await t.geladen(p);
  t.ok('führt zu „Mein Konto"', /Mein Konto/.test(await t.text(p)) && /#\/konto$/.test(p.url()));
  await p.type('#pw-alt', t.PASSWORT); await p.type('#pw-neu', 'Ganz-Neu-4711!'); await p.type('#pw-neu2', 'Ganz-Neu-4711!');
  await p.click('#konto-pw-form button[type=submit]');
  await t.sleep(900);
  t.ok('Passwort geändert', /Passwort geändert/.test(await t.meldung(p)), await t.meldung(p));
  await t.gehe(p, 'start');
  t.ok('der Hinweis ist weg', !/Dein Passwort hat jemand für dich vergeben/.test(await t.text(p)));
  t.fehlerfrei();

  await t.ende();
})();
