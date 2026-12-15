// Jede Seite der App, im echten Browser, für jede Rolle: Sie muss ohne Skriptfehler stehen, zeigen, was sie
// soll — und am Handy nicht seitlich überlaufen.
//   node tests/ui-seiten.js
// Kein Test der Abläufe (dafür ui-eltern.js, ui-team.js) — hier geht es darum, dass keine Seite beim bloßen
// Öffnen bricht. Genau das passiert nach einem Umbau am häufigsten, und kein Server-Test bemerkt es.
(async () => {
  const t = await require('./hilfen/browser')('ui-seiten', 3401);

  // [Adresse, was in der Seite stehen muss]
  const FUER_ALLE = [['start', /Die nächsten Termine/], ['kalender', /im Überblick/], ['bulletin', /Aushänge/], ['abwesenheit', /Krank \/ Urlaub/],
    ['vorrat', /Vorrat|Bitte mitbringen/], ['tagesnotizen', /Tagesnotizen/], ['kinder', /Kinder|Emma/], ['nachweis', /Stundennachweis/],
    ['documents', /Dokumente|Für Eltern/], ['kontakte', /Das Team/], ['konto', /Mein Konto/]];
  const NUR_TEAM = [['heute', /erwartet|Geschlossen|Feiertag/], ['familien', /Familie Sommer/], ['notes', /Notizen/], ['nachrichten', /Je Familie ein Faden/]];
  const NUR_LEITUNG = [['team', /Die Zugänge der Eltern/], ['settings', /Einrichtung/], ['papierkorb', /Papierkorb/]];

  async function rundgang(benutzer, breite, seiten, wer) {
    t.abschnitt(`${wer} (${breite} px)`);
    const seite = await t.anmelden(benutzer, { breite });
    for (const [adresse, erwartet] of seiten) {
      await t.gehe(seite, adresse);
      const text = await t.text(seite);
      const ueberlauf = await seite.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      t.ok(`#/${adresse} steht${breite < 600 ? ' und läuft nicht seitlich über' : ''}`, erwartet.test(text) && !/Konnte nicht geladen werden|Unerwarteter Fehler/.test(text) && (breite >= 600 || ueberlauf <= 1),
        !erwartet.test(text) ? 'Text: ' + text.slice(0, 120) : `Überlauf ${ueberlauf} px`);
    }
    t.fehlerfrei(`${wer}: kein Konsolen- oder Skriptfehler auf ${seiten.length} Seiten`);
    return seite;
  }

  await rundgang('leitung', 1200, [...FUER_ALLE, ...NUR_TEAM, ...NUR_LEITUNG], 'Leitung am Rechner');
  await rundgang('leitung', 390, [...FUER_ALLE, ...NUR_TEAM, ...NUR_LEITUNG], 'Leitung am Handy');
  const jana = await rundgang('jana', 390, [...FUER_ALLE, ...NUR_TEAM], 'Betreuerin am Handy');
  const maria = await rundgang('maria.sommer', 390, [...FUER_ALLE, ['nachrichten', /Nachrichten an die Betreuung/]], 'Mutter am Handy');
  const admin = await rundgang('admin', 1200, [['audit', /Protokoll/], ['team', /Administrator/], ['papierkorb', /Papierkorb/]], 'Admin am Rechner');
  // Bezugsperson (Oma mit „darf abholen" und Haken „Tagesnotiz"): ihre Seiten stehen — und was ihr nicht zusteht, führt zur Startseite
  const helga = await rundgang('helga.sommer', 390, [['start', /du bist Bezugsperson/], ['kalender', /im Überblick/], ['bulletin', /Aushänge/], ['tagesnotizen', /Tagesnotizen/],
    ['kinder', /Emma/], ['nachweis', /Stundennachweis/], ['documents', /Dokumente|Für Eltern/], ['kontakte', /Das Team/], ['konto', /Bezugsperson bei/],
    ['nachrichten', /Hallo, Helga/], ['abwesenheit', /Hallo, Helga/], ['vorrat', /Hallo, Helga/], ['familien', /Hallo, Helga/], ['heute', /Hallo, Helga/]], 'Bezugsperson (Oma) am Handy');
  // Ein Konto, zwei Verbindungen: Mutter der einen Familie, Bezugsperson bei einer anderen
  await rundgang('wilma.winter', 390, [...FUER_ALLE, ['start', /Finn[\s\S]*du bist Bezugsperson/], ['nachrichten', /Nachrichten an die Betreuung/], ['kinder', /Finn[\s\S]*Emma|Emma[\s\S]*Finn/]], 'Mutter mit zweiter Verbindung am Handy');

  t.abschnitt('Das Menü zeigt jeder Rolle ihre Punkte');
  // Nur die Beschriftung: ohne Symbol davor und ohne Zähler dahinter
  const menue = (seite) => seite.evaluate(() => [...document.querySelectorAll('#sidebar nav a')].map(a => {
    const kopie = a.cloneNode(true); kopie.querySelectorAll('.icon, .nav-badge').forEach(x => x.remove());
    return kopie.textContent.replace(/\s+/g, ' ').trim();
  }));
  const mMaria = await menue(maria), mJana = await menue(jana), mAdmin = await menue(admin);
  t.ok('Eltern: kein Heute, keine Familien, keine Notizen, kein Team, keine Einstellungen, kein Papierkorb',
    !mMaria.some(p => /^(Heute|Familien|Notizen|Team|Einstellungen|Protokoll|Papierkorb)$/.test(p)) && mMaria.includes('Mein Kind') && mMaria.includes('Krank / Urlaub melden'), mMaria);
  t.ok('Betreuerin: Heute, Familien, Notizen — aber weder Team noch Einstellungen noch Papierkorb',
    ['Heute', 'Familien', 'Notizen'].every(p => mJana.includes(p)) && !mJana.some(p => /^(Team|Einstellungen|Protokoll|Papierkorb)$/.test(p)), mJana);
  t.ok('Admin: zusätzlich das Protokoll', mAdmin.includes('Protokoll') && mAdmin.includes('Einstellungen'), mAdmin);

  t.abschnitt('Seiten des Teams sind für Eltern nicht erreichbar — auch nicht über die Adresse');
  for (const adresse of ['heute', 'familien', 'notes', 'team', 'settings', 'audit', 'papierkorb']) {
    await t.gehe(maria, adresse);
    const text = await t.text(maria);
    t.ok(`#/${adresse} → Startseite`, /Die nächsten Termine/.test(text) && /Emma/.test(text), text.slice(0, 100));
  }
  await t.gehe(jana, 'settings');
  t.ok('Betreuerin: #/settings → Startseite', /Die nächsten Termine/.test(await t.text(jana)));
  await t.gehe(jana, 'papierkorb');
  t.ok('Betreuerin: #/papierkorb → Startseite', /Die nächsten Termine/.test(await t.text(jana)));
  t.fehlerfrei('dabei kein Fehler (die Seiten laufen nicht ins Leere)');

  t.abschnitt('Was Eltern auf den gemeinsamen Seiten NICHT sehen');
  await t.gehe(maria, 'bulletin');
  let text = await t.text(maria);
  t.ok('Aushänge: kein Team-Aushang, kein Lesestand, kein „Neuer Aushang"', !/Dienstplan|Familien haben|Neuer Aushang/.test(text) && /Abholregelung/.test(text), text.slice(0, 200));
  await t.gehe(maria, 'kalender');
  text = await t.text(maria);
  t.ok('Kalender: keine Teambesprechung, kein „Betreuung fällt aus"', !/Teambesprechung|Betreuung fällt aus/.test(text) && /Waldtag/.test(text));
  t.ok('Kalender: kein Plus-Knopf', !(await maria.$('#fab-new')));
  await t.gehe(maria, 'kinder');
  text = await t.text(maria);
  t.ok('Kinder: nur die eigenen', /Emma/.test(text) && /Paul/.test(text) && !/Finn|Lina|Noah/.test(text), text);
  await t.gehe(maria, 'kontakte');
  text = await t.text(maria);
  t.ok('Kontakte: Familie Winter steht drin (eingetragen), Familie Berger nicht', /Wilma Winter/.test(text) && !/Tom Berger/.test(text), text.slice(0, 300));
  t.ok('Kontakte: freigegebene Telefonnummer ja, nicht freigegebene E-Mail nein', /0000 444444/.test(text) && !/wilma@example\.org/.test(text));
  await t.gehe(maria, 'documents');
  text = await t.text(maria);
  t.ok('Dokumente: nur der freigegebene Ordner', /Für Eltern/.test(text) && !/Team/.test(text.replace('Für Eltern', '')), text);
  await t.gehe(maria, 'vorrat');
  text = await t.text(maria);
  t.ok('Vorrat: nur die Bitten für die eigenen Kinder', /Windeln/.test(text) && /Wechselwäsche/.test(text) && !/Feuchttücher|Hausschuhe|Um etwas bitten/.test(text), text);
  t.fehlerfrei();

  await t.ende();
})();
