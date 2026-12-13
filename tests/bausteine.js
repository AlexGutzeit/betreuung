// Reine Rechenbausteine: Feiertage, Kalendertage, gebuchte Zeiten, Alter — ohne Server, ohne Datenbank.
//   node tests/bausteine.js
// Erwartungswerte stammen aus dem Kalender, nicht aus dem Programm (Ostertermine, Wochentage).
const f = require('../feiertage');
const b = require('../betreuung');
let gut = 0, schlecht = 0; const fehler = [];
const ok = (text, bedingung, detail) => { if (bedingung) { gut++; console.log('  ✓ ' + text); } else { schlecht++; fehler.push(text); console.log('  ✗ ' + text + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); } };
const iso = (d) => d.toISOString().slice(0, 10);

console.log('\nOstern');
for (const [jahr, datum] of [[2024, '2024-03-31'], [2025, '2025-04-20'], [2026, '2026-04-05'], [2027, '2027-03-28'], [2028, '2028-04-16'], [2030, '2030-04-21'], [2038, '2038-04-25'], [2008, '2008-03-23']]) {
  ok(`Ostersonntag ${jahr}: ${datum}`, iso(f.ostersonntag(jahr)) === datum, iso(f.ostersonntag(jahr)));
}

console.log('\nFeiertage');
const namen = (jahr, land) => f.feiertage(jahr, land).map(x => x.name);
ok('ohne Bundesland: genau die neun bundesweiten', f.feiertage(2026, '').length === 9);
ok('unbekanntes Kürzel zählt wie keins', f.feiertage(2026, 'XX').length === 9);
ok('2026: Karfreitag 03.04., Ostermontag 06.04., Himmelfahrt 14.05., Pfingstmontag 25.05.',
  ['2026-04-03', '2026-04-06', '2026-05-14', '2026-05-25'].every(d => f.feiertage(2026, '').some(x => x.datum === d)), f.feiertage(2026, ''));
ok('Bayern: 13 (mit Dreikönig, Fronleichnam, Mariä Himmelfahrt, Allerheiligen)', f.feiertage(2026, 'BY').length === 13 && namen(2026, 'BY').includes('Fronleichnam'));
ok('Fronleichnam 2026 am 04.06.', f.feiertagAm('2026-06-04', 'BY') === 'Fronleichnam' && f.feiertagAm('2026-06-04', 'NI') === null);
ok('Niedersachsen: Reformationstag, kein Allerheiligen', namen(2026, 'NI').includes('Reformationstag') && !namen(2026, 'NI').includes('Allerheiligen'));
ok('Niedersachsen 2017: noch kein Reformationstag (erst ab 2018)', !namen(2017, 'NI').includes('Reformationstag'));
ok('Sachsen: Buß- und Bettag 2026 am Mi 18.11., 2027 am Mi 17.11.', f.feiertagAm('2026-11-18', 'SN') === 'Buß- und Bettag' && f.feiertagAm('2027-11-17', 'SN') === 'Buß- und Bettag');
ok('Berlin: Frauentag; Thüringen: Weltkindertag', namen(2026, 'BE').includes('Internationaler Frauentag') && namen(2026, 'TH').includes('Weltkindertag'));
ok('alle 16 Länder sind bekannt und liefern eine aufsteigende Liste', Object.keys(f.LAENDER).length === 16
  && Object.keys(f.LAENDER).every(l => { const liste = f.feiertage(2026, l).map(x => x.datum); return liste.length >= 10 && JSON.stringify(liste) === JSON.stringify([...liste].sort()); }));
ok('über den Jahreswechsel: 24.12.–02.01. → 2 Weihnachtstage + Neujahr', f.feiertageZwischen('2026-12-24', '2027-01-02', '').map(x => x.datum).join() === '2026-12-25,2026-12-26,2027-01-01');

console.log('\nKalendertage');
ok('Wochentag: 13.12.2026 ist ein Sonntag (7), 14.12. ein Montag (1)', b.wochentag('2026-12-13') === 7 && b.wochentag('2026-12-14') === 1);
ok('tagPlus über Monats- und Jahresgrenze', b.tagPlus('2026-12-31', 1) === '2027-01-01' && b.tagPlus('2027-03-01', -1) === '2027-02-28' && b.tagPlus('2028-03-01', -1) === '2028-02-29');
ok('tagPlus über die Zeitumstellung (letzter Sonntag im März/Oktober) verliert keinen Tag',
  b.tagPlus('2026-03-28', 1) === '2026-03-29' && b.tagPlus('2026-03-29', 1) === '2026-03-30' && b.tagPlus('2026-10-24', 1) === '2026-10-25' && b.tagPlus('2026-10-25', 1) === '2026-10-26');
