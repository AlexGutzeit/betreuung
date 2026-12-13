// Gesetzliche Feiertage in Deutschland, je Bundesland — reine Rechnung, keine Datenbank, kein Netz.
//
// Wofür: Der Kalender zeigt sie an, die Tagesübersicht erwartet an einem Feiertag keine Kinder, und der
// Stundennachweis kennzeichnet sie. Ohne gewähltes Bundesland (Einstellungen) gelten nur die neun
// bundesweiten Feiertage — lieber einer zu wenig im Kalender als ein Feiertag, der vor Ort keiner ist.
//
// Bewusst NICHT enthalten: Feiertage, die nur in einzelnen Gemeinden gelten (Augsburger Friedensfest,
// Fronleichnam in Teilen Sachsens und Thüringens). Mariä Himmelfahrt steht für Bayern drin, obwohl es
// dort nur in überwiegend katholischen Gemeinden gilt — das ist die Mehrheit; wer es nicht hat, sieht
// einen Tag zu viel markiert, mehr nicht (gesperrt wird durch einen Feiertag nichts).
//
// Gerechnet wird in UTC, damit die Zeitumstellung keinen Tag verschiebt.
'use strict';

const LAENDER = {
  BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg', HB: 'Bremen', HH: 'Hamburg',
  HE: 'Hessen', MV: 'Mecklenburg-Vorpommern', NI: 'Niedersachsen', NW: 'Nordrhein-Westfalen',
  RP: 'Rheinland-Pfalz', SL: 'Saarland', SN: 'Sachsen', ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein',
  TH: 'Thüringen',
};

const iso = (d) => d.toISOString().slice(0, 10);
const tag = (jahr, monat, t) => new Date(Date.UTC(jahr, monat - 1, t));
const plus = (d, tage) => new Date(d.getTime() + tage * 86400000);

/** Ostersonntag (Gregorianischer Kalender, Verfahren nach Meeus/Jones/Butcher). */
function ostersonntag(jahr) {
  const a = jahr % 19, b = Math.floor(jahr / 100), c = jahr % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31), t = ((h + l - 7 * m + 114) % 31) + 1;
  return tag(jahr, monat, t);
}

/** Buß- und Bettag: der Mittwoch vor dem 23. November. */
function bussUndBettag(jahr) {
  let d = tag(jahr, 11, 22);
  while (d.getUTCDay() !== 3) d = plus(d, -1);
  return d;
}

/**
 * Feiertage eines Jahres: [{ datum: 'JJJJ-MM-TT', name }], aufsteigend.
 * `land` = Kürzel aus LAENDER; leer oder unbekannt → nur die bundesweiten.
 */
function feiertage(jahr, land) {
  const ostern = ostersonntag(jahr);
  const in_ = (...laender) => laender.includes(land);
  const liste = [
    [tag(jahr, 1, 1), 'Neujahr'],
    [plus(ostern, -2), 'Karfreitag'],
    [plus(ostern, 1), 'Ostermontag'],
    [tag(jahr, 5, 1), 'Tag der Arbeit'],
    [plus(ostern, 39), 'Christi Himmelfahrt'],
    [plus(ostern, 50), 'Pfingstmontag'],
    [tag(jahr, 10, 3), 'Tag der Deutschen Einheit'],
    [tag(jahr, 12, 25), '1. Weihnachtstag'],
    [tag(jahr, 12, 26), '2. Weihnachtstag'],
  ];
  if (in_('BW', 'BY', 'ST')) liste.push([tag(jahr, 1, 6), 'Heilige Drei Könige']);
  if (in_('BE') && jahr >= 2019) liste.push([tag(jahr, 3, 8), 'Internationaler Frauentag']);
  if (in_('MV') && jahr >= 2023) liste.push([tag(jahr, 3, 8), 'Internationaler Frauentag']);
  if (in_('BW', 'BY', 'HE', 'NW', 'RP', 'SL')) liste.push([plus(ostern, 60), 'Fronleichnam']);
  if (in_('BY', 'SL')) liste.push([tag(jahr, 8, 15), 'Mariä Himmelfahrt']);
  if (in_('TH') && jahr >= 2019) liste.push([tag(jahr, 9, 20), 'Weltkindertag']);
  if (in_('BB', 'MV', 'SN', 'ST', 'TH') || (in_('HB', 'HH', 'NI', 'SH') && jahr >= 2018)) liste.push([tag(jahr, 10, 31), 'Reformationstag']);
  if (in_('BW', 'BY', 'NW', 'RP', 'SL')) liste.push([tag(jahr, 11, 1), 'Allerheiligen']);
  if (in_('SN')) liste.push([bussUndBettag(jahr), 'Buß- und Bettag']);
  return liste.map(([d, name]) => ({ datum: iso(d), name })).sort((a, b) => a.datum.localeCompare(b.datum));
}

/** Feiertage in einem Zeitraum (einschließlich beider Tage), auch über den Jahreswechsel. */
function feiertageZwischen(von, bis, land) {
  const aus = [];
  for (let j = Number(von.slice(0, 4)); j <= Number(bis.slice(0, 4)); j++) {
    for (const f of feiertage(j, land)) if (f.datum >= von && f.datum <= bis) aus.push(f);
  }
  return aus;
}

/** Name des Feiertags an diesem Tag — oder null. */
function feiertagAm(datum, land) {
  const f = feiertage(Number(datum.slice(0, 4)), land).find(x => x.datum === datum);
  return f ? f.name : null;
}

/** Das in den Einstellungen gewählte Bundesland ('' = nur bundesweite Feiertage). */
function landAus(db) {
  try {
    const wert = db.prepare("SELECT value FROM settings WHERE key = 'bundesland'").get()?.value || '';
    return LAENDER[wert] ? wert : '';
  } catch (_) { return ''; }
}

module.exports = { LAENDER, ostersonntag, feiertage, feiertageZwischen, feiertagAm, landAus };
