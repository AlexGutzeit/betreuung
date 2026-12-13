// Der allererste Tag: frische, LEERE Datenbank — jede Seite steht ohne Daten, und die ersten Schritte gelingen.
//   node tests/ui-leer.js
// Die anderen Oberflächentests laufen auf Beispieldaten. Eine leere App ist ein eigener Fall: Listen ohne
// Einträge, Rechnungen ohne Kinder, Auswahlfelder ohne Auswahl — genau dort bricht eine Seite, die immer nur
// mit Daten ausprobiert wurde. Und es ist der erste Eindruck, den die Tagesmutter von der App bekommt.
(async () => {
  const t = await require('./hilfen/browser')('ui-leer', 3405, { leer: true });
  const pwLeitung = t.erstPasswort('leitung'), pwAdmin = t.erstPasswort('admin');
  t.abschnitt('Erster Start');
  t.ok('der Server nennt beim ersten Start die Passwörter der beiden Erstkonten', !!pwLeitung && !!pwAdmin && pwLeitung !== pwAdmin && pwLeitung.length >= 12);

  const l = await t.anmelden('leitung', { passwort: pwLeitung });
  let text = await t.text(l);
  t.ok('die Leitung kann sich anmelden; die Startseite steht', /Termine/.test(text), text.slice(0, 200));
  t.ok('die Karte „Erste Schritte" sagt, womit man anfängt: Einstellungen, Familien, Kalender', /Erste Schritte/.test(text) && /Einstellungen.*Familien.*Kalender/.test(text), text.slice(0, 400));
  t.ok('… und bittet, das zufällige Startpasswort zu ändern', /Passwort/.test(text) && !!(await l.$('#start-passwort')), text.slice(0, 300));
  t.fehlerfrei();

  t.abschnitt('Jede Seite ohne Daten — für die Leitung, am Handy');
  const SEITEN = [['start', /Termine/], ['heute', /erwartet|kein Kind|Geschlossen|Feiertag/i], ['kalender', /im Überblick/], ['abwesenheit', /Krank \/ Urlaub/],
    ['vorrat', /Vorrat/], ['tagesnotizen', /Tagesnotizen/], ['kinder', /Kinder|kein Kind/i], ['familien', /Noch keine Familie angelegt/],
    ['nachrichten', /Nachrichten/], ['nachweis', /Stundennachweis/], ['bulletin', /Aushänge/], ['notes', /Notizen/], ['documents', /Dokumente/],
    ['kontakte', /Das Team/], ['team', /Team/], ['settings', /Einrichtung/], ['papierkorb', /Papierkorb/], ['konto', /Mein Konto/]];
  for (const [adresse, erwartet] of SEITEN) {
    await t.gehe(l, adresse);
    text = await t.text(l);
    const ueberlauf = await l.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    t.ok(`#/${adresse} steht, ohne Fehleranzeige und ohne seitlichen Überlauf`, erwartet.test(text) && !/Konnte nicht geladen werden|Unerwarteter Fehler|undefined|NaN/.test(text) && ueberlauf <= 1,
      !erwartet.test(text) ? 'Text: ' + text.slice(0, 160) : (/undefined|NaN/.test(text) ? 'Text enthält undefined/NaN: ' + (text.match(/.{0,40}(undefined|NaN).{0,40}/) || [''])[0] : `Überlauf ${ueberlauf} px`));
  }
  t.fehlerfrei('kein Konsolen- oder Skriptfehler auf den leeren Seiten');

  t.abschnitt('Was ohne Kinder nicht geht, sagt das verständlich');
  await t.gehe(l, 'vorrat');
  await l.click('#vorrat-neu');
  await t.sleep(600);
  t.ok('„Um etwas bitten" ohne Kind: Hinweis statt leerem Dialog', /noch kein Kind/.test(await t.meldung(l)) && !(await l.$('.modal-overlay')), await t.meldung(l));
  await t.gehe(l, 'abwesenheit');
  await t.klick(l, 'Eintragen');
  await t.sleep(600);
  const abwOhne = (await l.$('.modal-overlay')) ? await t.dialogAuf(l) : await t.meldung(l);
  t.ok('„Krank / Urlaub eintragen" ohne Kind: Hinweis (oder ein Dialog, der es sagt)', /kein Kind|Kind/.test(abwOhne), abwOhne.slice(0, 200));
  if (await l.$('.modal-overlay')) { await t.klick(l, 'Abbrechen'); await t.dialogZu(l); }
  await t.gehe(l, 'kalender');
  await l.click('#fab-new');
  t.ok('ein Termin lässt sich auch ohne Kinder anlegen (Dialog öffnet sich)', /Neuer Termin/.test(await t.dialogAuf(l)));
  await t.klick(l, 'Abbrechen'); await t.dialogZu(l);
  t.fehlerfrei();

  t.abschnitt('Die ersten Schritte: Familie, Kind, Zugang für die Eltern');
  await t.gehe(l, 'familien');
  await l.click('#familie-neu');
  await t.dialogAuf(l);
  await t.fuelle(l, '#fa-name', 'Familie Erste');
  await t.klick(l, 'Anlegen');
  await t.dialogZu(l); await t.geladen(l);
  const fam = (await t.api(l, 'GET', '/api/familien')).body.familien[0];
  await l.click(`[data-familie="${fam.id}"] [data-akt="kind-neu"]`);
  await t.dialogAuf(l);
  await t.fuelle(l, '#kf-vorname', 'Ella'); await t.fuelle(l, '#kf-geburt', '2024-06-06');
  await l.click('#kf-alle');
  await t.klick(l, 'Anlegen');
  await t.dialogZu(l); await t.geladen(l);
  await l.click(`[data-familie="${fam.id}"] [data-akt="konto-neu"]`);
  await t.dialogAuf(l);
  await l.type('#ko-name', 'Eva Erste');
  const pwEva = await l.$eval('#ko-pw', e => e.value);
  await t.klick(l, 'Anlegen');
  await t.sleep(700);
  t.ok('Familie, Kind und Zugang sind angelegt — die Zugangsdaten stehen zum Weitergeben da', /eva\.erste/.test(await t.dialogAuf(l)));
  await t.klick(l, 'Schließen'); await t.dialogZu(l);
  await t.gehe(l, 'heute');
  text = await t.text(l);
  t.ok('Ella steht in der Tagesübersicht', /Ella/.test(text), text.slice(0, 200));
  await t.gehe(l, 'start');
  t.ok('die Karte „Erste Schritte" ist mit der ersten Familie verschwunden', !/Erste Schritte/.test(await t.text(l)));
  t.fehlerfrei();

  t.abschnitt('Die Mutter meldet sich zum ersten Mal an');
  const eva = await t.anmelden('eva.erste', { passwort: pwEva });
  text = await t.text(eva);
  t.ok('sie sieht ihr Kind und die Bitte, das Passwort zu ändern', /Ella/.test(text) && /Dein Passwort hat jemand für dich vergeben/.test(text), text.slice(0, 300));
  for (const [adresse, erwartet] of [['kalender', /im Überblick/], ['bulletin', /Aushänge/], ['nachrichten', /Nachrichten an die Betreuung/], ['abwesenheit', /Krank \/ Urlaub/],
    ['vorrat', /mitbringen/i], ['tagesnotizen', /Tagesnotizen/], ['kinder', /Ella/], ['nachweis', /Stundennachweis/], ['documents', /Dokumente/], ['kontakte', /Das Team/], ['konto', /Mein Konto/]]) {
    await t.gehe(eva, adresse);
    await t.sleep(200);
    text = await t.text(eva);
    t.ok(`Eltern, #/${adresse}: steht — auch ohne einen einzigen Eintrag`, erwartet.test(text) && !/Konnte nicht geladen werden|Unerwarteter Fehler|undefined|NaN/.test(text),
      /undefined|NaN/.test(text) ? (text.match(/.{0,40}(undefined|NaN).{0,40}/) || [''])[0] : text.slice(0, 160));
  }
  t.fehlerfrei();

  t.abschnitt('Der Administrator');
  const a = await t.anmelden('admin', { passwort: pwAdmin, breite: 1200 });
  for (const [adresse, erwartet] of [['audit', /Protokoll/], ['settings', /Backup|Sicherung/], ['team', /Administrator/], ['papierkorb', /Papierkorb/]]) {
    await t.gehe(a, adresse);
    text = await t.text(a);
    t.ok(`Admin, #/${adresse} steht`, erwartet.test(text) && !/Konnte nicht geladen werden|Unerwarteter Fehler/.test(text), text.slice(0, 160));
  }
  await t.gehe(a, 'audit');
  text = await t.text(a);
  t.ok('das Protokoll nennt, was gerade geschah (Familie, Kind, Konto angelegt)', /Familie Erste/.test(text) && /eva\.erste/.test(text), text.slice(0, 400));
  t.fehlerfrei();

  await t.ende();
})();
