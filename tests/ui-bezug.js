// Bezugspersonen und „Wer holt ab?" in der Oberfläche — im echten Browser, mit mehreren Menschen gleichzeitig.
//   node tests/ui-bezug.js
// Der Weg: Die Leitung trägt einen Opa ein und gibt ihm einen Zugang → er meldet sich an und sieht, was die Haken
// erlauben → die Mutter fragt „Wer kann abholen?" → die Oma sieht die Frage von selbst und übernimmt → alle sehen es.
// Dazu die Bitte der Betreuung („hat Fieber") und das Konto mit zwei Verbindungen.
(async () => {
  const t = await require('./hilfen/browser')('ui-bezug', 3413);
  const kommt = async (seite, bedingung, ...werte) => { try { await seite.waitForFunction(bedingung, { timeout: 6000 }, ...werte); return true; } catch (_) { return false; } };
  const steht = (seite, auswahl, muster) => kommt(seite, (a, mu) => { const el = document.querySelector(a); return !!el && new RegExp(mu).test(el.innerText.replace(/\s+/g, ' ')); }, auswahl, muster);
  const zahl = (seite, name) => seite.$eval('#nav-badge-' + name, e => e.style.display === 'none' ? 0 : Number(e.textContent.trim()));
  const menue = (seite) => t.text(seite, '.sidebar');

  const l = await t.anmelden('leitung', { breite: 1200 });
  const familien = (await t.api(l, 'GET', '/api/familien')).body.familien;
  const klee = familien.find(f => f.name === 'Familie Klee'), sommer = familien.find(f => f.name === 'Familie Sommer'), berger = familien.find(f => f.name === 'Familie Berger');
  const kinder = (await t.api(l, 'GET', '/api/kinder')).body.kinder;
  const paul = kinder.find(k => k.vorname === 'Paul'), lina = kinder.find(k => k.vorname === 'Lina'), noah = kinder.find(k => k.vorname === 'Noah');

  // ── 1. Eintragen und Zugang geben ───────────────────────────────────────────────────────────
  t.abschnitt('Leitung: Bezugsperson eintragen und ihr einen Zugang geben');
  await t.gehe(l, 'familien');
  let text = await t.text(l, `[data-familie="${sommer.id}"]`);
  t.ok('die Familienkarte führt Eltern und Bezugspersonen getrennt', /ELTERN.*Maria Sommer/i.test(text) && /BEZUGSPERSONEN.*Helga Sommer.*Oma/i.test(text) && /Wilma Winter.*Freundin der Familie/.test(text), text);
  await l.click(`[data-familie="${klee.id}"] [data-akt="bezug-neu"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Anlegen');
  t.ok('ohne Namen geht es nicht', /wie die Person heißt/.test(await t.dialogAuf(l)));
  await l.type('#bz-name', 'Otto Klee');
  await l.type('#bz-beziehung', 'Opa');
  await l.type('#bz-telefon', '0000 909090');
  t.ok('Vorgabe: darf abholen; in der App Kalender und Aushänge — nicht melden, Nachrichten, Tagesnotiz',
    await l.$eval('#bz-abholen', e => e.checked) && JSON.stringify(await l.$$eval('.bz-recht', hs => hs.filter(h => h.checked).map(h => h.value).sort())) === JSON.stringify(['aushang', 'kalender']),
    await l.$$eval('.bz-recht', hs => hs.map(h => [h.value, h.checked])));
  t.ok('„sieht Allergien" kann die Leitung nicht anhaken — der Dialog sagt, dass das die Eltern entscheiden',
    !(await l.$('.bz-recht[value="gesundheit"]')) && /Allergien, Hinweise und Kinderarzt: Das entscheiden die Eltern selbst/.test((await t.text(l, '#bz-gesundheit-stand')).replace(/\s+/g, ' ')), await t.text(l, '#bz-gesundheit-stand'));
  await t.klick(l, 'Anlegen');
  await t.dialogZu(l); await t.geladen(l);
  text = await t.text(l, `[data-familie="${klee.id}"]`);
  t.ok('Otto steht bei Familie Klee — „ohne Zugang"', /Otto Klee.*Opa.*ohne Zugang/.test(text), text);

  await t.klick(l, 'Otto Klee', `[data-familie="${klee.id}"]`);
  let d = await t.dialogAuf(l);
  t.ok('das Menü bietet: ändern, Zugang anlegen, vorhandenen verbinden, entfernen', /Angaben und Rechte ändern/.test(d) && /Zugang anlegen/.test(d) && /Vorhandenen Zugang verbinden/.test(d) && /Bezugsperson entfernen/.test(d), d);
  await t.klick(l, 'Zugang anlegen');
  d = await t.dialogAuf(l);
  t.ok('der Zugang ist vorbelegt: Name vom Eintrag, Benutzername folgt, Startpasswort vorgeschlagen — keine Familienwahl (er wird ja nirgends Eltern)',
    /Zugang für Otto Klee/.test(d) && await l.$eval('#ko-name', e => e.value) === 'Otto Klee' && await l.$eval('#ko-user', e => e.value) === 'otto.klee'
    && (await l.$eval('#ko-pw', e => e.value)).length >= 10 && !(await l.$('#ko-familie')), d);
  const startPw = await l.$eval('#ko-pw', e => e.value);
  await t.klick(l, 'Anlegen');
  await t.sleep(600);
  d = await t.dialogAuf(l);
  t.ok('danach stehen die Zugangsdaten zum Weitergeben da', /otto\.klee/.test(d) && d.includes(startPw), d);
  await t.klick(l, 'Schließen');
  await t.dialogZu(l); await t.geladen(l);
  text = await t.text(l, `[data-familie="${klee.id}"]`);
  t.ok('an der Karte steht jetzt sein Benutzername; bei „Eltern" steht er NICHT', /Otto Klee.*Opa.*otto\.klee/.test(text) && /ELTERN noch kein Zugang/i.test(text), text);
  t.fehlerfrei();

  // ── 2. Was der Opa sieht ────────────────────────────────────────────────────────────────────
  t.abschnitt('Der Opa meldet sich an');
  const o = await t.anmelden('otto.klee', { passwort: startPw });
  text = await t.text(o);
  t.ok('Startseite: Noah, „Familie Klee · du bist Bezugsperson", Knopf „Ich hole ab" — kein „Krank melden"',
    /Noah/.test(text) && /Familie Klee · du bist Bezugsperson/.test(text) && /Ich hole ab/.test(text) && !/Krank melden|Urlaub melden|Wer holt ab\?/.test(text), text.slice(0, 500));
  let m = await menue(o);
  t.ok('Menü: steht „Bezugsperson"; Kalender, Aushänge, Kinder — keine Nachrichten, kein Melden, keine Tagesnotizen, kein „Bitte mitbringen"',
    /Bezugsperson/.test(m) && /Kalender/.test(m) && /Aushänge/.test(m) && /Kind/.test(m) && !/Nachrichten|Krank|Tagesnotizen|mitbringen|Stundennachweis|Familien/.test(m), m);
  await t.gehe(o, 'nachrichten');
  t.ok('ruft er die Adresse trotzdem auf, landet er auf der Startseite', /Hallo, Otto/.test(await t.text(o)), (await t.text(o)).slice(0, 200));
  await t.gehe(o, 'kinder');
  text = await t.text(o);
  t.ok('Steckbrief: Noah, lesend — kein „Ändern"', /Noah/.test(text) && !(await o.$('#kind-gesundheit')) && !(await o.$('#kind-kontakte')), text.slice(0, 300));
  t.ok('… statt Allergien und Hinweisen steht dort, dass die Eltern sie freigeben können', !!(await o.$('#kind-gesundheit-gesperrt')) && /Die Eltern können sie für dich freigeben/.test(text) && !/Kinderarzt/.test(text), text.slice(0, 600));
  await t.gehe(o, 'konto');
  text = await t.text(o);
  t.ok('„Mein Konto" sagt, wozu er gehört und was er dort darf', /Bezugsperson bei.*Familie Klee.*Noah/.test(text) && /Dort darfst du/.test(text), text.slice(0, 600));
  t.fehlerfrei();

  t.abschnitt('Die Leitung gibt ihm einen Haken mehr — und nimmt ihn wieder');
  await t.gehe(o, 'start');
  await t.gehe(l, 'familien');
  await t.klick(l, 'Otto Klee', `[data-familie="${klee.id}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Angaben und Rechte ändern');
  d = await t.dialogAuf(l);
  t.ok('der Dialog nennt den Zugang; der Name ist dort festgelegt', /Zugang „otto\.klee"/.test(d) && await l.$eval('#bz-name', e => e.readOnly));
  await l.click('.bz-recht[value="nachrichten"]');
  await l.click('.bz-recht[value="melden"]');
  await t.klick(l, 'Speichern');
  await t.dialogZu(l);
  t.ok('beim Opa erscheinen „Nachrichten" und „Krank / Urlaub melden" im Menü — ohne neu zu laden',
    await kommt(o, () => /Nachrichten/.test(document.querySelector('.sidebar').innerText) && /Krank/.test(document.querySelector('.sidebar').innerText)), await menue(o));
  t.ok('… und auf der Startseite der Knopf „Krank melden"', await steht(o, '.main', 'Krank melden'));
  await t.gehe(o, 'nachrichten');
  t.ok('Nachrichten: der Faden der Familie Klee', /Nachrichten an die Betreuung/.test(await t.text(o)), (await t.text(o)).slice(0, 200));
  const opaEintrag = (await t.api(l, 'GET', `/api/familien/${klee.id}/bezugspersonen`)).body.bezugspersonen[0];
  await t.api(l, 'PUT', `/api/familien/bezugspersonen/${opaEintrag.id}`, { rechte: { nachrichten: false, melden: false } });
  t.ok('Haken weg: Er wird aus dem Faden auf die Startseite gesetzt, das Menü ist wieder kurz',
    await kommt(o, () => /Hallo, Otto/.test(document.querySelector('.main').innerText) && !/Nachrichten/.test(document.querySelector('.sidebar').innerText)), (await t.text(o)).slice(0, 200) + ' | ' + await menue(o));
  t.erwartet(/40[34]/);
  t.fehlerfrei();

  // ── 3. Wer holt ab? ─────────────────────────────────────────────────────────────────────────
  t.abschnitt('„Wer kann abholen?" — die Mutter fragt, die Oma übernimmt');
  const ma = await t.anmelden('maria.sommer');
  const h = await t.anmelden('helga.sommer');
  const w = await t.anmelden('wilma.winter');
  await t.gehe(l, 'heute');
  text = await t.text(w);
  t.ok('Wilma (Mutter von Finn, Freundin bei Familie Sommer) sieht drei Kinder — die fremden mit dem Vermerk',
    /Finn/.test(text) && /Emma Familie Sommer · du bist Bezugsperson/.test(text) && /Paul Familie Sommer · du bist Bezugsperson/.test(text) && !/Finn Familie Winter · du bist/.test(text), text.slice(0, 500));
  t.ok('… im Menü steht bei ihr „Eltern"', /Wilma Winter Eltern/.test(await menue(w)), await menue(w));

  // ── Geburtstage: nur mit Freigabe — jeder für sich und sein Kind ──
  // Beispieldaten: Pauls Eltern haben seinen Geburtstag freigegeben (in 4 Tagen), die Leitung ihren eigenen (in 6 Tagen);
  // Maria hat ihren hinterlegt, aber nicht freigegeben (in 2 Tagen).
  text = await t.text(h);
  t.ok('die Oma sieht die freigegebenen Geburtstage: „Paul wird 1" und „Sabine Lindner hat Geburtstag" — nicht den der Mutter',
    /Geburtstage[\s\S]*Paul wird 1/.test(text) && /Sabine Lindner hat Geburtstag/.test(text) && !/Maria Sommer hat Geburtstag/.test(text), text.slice(-400));
  t.ok('eine andere Familie sieht Pauls freigegebenen Geburtstag ebenfalls', /Paul wird 1/.test(await t.text(w)), (await t.text(w)).slice(-300));
  await t.gehe(l, `kinder/${paul.id}`);
  text = await t.text(l);
  t.ok('die Leitung sieht im Steckbrief den Stand — einen Haken zum Freigeben hat sie nicht', /Geburtstag im Kalender für alle sichtbar — von den Eltern freigegeben/.test(text) && !(await l.$('#kind-geburtstag-zeigen')), text.slice(0, 500));
  await t.gehe(ma, 'kinder');
  await t.klick(ma, 'Paul Sommer');
  await t.geladen(ma);
  t.ok('im Steckbrief der Mutter: der Haken „Pauls Geburtstag im Kalender für alle zeigen" — gesetzt', /Pauls Geburtstag im Kalender für alle zeigen/.test(await t.text(ma)) && await ma.$eval('#kind-geburtstag-zeigen', e => e.checked));
  await ma.click('#kind-geburtstag-zeigen');
  await t.sleep(500); await t.geladen(ma);
  t.ok('sie nimmt ihn weg: Rückmeldung, und am Server steht es', /Zurückgenommen/.test(await t.meldung(ma)) && (await t.api(ma, 'GET', `/api/kinder/${paul.id}`)).body.kind.geburtstag_zeigen === false, await t.meldung(ma));
  t.ok('bei der Oma und bei der anderen Familie verschwindet „Paul wird 1" von selbst',
    await kommt(h, () => !/Paul wird/.test(document.querySelector('.main').innerText)) && await kommt(w, () => !/Paul wird/.test(document.querySelector('.main').innerText)), (await t.text(h)).slice(-300));
  await t.gehe(ma, 'start');
  t.ok('die Mutter selbst sieht ihn weiter', /Paul wird 1/.test(await t.text(ma)));
  await t.gehe(l, 'kinder');
  text = await t.text(l);
  t.ok('das Team sieht ihn ohnehin (es führt den Steckbrief)', /Paul Sommer/.test(text));
  await t.gehe(ma, 'konto');
  await ma.waitForSelector('#geburtstag-form', { timeout: 8000 });
  text = await t.text(ma, '#konto-geburtstag');
  t.ok('„Mein Konto": Karte „Mein Geburtstag" — Tag und Monat, kein Jahr; hinterlegt, aber nicht freigegeben',
    /nur Tag und Monat, kein Jahr/.test(text) && Number(await ma.$eval('#gb-tag', e => e.value)) >= 1 && !(await ma.$eval('#gb-zeigen', e => e.checked)) && !(await ma.$('#konto-geburtstag input[type=date]')), text);
  await ma.click('#gb-zeigen');
  await ma.click('#geburtstag-form button[type=submit]');
  await t.sleep(400);
  t.ok('sie gibt ihren eigenen frei: bei der Oma erscheint „Maria Sommer hat Geburtstag" von selbst',
    /steht jetzt für alle im Kalender/.test(await t.meldung(ma)) && await steht(h, '.main', 'Maria Sommer hat Geburtstag'), (await t.text(h)).slice(-300));
  await t.gehe(h, 'konto');
  await h.waitForSelector('#geburtstag-form', { timeout: 8000 });
  text = await t.text(h);
  t.ok('auch die Oma hat unter „Mein Konto" ihre Kontaktdaten und ihren Geburtstag — mit dem passenden Hinweis',
    /Meine Kontaktdaten/.test(text) && /wenn du abholst oder im Notfall/.test(text) && /Mein Geburtstag/.test(text) && !/Vornamen meines Kindes/.test(text), text.slice(0, 300));
  await h.type('#kk-telefon', '0000 121212');
  await h.click('#kontakt-profil-form button[type=submit]');
  await t.sleep(400);
  const beiLeitung = (await t.api(l, 'GET', `/api/familien/${sommer.id}/bezugspersonen`)).body.bezugspersonen.find(x => x.name === 'Helga Sommer');
  t.ok('die Nummer, die sie selbst einträgt, hat die Betreuung sofort bei der Bezugsperson', beiLeitung.telefon_profil === '0000 121212', beiLeitung);
  await t.gehe(l, `kinder/${paul.id}`);
  t.ok('… und sie steht im Steckbrief unter „Dürfen abholen"', /Helga Sommer \(Oma\) · 0000 121212/.test(await t.text(l)), (await t.text(l)).slice(300, 900));
  await t.gehe(h, 'start'); await t.gehe(ma, 'start'); await t.gehe(l, 'heute');
  t.fehlerfrei();
  // Sie darf nicht überall dasselbe: melden und Stundennachweis nur für das eigene Kind — die Auswahl bietet nur an, was geht
  await t.gehe(w, 'abwesenheit');
  await w.click('#abw-neu');
  await t.dialogAuf(w);
  const zurWahl = await w.$$eval('#aw-kind option', os => os.map(x => x.textContent.trim()).filter(x => !/bitte wählen/.test(x)));
  t.ok('„Krank melden" bietet ihr nur Finn an (bei Familie Sommer hat sie den Haken nicht)', zurWahl.length === 1 && /Finn/.test(zurWahl[0]), zurWahl);
  await t.klick(w, 'Abbrechen');
  await t.dialogZu(w);
  await t.gehe(w, 'nachweis');
  text = await t.text(w);
  t.ok('der Stundennachweis zeigt Finn — ohne Auswahl und ohne Fehler', /Stundennachweis/.test(text) && !/nicht gefunden|Konnte nicht geladen/.test(text) && !(await w.$('#nw-kind')), text.slice(0, 200));
  await t.gehe(w, 'start');
  const abholenVorher = await zahl(h, 'abholen');
  await ma.click(`[data-abholung="${paul.id}"]`);
  d = await t.dialogAuf(ma);
  t.ok('der Dialog schlägt vor, wer abholen darf (der Vater, die Oma, die Freundin) — und erklärt „Alle fragen"', /Peter Sommer/.test(d) && /Helga Sommer/.test(d) && /Wilma Winter/.test(d) && /Alle fragen/.test(d), d);
  await t.fuelle(ma, '#ab-uhr', '13:00');
  await t.fuelle(ma, '#ab-hinweis', 'Ich schaffe es heute nicht');
  await t.klick(ma, 'Alle fragen');
  await t.dialogZu(ma);
  t.ok('Rückmeldung: drei Personen bekommen die Frage', /3 Personen bekommen die Frage/.test(await t.meldung(ma)), await t.meldung(ma));
  t.ok('bei der Mutter steht die offene Frage mit „Hat sich erledigt"', await steht(ma, `.start-kind[data-kind="${paul.id}"]`, 'Wer kann Paul heute abholen.*um 13:00.*Hat sich erledigt'), await t.text(ma, `.start-kind[data-kind="${paul.id}"]`));
  t.ok('bei der Oma erscheint sie von selbst — mit Grund und EINEM Knopf „Ich hole ab"',
    await steht(h, `.start-kind[data-kind="${paul.id}"] .start-abholfrage`, 'Wer kann Paul heute abholen.*Ich schaffe es heute nicht.*Ich hole ab')
    && (await h.$$eval(`.start-kind[data-kind="${paul.id}"] button`, bs => bs.filter(b => /Ich hole ab/.test(b.textContent)).length)) === 1, await t.text(h, `.start-kind[data-kind="${paul.id}"]`));
  t.ok('… und der Zähler am Menüpunkt „Start" steigt', await kommt(h, (v) => { const e = document.getElementById('nav-badge-abholen'); return e.style.display !== 'none' && Number(e.textContent) === v + 1; }, abholenVorher), await zahl(h, 'abholen'));
  t.ok('in der Tagesübersicht der Leitung: „Abholung angefragt — noch niemand"', await steht(l, `.heute-zeile[data-kind="${paul.id}"]`, 'Abholung angefragt — noch niemand.*13:00.*von den Eltern'), await t.text(l, `.heute-zeile[data-kind="${paul.id}"]`));

  await h.click(`[data-uebernehmen]`);
  d = await t.dialogAuf(h);
  t.ok('die Uhrzeit der Frage ist übernommen', await h.$eval('#ia-uhr', e => e.value) === '13:00' && !(await h.$('#ia-datum')), d);
  await t.klick(h, 'Ich hole ab');
  await t.dialogZu(h); await t.geladen(h);
  text = await t.text(h, `.start-kind[data-kind="${paul.id}"]`);
  t.ok('bei der Oma steht jetzt „Du holst Paul heute ab (13:00)" mit „Kann doch nicht"', /Du holst Paul heute ab \(13:00\)/.test(text) && /Kann doch nicht/.test(text), text);
  t.ok('bei der Mutter verschwindet die Frage: „heute holt Helga Sommer (Oma) ab"', await steht(ma, `.start-kind[data-kind="${paul.id}"]`, 'heute holt Helga Sommer \\(Oma\\) ab \\(13:00\\)') && !(await ma.$(`.start-kind[data-kind="${paul.id}"] .start-abholfrage`)), await t.text(ma, `.start-kind[data-kind="${paul.id}"]`));
  t.ok('bei der Freundin ebenso — ohne Knopf', await steht(w, `.start-kind[data-kind="${paul.id}"]`, 'heute holt Helga Sommer \\(Oma\\) ab') && !(await w.$(`.start-kind[data-kind="${paul.id}"] [data-uebernehmen]`)));
  t.ok('in der Tagesübersicht: „Helga Sommer (Oma) holt ab um 13:00" — mit Knopf zum Abhaken', await steht(l, `.heute-zeile[data-kind="${paul.id}"]`, 'Helga Sommer \\(Oma\\) holt ab um 13:00') && !!(await l.$(`.heute-zeile[data-kind="${paul.id}"] [data-abholung-gesehen]`)), await t.text(l, `.heute-zeile[data-kind="${paul.id}"]`));
  t.ok('der Zähler der Oma ist wieder weg', await kommt(h, (v) => { const e = document.getElementById('nav-badge-abholen'); return (e.style.display === 'none' ? 0 : Number(e.textContent)) === v; }, abholenVorher), await zahl(h, 'abholen'));
  t.fehlerfrei();

  t.abschnitt('„Kann doch nicht" — die Frage ist wieder offen, die Freundin springt ein');
  await h.click('[data-freigeben]');
  d = await t.dialogAuf(h);
  t.ok('Rückfrage, bevor es wieder an alle geht', /noch einmal an alle/.test(d), d);
  await h.click('.modal-overlay [data-act="ok"]');
  await t.dialogZu(h); await t.geladen(h);
  t.ok('bei der Freundin steht die Frage wieder, mit Knopf', await steht(w, `.start-kind[data-kind="${paul.id}"] .start-abholfrage`, 'Wer kann Paul heute abholen.*Ich hole ab'), await t.text(w, `.start-kind[data-kind="${paul.id}"]`));
  await w.click('[data-uebernehmen]');
  await t.dialogAuf(w);
  // Die Oma tippt im selben Augenblick auch — sie kommt zu spät
  const zuSpaet = await t.api(h, 'POST', `/api/abholungen/${await w.$eval('[data-uebernehmen]', e => e.dataset.uebernehmen)}/uebernehmen`, {});
  await t.klick(w, 'Ich hole ab');
  await t.sleep(500);
  d = await t.dialogAuf(w);
  t.ok('wer zu spät tippt, bekommt gesagt, wer schneller war', zuSpaet.status === 200 && /Helga Sommer \(Oma\) hat schon übernommen/.test(d), d);
  t.erwartet(/409/);
  await t.klick(w, 'Abbrechen');
  await t.dialogZu(w);
  t.ok('… und ihre Startseite zeigt den neuen Stand', await steht(w, `.start-kind[data-kind="${paul.id}"]`, 'heute holt Helga Sommer \\(Oma\\) ab'), await t.text(w, `.start-kind[data-kind="${paul.id}"]`));
  t.fehlerfrei();

  // ── 4. Die Betreuung lässt abholen ──────────────────────────────────────────────────────────
  t.abschnitt('Die Betreuung lässt abholen („hat Fieber")');
  const tom = await t.anmelden('tom.berger');
  await t.sleep(500); await t.geladen(l);   // die Tagesübersicht zeichnet nach dem letzten Wechsel gerade neu
  await l.click(`.heute-zeile[data-kind="${lina.id}"] [data-akt="mehr"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Abholen lassen');
  d = await t.dialogAuf(l);
  t.ok('der Dialog sagt, an wen die Meldung geht (Tom Berger — der Opa ohne Zugang nicht)', /Die Meldung geht an: Tom Berger\./.test(d) && !/Karl Berger/.test(d.split('Die Meldung geht an:')[1] || ''), d);
  await t.klick(l, 'hat Fieber');
  t.ok('der Grund ist ein ganzer Satz mit dem Namen', await l.$eval('#al-grund', e => e.value) === 'Lina hat Fieber', await l.$eval('#al-grund', e => e.value));
  await t.klick(l, 'Familie benachrichtigen');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('Rückmeldung: eine Person ist benachrichtigt', /eine Person ist benachrichtigt/.test(await t.meldung(l)), await t.meldung(l));
  text = await t.text(l, `.heute-zeile[data-kind="${lina.id}"]`);
  t.ok('in Linas Zeile: angefragt, „von der Betreuung", Grund', /Abholung angefragt — noch niemand/.test(text) && /von der Betreuung · Lina hat Fieber/.test(text), text);
  t.ok('beim Vater erscheint die Bitte von selbst: „Die Betreuung bittet darum. Lina hat Fieber"', await steht(tom, '.start-abholfrage', 'Wer kann Lina heute abholen.*Die Betreuung bittet darum\\. Lina hat Fieber.*Ich hole ab'), await t.text(tom));
  await tom.click('[data-uebernehmen]');
  await t.dialogAuf(tom);
  await t.fuelle(tom, '#ia-uhr', '11:30');
  await t.klick(tom, 'Ich hole ab');
  await t.dialogZu(tom);
  t.ok('in der Tagesübersicht steht sofort: „Tom Berger holt ab um 11:30"', await steht(l, `.heute-zeile[data-kind="${lina.id}"]`, 'Tom Berger holt ab um 11:30'), await t.text(l, `.heute-zeile[data-kind="${lina.id}"]`));

  // Familie ohne einen einzigen Zugang
  await t.api(l, 'PUT', `/api/familien/bezugspersonen/${opaEintrag.id}`, { konto_id: null });
  await t.sleep(500); await t.geladen(l);   // die Änderung zeichnet die Tagesübersicht neu — erst danach klicken
  await l.click(`.heute-zeile[data-kind="${noah.id}"] [data-akt="mehr"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Abholen lassen');
  d = await t.dialogAuf(l);
  t.ok('hat in der Familie niemand einen Zugang, warnt der Dialog: „Bitte ruf an"', /Achtung/.test(d) && /Bitte ruf an/.test(d), d);
  await t.klick(l, 'Abbrechen');
  await t.dialogZu(l);
  t.ok('der Opa (Zugang gelöst) fliegt aus der offenen App: Anmeldeseite', await kommt(o, () => !!document.getElementById('login-form')), (await o.evaluate(() => document.body.innerText)).slice(0, 200));
  t.erwartet(/401|ruht/);
  t.fehlerfrei();

  // ── Allergien und Hinweise: geben die Eltern frei, je Bezugsperson ──────────────────────────
  // In den Beispieldaten haben die Eltern für die Oma freigegeben, für die Freundin nicht (Vorgabe).
  t.abschnitt('Allergien und Hinweise: Die Eltern geben frei — je Bezugsperson');
  const emma = kinder.find(k => k.vorname === 'Emma');
  const glatt = async (seite) => (await t.text(seite)).replace(/\s+/g, ' ');
  const eintraege = async () => (await t.api(l, 'GET', `/api/familien/${sommer.id}/bezugspersonen`)).body.bezugspersonen;
  const helgaE = (await eintraege()).find(x => x.name === 'Helga Sommer'), wilmaE = (await eintraege()).find(x => x.name === 'Wilma Winter');
  await t.gehe(h, `kinder/${emma.id}`);
  text = await glatt(h);
  t.ok('die Oma (freigegeben) sieht Emmas Allergie und den Kinderarzt — lesend', /Erdnüsse/.test(text) && /Kinderarzt Dr\. Beispiel/.test(text) && !(await h.$('#kind-gesundheit')) && !(await h.$('.gesundheit-frei')), text.slice(0, 500));
  await t.gehe(w, `kinder/${emma.id}`);
  text = await glatt(w);
  t.ok('Wilma (nicht freigegeben) sieht weder Allergie noch Kinderarzt — nur, dass die Eltern freigeben können',
    /Emma/.test(text) && !/Erdnüsse|Dr\. Beispiel/.test(text) && !!(await w.$('#kind-gesundheit-gesperrt')) && /Die Eltern können sie für dich freigeben/.test(text), text.slice(0, 500));
  await t.gehe(ma, `kinder/${emma.id}`);
  const haken = () => ma.$$eval('.gesundheit-frei', hs => hs.map(x => [x.closest('label').innerText.trim(), x.checked]));
  t.ok('die Mutter sieht in der Karte „Gesundheit und Hinweise", wer es außer ihr und der Betreuung sieht: die Oma ja, Wilma nein',
    JSON.stringify(await haken()) === JSON.stringify([['Helga Sommer (Oma)', true], ['Wilma Winter (Freundin der Familie)', false]]) && /Wer das außer euch und der Betreuung sieht/.test(await glatt(ma)), await haken());
  await ma.click(`.gesundheit-frei[data-bezug="${wilmaE.id}"]`);
  t.ok('ein Haken bei Wilma — bei der Mutter steht die Bestätigung', await steht(ma, 'body', 'Wilma Winter sieht jetzt Allergien und Hinweise'), await t.meldung(ma));
  t.ok('Wilma sieht Allergie und Kinderarzt sofort — ohne neu zu laden', await steht(w, '.main', 'Erdnüsse') && await steht(w, '.main', 'Kinderarzt Dr\\. Beispiel') && !(await w.$('#kind-gesundheit-gesperrt')), (await glatt(w)).slice(0, 500));
  t.ok('beim Server: jetzt beide freigegeben', JSON.stringify((await eintraege()).map(x => [x.name, x.gesundheit])) === JSON.stringify([['Helga Sommer', true], ['Wilma Winter', true]]), (await eintraege()).map(x => [x.name, x.gesundheit]));
  await t.gehe(l, `kinder/${emma.id}`);
  text = await glatt(l);
  t.ok('die Leitung liest im Steckbrief, für wen die Eltern freigegeben haben — Haken zum Ändern hat sie nicht',
    /Sehen außerdem Helga Sommer \(Oma\), Wilma Winter \(Freundin der Familie\) \(von den Eltern freigegeben\)/.test(text) && !(await l.$('.gesundheit-frei')), text.slice(0, 900));
  await t.gehe(l, 'familien');
  await t.klick(l, 'Helga Sommer', `[data-familie="${sommer.id}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Angaben und Rechte ändern');
  d = (await t.dialogAuf(l)).replace(/\s+/g, ' ');
  t.ok('im Dialog der Leitung: kein Haken „Allergien", nur der Stand „von den Eltern freigegeben"',
    !(await l.$('.bz-recht[value="gesundheit"]')) && /Allergien, Hinweise und Kinderarzt: von den Eltern freigegeben\./.test(d) && /Die Betreuung kann es nicht für sie anhaken/.test(d), d);
  await t.klick(l, 'Speichern');   // unverändert speichern darf die Freigabe nicht anfassen
  await t.dialogZu(l);
  t.ok('speichert die Leitung den Dialog, bleibt die Freigabe der Eltern stehen', (await eintraege()).find(x => x.id === helgaE.id).gesundheit === true);
  await t.sleep(500); await t.geladen(ma);
  await ma.click(`.gesundheit-frei[data-bezug="${helgaE.id}"]`);
  t.ok('die Mutter nimmt den Haken bei der Oma weg — Bestätigung', await steht(ma, 'body', 'Helga Sommer sieht Allergien und Hinweise nicht mehr'), await t.meldung(ma));
  t.ok('bei der Oma verschwinden Allergie und Kinderarzt aus dem offenen Steckbrief',
    await kommt(h, () => !/Erdnüsse|Dr\. Beispiel/.test(document.querySelector('.main').innerText) && !!document.getElementById('kind-gesundheit-gesperrt')), (await glatt(h)).slice(0, 500));
  t.ok('Wilma sieht sie weiterhin', /Erdnüsse/.test(await glatt(w)));
  t.ok('beim Server: Wilma freigegeben, die Oma nicht mehr', JSON.stringify((await eintraege()).map(x => [x.name, x.gesundheit])) === JSON.stringify([['Helga Sommer', false], ['Wilma Winter', true]]), (await eintraege()).map(x => [x.name, x.gesundheit]));
  t.fehlerfrei();

  // ── 5. Zugänge ohne Familie ─────────────────────────────────────────────────────────────────
  t.abschnitt('Zugänge ohne Familie: wieder verbinden');
  await t.gehe(l, 'familien');
  text = await t.text(l, '#familien-ohne');
  t.ok('Ottos Zugang steht unter „Zugänge ohne Familie"', /Otto Klee/.test(text) && /ohne Familie/.test(text), text);
  await t.klick(l, 'Otto Klee', `[data-familie="${klee.id}"]`);
  await t.dialogAuf(l);
  await t.klick(l, 'Vorhandenen Zugang verbinden');
  d = await t.dialogAuf(l);
  t.ok('die Auswahl nennt je Zugang, wozu er schon gehört — Otto „ohne Familie", Wilma „Eltern: Familie Winter, Bezugsperson: Familie Sommer"',
    /Otto Klee \(otto\.klee\) — ohne Familie/.test(d) && /Wilma Winter \(wilma\.winter\) — Eltern: Familie Winter, Bezugsperson: Familie Sommer/.test(d), d);
  await t.klick(l, 'Otto Klee (otto.klee)');
  await t.dialogZu(l); await t.geladen(l);
  t.ok('verbunden: Die Karte „ohne Familie" ist wieder leer, Otto steht mit Zugang bei Familie Klee', !(await l.$('#familien-ohne')) && /Otto Klee.*otto\.klee/.test(await t.text(l, `[data-familie="${klee.id}"]`)), await t.text(l, `[data-familie="${klee.id}"]`));
  const o2 = await t.anmelden('otto.klee', { passwort: startPw });
  t.ok('und er kommt wieder in die App', /Noah/.test(await t.text(o2)));
  t.fehlerfrei();

  await t.ende();
})();
