// Was das Team in der App TUT — durchgeklickt, und jedes Mal nachgesehen, ob es beim Server angekommen ist.
//   node tests/ui-team.js
// Anwesenheit an der Tür · Tagesnotiz, Vorrat, Krankmeldung aus der Tagesübersicht · Termine, Serien, „Betreuung
// fällt aus" · Familie, Kind und Zugang anlegen (und mit dem neuen Zugang anmelden) · Aushänge · Steckbrief ·
// Einstellungen · Dokumente freigeben · Notizen · Nachrichten.
(async () => {
  const t = await require('./hilfen/browser')('ui-team', 3403);
  const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
  const tagPlus = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  // Der nächste Montag bis Freitag ab „heute + n" — Termine an Wochenenden wären für eine Betreuung untypisch
  const werktagAb = (n) => { let d = tagPlus(heute, n); while ([0, 6].includes(new Date(d + 'T12:00:00Z').getUTCDay())) d = tagPlus(d, 1); return d; };

  const l = await t.anmelden('leitung');
  const m = await t.anmelden('maria.sommer');
  const kinder = (await t.api(l, 'GET', '/api/kinder')).body.kinder;
  const kind = (vorname) => kinder.find(k => k.vorname === vorname);
  const emma = kind('Emma'), lina = kind('Lina'), noah = kind('Noah');
  const stand = async (id) => (await t.api(l, 'GET', '/api/tag?datum=' + heute)).body.kinder.find(k => k.id === id);
  // Dieselbe Seite neu aufbauen (ein Wechsel auf dieselbe Adresse zeichnet nicht neu)
  const neuLaden = async (seite, adresse) => { await t.gehe(seite, 'konto'); await t.gehe(seite, adresse); };
  const zeile = (id) => `.heute-zeile[data-kind="${id}"]`;
  const mehr = async (id, punkt) => { await l.click(`${zeile(id)} [data-akt="mehr"]`); await t.dialogAuf(l); await t.klick(l, punkt); await t.sleep(300); };
  // Der Termin kann in einem späteren Monat liegen — dann weiterblättern
  const findeTermin = async (seite, titel) => {
    for (let i = 0; i < 4; i++) {
      const id = await seite.evaluate((x) => { const el = [...document.querySelectorAll('.kal-liste [data-termin]')].find(e => e.innerText.includes(x)); return el ? el.dataset.termin : null; }, titel);
      if (id) return id;
      await seite.click('#kal-vor'); await t.geladen(seite);
    }
    throw new Error('Termin nicht gefunden: ' + titel);
  };

  t.abschnitt('Tagesübersicht: „Ist da" und „Abgeholt" mit einem Tipp');
  // Ausgangslage herstellen: An einem Betreuungstag haben die Beispieldaten Lina schon eingetragen
  await t.api(l, 'PUT', `/api/tag/${lina.id}`, { gebracht: null, abgeholt: null });
  await t.gehe(l, 'heute');
  await l.click(`${zeile(lina.id)} [data-jetzt="gebracht"]`);
  await t.sleep(500); await t.geladen(l);
  let s = await stand(lina.id);
  t.ok('„Ist da": Meldung nennt das Kind, der Server hat die Bringzeit', /Lina: ist da/.test(await t.meldung(l)) && /^\d\d:\d\d$/.test(s.anwesenheit.gebracht), s.anwesenheit);
  t.ok('die Zeile bietet jetzt „Abgeholt" an', await l.$eval(`${zeile(lina.id)} .heute-knopf`, e => e.textContent.trim()) === 'Abgeholt');
  await l.click(`${zeile(lina.id)} [data-jetzt="abgeholt"]`);
  await t.sleep(500); await t.geladen(l);
  s = await stand(lina.id);
  t.ok('„Abgeholt" geht auch in derselben Minute wie „Ist da"', !!s.anwesenheit.abgeholt && s.anwesenheit.abgeholt >= s.anwesenheit.gebracht, s.anwesenheit);
  t.ok('der Kopf zählt mit: 1 abgeholt', /1 abgeholt/.test(await t.text(l)), (await t.text(l)).slice(0, 120));
  // „Rückgängig" in der Meldung: ein Tipp daneben ist an der Tür schnell passiert
  await l.evaluate(() => { const k = [...document.querySelectorAll('.toast button')].filter(x => /Rückgängig/.test(x.textContent)).pop(); k.click(); });
  await t.sleep(500); await t.geladen(l);
  s = await stand(lina.id);
  t.ok('„Rückgängig" nimmt nur das Abholen zurück', !!(s.anwesenheit && s.anwesenheit.gebracht && !s.anwesenheit.abgeholt), s.anwesenheit);

  t.abschnitt('Tagesübersicht: Zeiten von Hand');
  await mehr(lina.id, 'Bring- und Abholzeit eintragen');
  await t.fuelle(l, '#an-gebracht', '14:00'); await t.fuelle(l, '#an-abgeholt', '08:00');
  await t.klick(l, 'Speichern');
  await t.sleep(400);
  t.ok('Abholen vor dem Bringen: Dialog bleibt offen und sagt es', /Abholzeit liegt vor der Bringzeit/.test(await t.dialogAuf(l)) && t.erwartet(/400/) === 1, await t.dialogAuf(l));
  await t.fuelle(l, '#an-gebracht', '07:45'); await t.fuelle(l, '#an-abgeholt', '14:15'); await t.fuelle(l, '#an-von', 'Tom Berger');
  await t.klick(l, 'Speichern');
  await t.dialogZu(l); await t.geladen(l);
  s = await stand(lina.id);
  t.ok('gespeichert: 07:45–14:15, abgeholt von Tom Berger', s.anwesenheit.gebracht === '07:45' && s.anwesenheit.abgeholt === '14:15' && s.anwesenheit.abgeholt_von === 'Tom Berger', s.anwesenheit);
  t.ok('die Zeile zeigt die Zeiten', /07:45–14:15/.test(await t.text(l, zeile(lina.id))), await t.text(l, zeile(lina.id)));
  t.fehlerfrei();

  t.abschnitt('Tagesübersicht: Die Mutter meldet, wer abholt — das Team hakt es ab');
  const ab = await t.api(m, 'POST', '/api/abholungen', { kind_id: emma.id, wer: 'Opa Karl', uhrzeit: '13:00' });
  await neuLaden(l, 'heute');
  t.ok('die Meldung steht in Emmas Zeile', /Opa Karl/.test(await t.text(l, zeile(emma.id))) && ab.status < 300, await t.text(l, zeile(emma.id)));
  const offen = (await l.$$('[data-abholung-gesehen]')).length;
  t.ok('der Zähler am Menüpunkt „Heute" zeigt, was noch abzuhaken ist', offen >= 1 && await l.$eval('#nav-badge-heute', e => e.textContent.trim()) === String(offen), offen);
  await l.click(`${zeile(emma.id)} [data-abholung-gesehen]`);
  await t.sleep(600); await t.geladen(l);
  t.ok('… und zählt nach „gesehen" einen weniger', await l.$eval('#nav-badge-heute', e => e.style.display === 'none' ? '0' : e.textContent.trim()) === String(offen - 1));
  t.ok('nach „gesehen" ist der Knopf weg, die Meldung bleibt stehen', !(await l.$(`${zeile(emma.id)} [data-abholung-gesehen]`)) && /Opa Karl/.test(await t.text(l, zeile(emma.id))));
  t.ok('beim Server: gesehen', !!(await t.api(m, 'GET', '/api/abholungen')).body.abholungen.find(a => a.wer === 'Opa Karl').gesehen);

  t.abschnitt('Tagesübersicht: Tagesnotiz, Vorrat und Krankmeldung über „⋯"');
  await mehr(emma.id, 'Tagesnotiz schreiben');
  await l.click('input[name="tn-essen"][value="gut"]');
  await t.fuelle(l, '#tn-von', '12:30'); await t.fuelle(l, '#tn-bis', '14:00');
  await t.fuelle(l, '#tn-text', 'Hat heute allein den Turm gebaut.');
  await t.klick(l, 'Speichern');
  await t.dialogZu(l);
  const tn = (await t.api(m, 'GET', `/api/tagesnotizen?kind_id=${emma.id}&von=${heute}&bis=${heute}`)).body.notizen[0];
  t.ok('die Mutter kann die Notiz lesen: gut gegessen, geschlafen, Text', !!tn && tn.essen === 'gut' && tn.schlaf_von === '12:30' && /Turm gebaut/.test(tn.text), tn);
  await neuLaden(m, 'start');
  t.ok('… und sie steht auf ihrer Startseite', /Turm gebaut/.test(await t.text(m)), (await t.text(m)).slice(0, 400));

  await neuLaden(l, 'heute');
  await mehr(emma.id, 'Die Eltern um etwas bitten');
  let d = await t.dialogAuf(l);
  t.ok('Bitte: das Kind ist schon angehakt, Vorschläge stehen da', await l.$eval(`.vr-kind[value="${emma.id}"]`, e => e.checked) && /Windeln/.test(d), d.slice(0, 200));
  await t.fuelle(l, '#vr-text', 'Sonnenhut');
  await t.klick(l, 'Bitten');
  await t.dialogZu(l);
  const bitte = (await t.api(m, 'GET', '/api/vorrat')).body.vorrat.find(v => v.text === 'Sonnenhut');
  t.ok('die Mutter sieht die Bitte — für Emma, offen', !!bitte && bitte.kind_id === emma.id && bitte.status === 'offen', bitte);

  await t.geladen(l);
  await mehr(noah.id, 'Krank oder abwesend eintragen');
  await t.fuelle(l, '#aw-kommentar', 'Mutter hat angerufen');
  await t.klick(l, 'Eintragen');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('Noah steht als krank in der Übersicht — ohne „Ist da"', /krank/.test(await t.text(l, zeile(noah.id))) && !(await l.$(`${zeile(noah.id)} [data-jetzt]`)), await t.text(l, zeile(noah.id)));
  t.fehlerfrei();

  t.abschnitt('Krank / Urlaub: neue Meldung der Eltern abhaken');
  await t.gehe(l, 'abwesenheit');
  t.ok('Finns Krankmeldung steht unter „Neu gemeldet"; der Zähler am Menü zeigt 1', /Neu gemeldet.*Finn Winter — Krank/.test(await t.text(l)) && await l.$eval('#nav-badge-abwesenheit', e => e.textContent.trim()) === '1', await l.$eval('#nav-badge-abwesenheit', e => e.textContent.trim()));
  await l.click('[data-gesehen]');
  await t.sleep(600); await t.geladen(l);
  t.ok('nach „Gesehen": nichts Neues mehr, Zähler weg', !/Neu gemeldet/.test(await t.text(l)) && await l.$eval('#nav-badge-abwesenheit', e => e.style.display) === 'none', (await t.text(l)).slice(0, 200));
  t.ok('Monatsübersicht steht da (fünf Kinder)', (await l.$$('.abwm tbody tr')).length === 5 || (await l.$$('.abwm-zeile')).length === 5 || /Emma.*Finn.*Lina.*Noah.*Paul/.test(await t.text(l, '.abwm')));
  t.fehlerfrei();

  t.abschnitt('Kalender: Termin anlegen');
  const d1 = werktagAb(9), d2 = werktagAb(16), d3 = werktagAb(40);
  await t.gehe(l, 'kalender');
  await l.click('#fab-new');
  await t.dialogAuf(l);
  await t.klick(l, 'Anlegen');
  await t.sleep(300);
  t.ok('ohne Titel und Tag: Dialog bleibt offen', /Neuer Termin/.test(await t.dialogAuf(l)) && !!(await l.$('.modal-overlay #tf-titel')));
  t.erwartet(/400/);
  await t.fuelle(l, '#tf-titel', 'Zoobesuch'); await t.fuelle(l, '#tf-datum', d1);
  await t.fuelle(l, '#tf-von', '09:30'); await t.fuelle(l, '#tf-ende', '12:00');
  await t.fuelle(l, '#tf-mit', 'Rucksack\nTrinkflasche');
  await t.fuelle(l, '#tf-zusage', true);
  t.ok('„Zusage bis" erscheint erst mit dem Haken', await l.$eval('#tf-frist-gruppe', e => !e.hidden));
  await t.klick(l, 'Anlegen');
  await t.dialogZu(l);
  let termine = (await t.api(m, 'GET', `/api/termine?von=${d1}&bis=${d1}`)).body.termine;
  const zoo = termine.find(x => x.titel === 'Zoobesuch');
  t.ok('die Mutter sieht ihn: Uhrzeit, zwei Dinge zum Mitbringen, Zusage erbeten', !!zoo && zoo.von_zeit === '09:30' && zoo.mitbringen.length === 2 && !!zoo.zusage, zoo);
  await t.geladen(l);
  const zooId = await findeTermin(l, 'Zoobesuch');
  t.ok('er steht im Kalender, mit dem Mitbringen', /Rucksack, Trinkflasche/.test(await t.text(l, `.kal-liste [data-termin="${zooId}"]`)), await t.text(l, `.kal-liste [data-termin="${zooId}"]`));

  t.abschnitt('Kalender: Serie anlegen, einen Termin daraus ändern, einen absagen');
  await t.gehe(l, 'kalender');
  await l.click('#fab-new');
  await t.dialogAuf(l);
  await t.fuelle(l, '#tf-titel', 'Musikgarten'); await t.fuelle(l, '#tf-datum', d2); await t.fuelle(l, '#tf-von', '10:00');
  t.ok('das Ende der Serie ist verborgen, solange „einmalig" gewählt ist', await l.$eval('#tf-serie-ende', e => e.hidden));
  await l.select('#tf-serie', 'weekly');
  await l.select('#tf-serie-art', 'count');
  t.ok('… und erscheint mit der Wiederholung; „nach einer Anzahl" zeigt das Zahlenfeld', await l.$eval('#tf-serie-ende', e => !e.hidden) && await l.$eval('#tf-serie-zahl', e => !e.hidden) && await l.$eval('#tf-serie-bis', e => e.hidden));
  await t.fuelle(l, '#tf-serie-zahl', '4');
  await t.klick(l, 'Anlegen');
  await t.dialogZu(l);
  const serie = async () => (await t.api(l, 'GET', `/api/termine?von=${d2}&bis=${tagPlus(d2, 60)}`)).body.termine.filter(x => /^Musikgarten/.test(x.titel));
  termine = await serie();
  t.ok('vier Termine im Wochenabstand', termine.length === 4 && termine[1].datum === tagPlus(d2, 7) && termine[3].datum === tagPlus(d2, 21), termine.map(x => x.datum));

  await t.geladen(l);
  let id = await findeTermin(l, 'Musikgarten');
  await l.click(`.kal-liste [data-termin="${id}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Ändern');
  t.ok('bei einer Serie fragt die App, was gemeint ist', /Was soll geändert werden\?/.test(await t.dialogAuf(l)));
  await t.klick(l, 'Nur diesen Termin');
  await l.waitForSelector('.modal-overlay #tf-titel');
  await t.fuelle(l, '#tf-titel', 'Musikgarten mit Konzert');
  await t.klick(l, 'Speichern');
  await t.dialogZu(l);
  termine = await serie();
  t.ok('nur der eine heißt anders', termine.filter(x => x.titel === 'Musikgarten mit Konzert').length === 1 && termine.filter(x => x.titel === 'Musikgarten').length === 3, termine.map(x => x.titel));

  await t.gehe(l, 'kalender');
  id = String(termine[3].id);
  await findeTermin(l, 'Musikgarten');
  for (let i = 0; i < 3 && !(await l.$(`.kal-liste [data-termin="${id}"]`)); i++) { await l.click('#kal-vor'); await t.geladen(l); }
  await l.click(`.kal-liste [data-termin="${id}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Absagen');
  t.ok('Absagen fragt bei einer Serie nach dem Umfang', /Was soll abgesagt werden\?/.test(await t.dialogAuf(l)));
  await t.klick(l, 'Nur diesen Termin');
  await t.dialogZu(l);
  termine = await serie();
  t.ok('drei bleiben, der abgesagte liegt im Papierkorb', termine.length === 3 && (await t.api(l, 'GET', '/api/papierkorb')).body.termine.some(x => String(x.id) === id), termine.map(x => x.datum));
  t.fehlerfrei();

  t.abschnitt('Kalender: „Betreuung fällt aus"');
  await t.gehe(l, 'kalender');
  await l.click('#kal-ausfall');
  d = await t.dialogAuf(l);
  t.ok('der Dialog sagt, dass sofort alle benachrichtigt werden', /sofort/.test(d) && /Eintragen und alle benachrichtigen/.test(d), d.slice(0, 200));
  await t.klick(l, 'Fortbildung');
  t.ok('ein Tipp auf den Grund füllt das Feld', await l.$eval('#tf-titel', e => e.value) === 'Fortbildung');
  await t.fuelle(l, '#tf-datum', d3);
  await t.klick(l, 'Eintragen und alle benachrichtigen');
  await t.dialogZu(l);
  const zu = (await t.api(m, 'GET', `/api/termine?von=${d3}&bis=${d3}`)).body.termine.find(x => x.art === 'geschlossen');
  t.ok('die Mutter sieht den Schließtag', !!zu && zu.titel === 'Fortbildung' && !zu.von_zeit, zu);
  await t.gehe(l, 'heute/' + d3);
  const zuText = await t.text(l);
  t.ok('die Tagesübersicht dieses Tages sagt „Geschlossen", und niemand ist gebucht', /Geschlossen — Fortbildung/.test(zuText) && (zuText.match(/nicht gebucht/g) || []).length === 5 && !(await l.$('.heute-knopf')), zuText.slice(0, 300));
  t.fehlerfrei();

  t.abschnitt('Familie, Kind und Zugang anlegen — und mit dem neuen Zugang anmelden');
  await t.gehe(l, 'familien');
  await l.click('#familie-neu');
  await t.dialogAuf(l);
  await t.klick(l, 'Anlegen');
  await t.sleep(300);
  t.ok('ohne Namen: Hinweis im Dialog', /Bitte gib der Familie einen Namen/.test(await t.dialogAuf(l)));
  await t.fuelle(l, '#fa-name', 'Familie Probe');
  await t.klick(l, 'Anlegen');
  await t.dialogZu(l); await t.geladen(l);
  const fam = (await t.api(l, 'GET', '/api/familien')).body.familien.find(f => f.name === 'Familie Probe');
  t.ok('die Familie steht in der Liste, noch leer', !!fam && /noch kein Kind/.test(await t.text(l, `[data-familie="${fam.id}"]`)), await t.text(l, `[data-familie="${fam.id}"]`));

  await l.click(`[data-familie="${fam.id}"] [data-akt="kind-neu"]`);
  await t.dialogAuf(l);
  await t.fuelle(l, '#kf-vorname', 'Mia'); await t.fuelle(l, '#kf-nachname', 'Probe'); await t.fuelle(l, '#kf-geburt', '2024-05-05');
  await l.click('#kf-alle');
  await l.evaluate(() => { const h = document.querySelector('.kf-tag[data-tag="5"]'); h.click(); });   // freitags nicht
  t.ok('Haken weg sperrt die Uhrzeiten dieses Tages', await l.$eval('.kf-zeit[data-tag="5"]', e => e.disabled));
  await t.fuelle(l, '#kf-allergien', 'Kiwi');
  await t.klick(l, 'Anlegen');
  await t.dialogZu(l); await t.geladen(l);
  const mia = (await t.api(l, 'GET', '/api/kinder')).body.kinder.find(k => k.vorname === 'Mia');
  t.ok('Mia ist angelegt: Mo–Do gebucht, Allergie eingetragen', !!mia && Object.keys(mia.zeiten).length === 4 && !mia.zeiten[5] && mia.allergien === 'Kiwi' && mia.familie_id === fam.id, mia);
  t.ok('… und steht bei ihrer Familie', /Mia Probe/.test(await t.text(l, `[data-familie="${fam.id}"]`)));

  await l.click(`[data-familie="${fam.id}"] [data-akt="konto-neu"]`);
  await t.dialogAuf(l);
  await l.type('#ko-name', 'Tina Probe');
  t.ok('der Benutzername folgt dem Namen', await l.$eval('#ko-user', e => e.value) === 'tina.probe', await l.$eval('#ko-user', e => e.value));
  t.ok('die richtige Familie ist vorgewählt; ein Startpasswort ist vorgeschlagen', await l.$eval('#ko-familie', e => e.selectedOptions[0].textContent) === 'Familie Probe' && (await l.$eval('#ko-pw', e => e.value)).length >= 10);
  const startPw = await l.$eval('#ko-pw', e => e.value);
  await t.klick(l, 'Anlegen');
  await t.sleep(600);
  d = await t.dialogAuf(l);
  t.ok('danach stehen die Zugangsdaten zum Weitergeben da', /tina\.probe/.test(d) && d.includes(startPw) && /nur jetzt/.test(d));
  await t.klick(l, 'Schließen');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('das Konto steht bei der Familie, mit der Marke „Startpasswort"', /Tina Probe.*Startpasswort/.test(await t.text(l, `[data-familie="${fam.id}"]`)), await t.text(l, `[data-familie="${fam.id}"]`));

  const tina = await t.anmelden('tina.probe', { passwort: startPw });
  let text = await t.text(tina);
  const karten = await tina.$$eval('.start-kind-name', ns => ns.map(n => n.textContent.trim()));
  // Von den anderen Kindern steht bei ihr nur, was deren Eltern freigegeben haben: Pauls Geburtstag (Beispieldaten)
  const ohneGeburtstage = text.replace(/Geburtstage.*$/, '');
  t.ok('Tina kann sich anmelden und sieht Mia — und nur Mia', JSON.stringify(karten) === '["Mia"]' && !/Emma|Finn|Lina|Noah|Paul/.test(ohneGeburtstage), text.slice(0, 300));
  t.ok('… von den anderen Kindern nur den freigegebenen Geburtstag („Paul wird 1"), sonst keinen', /Paul wird 1/.test(text) && !/Emma wird|Finn wird|Lina wird|Noah wird/.test(text), text.slice(-300));
  t.ok('die App bittet sie, das Startpasswort zu ändern', /Dein Passwort hat jemand für dich vergeben/.test(text));
  t.fehlerfrei();

  t.abschnitt('Zugang sperren und Sperre aufheben');
  const tinaId = (await t.api(l, 'GET', '/api/users')).body.users.find(u => u.username === 'tina.probe').id;
  await l.click(`[data-konto="${tinaId}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Sperren');
  t.ok('Sperren fragt nach und sagt, dass nichts gelöscht wird', /Nichts wird gelöscht/.test(await t.dialogAuf(l)));
  await t.klick(l, 'Sperren');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('Marke „gesperrt" am Konto', /Tina Probe.*gesperrt/.test(await t.text(l, `[data-familie="${fam.id}"]`)));
  const raus = await t.api(tina, 'GET', '/api/start');
  t.ok('Tinas offene Sitzung kommt sofort nicht mehr an den Server', raus.status === 401 || raus.status === 403, raus.status);
  t.erwartet(/40[13]/);
  await l.click(`[data-konto="${tinaId}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Sperre aufheben');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('Sperre aufgehoben', !/gesperrt/.test(await t.text(l, `[data-familie="${fam.id}"]`)));

  t.abschnitt('Familie in den Papierkorb und zurück');
  await l.click(`[data-familie="${fam.id}"] [data-akt="familie-weg"]`);
  d = await t.dialogAuf(l);
  t.ok('die Rückfrage nennt, was passiert (Mia verschwindet aus den Listen)', /Mia verschwindet/.test(d), d);
  await l.click('.modal-overlay [data-act="ok"]');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('weg aus der Familienliste und aus der Kinderliste', !(await l.$(`[data-familie="${fam.id}"]`)) && !(await t.api(l, 'GET', '/api/kinder')).body.kinder.some(k => k.vorname === 'Mia'));
  const ohne = await t.text(l, '#familien-ohne');
  t.ok('ihr Zugang steht solange unter „Zugänge ohne Familie" — mit dem Hinweis, wo die Familie liegt', /Tina/.test(ohne) && /Familie im Papierkorb: Familie Probe/.test(ohne), ohne);
  await t.gehe(l, 'papierkorb');
  t.ok('liegt im Papierkorb', /Familie Probe/.test(await t.text(l)));
  await l.click(`.pk-zeile[data-art="familie"][data-id="${fam.id}"] [data-akt="zurueck"]`);
  await t.sleep(600); await t.geladen(l);
  t.ok('wiederhergestellt: Mia ist zurück', (await t.api(l, 'GET', '/api/kinder')).body.kinder.some(k => k.vorname === 'Mia') && !/Familie Probe/.test(await t.text(l)));
  t.fehlerfrei();

  t.abschnitt('Ein Konto löschen — direkt, ohne es vorher zu sperren');
  await t.gehe(l, 'familien');
  const tinaNeu = await t.anmelden('tina.probe', { passwort: startPw });
  await l.click(`[data-konto="${tinaId}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Konto löschen');
  let frage = await t.dialogAuf(l);
  t.ok('die Rückfrage sagt, dass die Kinder und alles über sie bleiben', /Kinder und alles, was über sie geführt wird/.test(frage) && /bleiben/.test(frage), frage);
  await t.klick(l, 'Konto löschen');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('das Konto steht nicht mehr bei der Familie — das Kind schon', !/Tina Probe/.test(await t.text(l, `[data-familie="${fam.id}"]`)) && /Mia Probe/.test(await t.text(l, `[data-familie="${fam.id}"]`)));
  const tinaRaus = await t.api(tinaNeu, 'GET', '/api/start');
  t.ok('Tinas offene Sitzung gilt sofort nicht mehr', tinaRaus.status === 401, tinaRaus.status);
  t.erwartet(/401/);
  t.ok('Mia und ihre Familie gibt es weiter', (await t.api(l, 'GET', '/api/kinder')).body.kinder.some(k => k.vorname === 'Mia'));
  t.fehlerfrei();

  t.abschnitt('Teamkonto anlegen');
  await t.gehe(l, 'team');
  await l.click('#team-neu');
  await t.dialogAuf(l);
  await l.type('#ko-name', 'Ben Beispiel');
  t.ok('Vorgabe: Betreuer/in, die Einzelrechte stehen zur Wahl; „Administrator" bietet die Leitung nicht an',
    await l.$eval('#ko-rolle', e => e.value === 'betreuer' && ![...e.options].some(o => o.value === 'admin')) && await l.$eval('#ko-rechte', e => !e.hidden));
  await l.click('.ko-recht[value="can_kinder"]');
  const benPw = await l.$eval('#ko-pw', e => e.value);
  await t.klick(l, 'Anlegen');
  await t.sleep(600);
  await t.dialogAuf(l);
  await t.klick(l, 'Schließen');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('steht in der Teamliste', /Ben Beispiel Betreuer\/in/.test(await t.text(l)), (await t.text(l)).slice(0, 300));
  const ben = await t.anmelden('ben.beispiel', { passwort: benPw });
  await t.gehe(ben, 'familien');
  t.ok('Ben darf Familien pflegen (Recht „Kinder"), aber keinen Aushang schreiben', !!(await ben.$('#familie-neu')));
  await t.gehe(ben, 'bulletin');
  t.ok('… kein Plus-Knopf am Brett', !(await ben.$('#fab-new')));
  t.fehlerfrei();

  t.abschnitt('Aushang: Krankheit in der Gruppe — ohne Namen');
  await t.gehe(l, 'bulletin');
  await l.click('#fab-new');
  await l.waitForSelector('#bulletin-form');
  await l.click('input[name="bf-art"][value="krankheit"]');
  t.ok('die Auswahl der Krankheit erscheint', await l.$eval('#bf-krankheit-gruppe', e => !e.hidden));
  const krankheit = await l.$eval('#bf-krankheit', e => e.options[1].value);
  await l.select('#bf-krankheit', krankheit);
  const vorlage = await l.evaluate(() => ({ titel: document.getElementById('bf-title').value, text: document.getElementById('bf-text').value, bis: document.getElementById('bf-auto').value }));
  t.ok('Überschrift, Text und Ablauf sind vorbelegt', vorlage.titel.includes(krankheit) && vorlage.text.length > 40 && vorlage.bis > heute, vorlage);
  t.ok('der Text nennt kein Kind', !/Emma|Paul|Finn|Lina|Noah|Sommer|Winter|Berger|Klee/.test(vorlage.titel + vorlage.text), vorlage.text);
  await l.click('#bulletin-form button[type=submit]');
  await t.sleep(600); await t.geladen(l);
  t.ok('hängt am Brett', (await t.text(l)).includes(vorlage.titel), (await t.text(l)).slice(0, 200));
  t.ok('die Mutter sieht ihn, als Krankheitshinweis', (await t.api(m, 'GET', '/api/bulletin')).body.entries.some(e => e.title === vorlage.titel && e.art === 'krankheit'));

  t.abschnitt('Aushang: mit Lesebestätigung, und einer nur fürs Team');
  await l.click('#fab-new');
  await l.waitForSelector('#bulletin-form');
  await t.fuelle(l, '#bf-title', 'Schließzeiten im Sommer'); await t.fuelle(l, '#bf-text', 'Vom 3. bis 21. August ist geschlossen.');
  await t.fuelle(l, '#bf-bestaetigen', true);
  await l.click('#bulletin-form button[type=submit]');
  await t.sleep(600); await t.geladen(l);
  const sommer = (await t.api(m, 'GET', '/api/bulletin')).body.entries.find(e => e.title === 'Schließzeiten im Sommer');
  t.ok('Lesestand am Aushang: noch keine Familie hat bestätigt', /0 von \d Familien haben bestätigt/.test(await t.text(l, `.bulletin-card[data-id="${sommer.id}"]`) || await t.text(l)), (await t.text(l)).slice(0, 300));
  await t.api(m, 'POST', `/api/bulletin/${sommer.id}/bestaetigen`);
  await neuLaden(l, 'bulletin');
  t.ok('nachdem die Mutter bestätigt hat: 1 von …', /1 von \d Familien haben bestätigt/.test(await t.text(l)), (await t.text(l)).slice(0, 300));

  await l.click('#fab-new');
  await l.waitForSelector('#bulletin-form');
  await t.fuelle(l, '#bf-title', 'Schlüssel für den Keller'); await t.fuelle(l, '#bf-team', true);
  t.ok('„nur Team" blendet die Lesebestätigung aus und sagt, an wen es geht', await l.$eval('#bf-bestaetigen-zeile', e => e.hidden) && /nur ans Team/.test(await t.text(l, '#bf-wer')));
  await l.click('#bulletin-form button[type=submit]');
  await t.sleep(600); await t.geladen(l);
  t.ok('das Team sieht ihn, die Mutter nicht', /Schlüssel für den Keller/.test(await t.text(l)) && !(await t.api(m, 'GET', '/api/bulletin')).body.entries.some(e => /Schlüssel/.test(e.title)));
  t.fehlerfrei();

  t.abschnitt('Steckbrief: Stammdaten ändern');
  await t.gehe(l, 'kinder/' + emma.id);
  await l.click('#kind-stamm');
  await t.dialogAuf(l);
  await t.fuelle(l, '#kf-hinweise', 'Schläft nur mit Schnuffeltuch.');
  const vorher = (await l.$$('.kf-einw:checked')).length;
  await l.evaluate(() => { const frei = [...document.querySelectorAll('.kf-einw')].find(e => !e.checked); if (frei) frei.click(); });
  await t.klick(l, 'Speichern');
  await t.dialogZu(l); await t.geladen(l);
  const emmaNeu = (await t.api(l, 'GET', `/api/kinder/${emma.id}`)).body.kind;
  t.ok('gespeichert: Hinweis und eine Einwilligung mehr', emmaNeu.hinweise === 'Schläft nur mit Schnuffeltuch.' && emmaNeu.einwilligungen.length === vorher + 1, emmaNeu.einwilligungen);
  t.ok('der Steckbrief zeigt es sofort', /Schnuffeltuch/.test(await t.text(l)));
  t.fehlerfrei();

  t.abschnitt('Einstellungen der Betreuung');
  await t.gehe(l, 'settings');
  await t.fuelle(l, '#s-betreuung-von', '07:30');
  await t.fuelle(l, '#s-vorrat', (await l.$eval('#s-vorrat', e => e.value)) + '\nGummistiefel');
  await l.click('#settings-form button[type=submit]');
  await t.sleep(700);
  t.ok('gespeichert', /Einstellungen gespeichert/.test(await t.meldung(l)), await t.meldung(l));
  await t.neuLaden(l);
  t.ok('nach neu Laden stehen die Werte noch da', await l.$eval('#s-betreuung-von', e => e.value) === '07:30' && /Gummistiefel/.test(await l.$eval('#s-vorrat', e => e.value)));
  await t.gehe(l, 'vorrat');
  await l.click('#vorrat-neu');
  t.ok('der neue Vorschlag steht im Dialog „Bitte mitbringen"', /Gummistiefel/.test(await t.dialogAuf(l)));
  await t.klick(l, 'Abbrechen');
  await t.dialogZu(l);
  t.fehlerfrei();

  t.abschnitt('Dokumente: Ordner für Eltern freigeben und wieder sperren');
  await t.gehe(l, 'documents');
  const ordner = await l.$eval('.doc-folder-freigabe[data-frei="0"]', e => e.dataset.name);
  await l.click('.doc-folder-freigabe[data-frei="0"]');
  d = await t.dialogAuf(l);
  t.ok('die Rückfrage sagt deutlich, dass ALLE Eltern alles darin sehen', /ALLE Eltern/.test(d), d);
  await t.klick(l, 'Freigeben');
  await t.dialogZu(l); await t.sleep(400); await t.geladen(l);
  await neuLaden(m, 'documents');
  t.ok(`die Mutter sieht jetzt den Ordner „${ordner}"`, (await t.text(m)).includes(ordner), await t.text(m));
  await l.evaluate((n) => { [...document.querySelectorAll('.doc-folder-freigabe[data-frei="1"]')].find(b => b.dataset.name === n).click(); }, ordner);
  await t.dialogAuf(l);
  await t.klick(l, 'Aufheben');
  await t.dialogZu(l); await t.sleep(400);
  await neuLaden(m, 'documents');
  t.ok('nach „Freigabe aufheben" nicht mehr', !(await t.text(m)).replace('Für Eltern', '').includes(ordner), await t.text(m));
  t.fehlerfrei();

  t.abschnitt('Notizen des Teams');
  await t.gehe(l, 'notes');
  await l.click('#fab-new');
  await l.waitForSelector('#nf-title');
  await l.type('#nf-title', 'Bastelnachmittag: Einkaufsliste');
  await l.click('#note-form button[type=submit]');
  await l.waitForSelector('.ql-editor', { timeout: 10000 });
  t.ok('die neue Notiz öffnet sich im Editor', /#\/notes\/\d+$/.test(l.url()), l.url());
  await l.click('.ql-editor');
  await l.keyboard.type('Tonpapier, Kleber, Glitzer');
  await t.sleep(2500);
  await t.gehe(l, 'notes');
  t.ok('sie steht in der Liste', /Bastelnachmittag: Einkaufsliste/.test(await t.text(l)), (await t.text(l)).slice(0, 300));
  const notiz = (await t.api(l, 'GET', '/api/notes')).body;
  const eintrag = (notiz.notes || notiz).find(n => n.title === 'Bastelnachmittag: Einkaufsliste');
  await t.gehe(l, 'notes/' + eintrag.id); await t.neuLaden(l);
  await l.waitForSelector('.ql-editor', { timeout: 10000 });
  await t.sleep(1200);
  t.ok('der Text ist nach neu Laden noch da (gespeichert)', /Tonpapier, Kleber, Glitzer/.test(await t.text(l, '.ql-editor')), await t.text(l, '.ql-editor'));
  t.ok('Eltern kommen an die Notizen nicht heran', (await t.api(m, 'GET', '/api/notes')).status === 403);
  t.erwartet(/403/);
  t.fehlerfrei();

  t.abschnitt('Nachrichten: das Team schreibt einer Familie');
  await t.gehe(l, 'nachrichten');
  t.ok('je Familie ein Faden; Familie Sommer steht da', /Familie Sommer/.test(await t.text(l)));
  await l.click(`a.faden-zeile[href="#/nachrichten/${emma.familie_id}"]`);
  await t.sleep(300); await t.geladen(l);
  await l.type('#faden-text', 'Emma hat heute ihre Mütze hier vergessen.');
  await l.click('#faden-senden');
  await t.sleep(600);
  t.ok('steht im Verlauf', /Mütze hier vergessen/.test(await t.text(l, '#faden-verlauf')));
  const faden = (await t.api(m, 'GET', `/api/nachrichten/${emma.familie_id}`)).body;
  t.ok('die Mutter bekommt sie — mit dem Namen der Absenderin', (faden.nachrichten || []).some(n => /Mütze/.test(n.text) && /Sabine Lindner/.test(n.von || n.name || n.autor || '')), (faden.nachrichten || []).slice(-1));
  await t.gehe(l, 'nachrichten');
  t.ok('die Übersicht zeigt die letzte Nachricht des Fadens', /Mütze hier vergessen/.test(await t.text(l)), (await t.text(l)).slice(0, 300));
  t.fehlerfrei();

  await t.ende();
})();