ok('tageZwischen: einschließlich beider Enden', b.tageZwischen('2026-12-30', '2027-01-02').join() === '2026-12-30,2026-12-31,2027-01-01,2027-01-02');
ok('tageZwischen: Ende vor Beginn → leer; Obergrenze greift', b.tageZwischen('2026-12-30', '2026-12-29').length === 0 && b.tageZwischen('2000-01-01', '2099-01-01', 50).length === 50);
ok('datumText / zeitraumText', b.datumText('2026-12-16') === 'Mi 16.12.2026' && b.zeitraumText('2026-12-16', '2026-12-18') === '16.12.–18.12.' && b.zeitraumText('2026-12-16', '2026-12-16') === '16.12.');
ok('minutenZwischen', b.minutenZwischen('08:05', '15:00') === 415 && b.minutenZwischen('15:00', '08:00') === 0 && b.minutenZwischen('quatsch', '08:00') === 0);

console.log('\nGebuchte Zeiten');
ok('lesen: gültige Tage bleiben, kaputte fallen weg', JSON.stringify(b.zeitenLesen('{"1":["08:00","15:00"],"2":["15:00","08:00"],"3":"x","9":["08:00","09:00"]}')) === '{"1":["08:00","15:00"]}');
ok('lesen: kein JSON → leer (kein Absturz)', JSON.stringify(b.zeitenLesen('{kaputt')) === '{}' && JSON.stringify(b.zeitenLesen(null)) === '{}');
ok('prüfen: leer ist erlaubt', b.zeitenPruefen('').text === '' && b.zeitenPruefen({}).text === '' && b.zeitenPruefen(undefined).text === '');
ok('prüfen: Fehler nennt den Wochentag', /Mittwoch/.test(b.zeitenPruefen({ 3: ['12:00', '08:00'] }).fehler) && /Freitag/.test(b.zeitenPruefen({ 5: ['08:00'] }).fehler));
ok('prüfen: eine Liste statt eines Objekts wird abgewiesen', !!b.zeitenPruefen([['08:00', '15:00']]).fehler);
const kindMitZeiten = { zeiten: '{"1":["08:00","15:00"],"3":["08:00","12:00"]}' }, kindOhne = { zeiten: '' };
ok('gebuchtAm: Montag ja (mit Zeit), Dienstag nein', JSON.stringify(b.gebuchtAm(kindMitZeiten, '2026-12-14')) === '["08:00","15:00"]' && b.gebuchtAm(kindMitZeiten, '2026-12-15') === null);
ok('gebuchtAm ohne hinterlegte Zeiten: Werktag ja, Wochenende nein', b.gebuchtAm(kindOhne, '2026-12-14') === true && b.gebuchtAm(kindOhne, '2026-12-12') === null && b.gebuchtAm(kindOhne, '2026-12-13') === null);

console.log('\nAlter und Namen');
ok('Alter: am Tag vor dem Geburtstag noch das alte', b.alterAm('2024-03-14', '2026-03-13') === 1 && b.alterAm('2024-03-14', '2026-03-14') === 2);
ok('Alter: 29. Februar', b.alterAm('2024-02-29', '2027-02-28') === 2 && b.alterAm('2024-02-29', '2027-03-01') === 3);
ok('Alter ohne oder mit unmöglichem Datum → null', b.alterAm(null, '2026-01-01') === null && b.alterAm('2026-02-31', '2026-03-01') === null && b.alterAm('2027-01-01', '2026-01-01') === null);
ok('kindName', b.kindName({ vorname: 'Emma', nachname: 'Sommer' }) === 'Emma Sommer' && b.kindName({ vorname: 'Emma', nachname: '' }) === 'Emma');
ok('text: zu lang → null, sonst gesäubert', b.text('x'.repeat(11), 10) === null && b.text('  a\r\nb  ', 10) === 'a\nb' && b.text(null, 10) === '');

console.log(`\nbausteine: ${gut} bestanden, ${schlecht} fehlgeschlagen` + (fehler.length ? `\nFehlgeschlagen: ${fehler.join(' | ')}` : ''));
process.exit(schlecht === 0 ? 0 : 1);
