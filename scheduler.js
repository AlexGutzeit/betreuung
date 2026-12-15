// Zeitplaner: was der Server von sich aus tut, ohne dass jemand klickt.
//
// Jede Minute:
//   * Erinnerungen an Termine (am Vorabend, ab der eingestellten Uhrzeit) und an ablaufende Zusage-Fristen
//     — routes/termine.js, erinnerungenPruefen.
//   * Persönliche Erinnerungen an Notizen — notiz-erinnerungen.js.
// Einmal am Tag (beim ersten Lauf des Tages):
//   * Serientermine bis zum Horizont nachziehen — routes/termine.js, serienNachziehen.
//   * Abgelaufene Aushänge entfernen (sie verschwänden sonst erst, wenn jemand das Brett öffnet).
//   * Papierkorb: Termine und Abwesenheiten nach einem Jahr endgültig entfernen — routes/papierkorb.js.
//   * Liegengebliebenes aufräumen — reste.js.
//
// Jede Aufgabe steht in ihrem eigenen try/catch und hat ihren eigenen Tagesmerker: Fällt eine aus, laufen
// die anderen trotzdem — und die ausgefallene versucht es in der nächsten Minute wieder, nicht erst morgen.
const { berlinJetzt } = require('./zeit');

let timer = null;
const erledigtAm = {};   // Aufgabe → Kalendertag des letzten GELUNGENEN Laufs

/** Die Aufgaben einer Minute. Liefert, was passiert ist (für Tests). `jetzt` lässt sich stellen. */
function minutenLauf(db, jetzt) {
  const aus = {};
  const versuche = (name, fn) => { try { aus[name] = fn(); } catch (e) { console.error(`Zeitplaner: ${name} fehlgeschlagen:`, e && e.message); } };
  versuche('termine', () => {
    const r = require('./routes/termine').erinnerungenPruefen(db, jetzt);
    return r.length;
  });
  versuche('abholen', () => require('./routes/tag').abholanfragenErinnern(db, jetzt).length);
  versuche('notizen', () => {
    const r = require('./notiz-erinnerungen').faelligePruefen(db, jetzt);
    if (r.length) require('./sse').broadcast('notes');
    return r.length;
  });
  return aus;
}

const TAGESAUFGABEN = {
  serien: (db, heute) => require('./routes/termine').serienNachziehen(db, heute),
  aushaenge: (db, heute) => {
    const ab = db.prepare("SELECT title FROM bulletin_entries WHERE auto_delete_date IS NOT NULL AND auto_delete_date != '' AND auto_delete_date < ?").all(heute);
    if (!ab.length) return 0;
    db.prepare("DELETE FROM bulletin_entries WHERE auto_delete_date IS NOT NULL AND auto_delete_date != '' AND auto_delete_date < ?").run(heute);
    require('./reste').nachLoeschen(db, 'bulletin_entries');
    require('./audit').logAudit(db, { userId: null, username: 'System', action: 'bulletin_ablauf',
      details: `${ab.length} ${ab.length === 1 ? 'Aushang' : 'Aushänge'} nach Ablauf entfernt: ` + ab.map(a => `„${a.title}"`).join(', ') });
    require('./sse').broadcast('bulletin');
    return ab.length;
  },
  papierkorb: (db) => require('./routes/papierkorb').altesEntfernen(db),
  reste: (db) => require('./reste').aufraeumen(db, 'Tageslauf').length,
};

/** Was heute noch nicht gelaufen ist. Liefert { aufgabe: ergebnis } der Aufgaben, die jetzt liefen. */
function tagesLauf(db, jetzt) {
  const heute = berlinJetzt(jetzt).slice(0, 10);
  const aus = {};
  for (const [name, fn] of Object.entries(TAGESAUFGABEN)) {
    if (erledigtAm[name] === heute) continue;
    try { aus[name] = fn(db, heute); erledigtAm[name] = heute; }   // Merker erst NACH dem Gelingen
    catch (e) { console.error(`Zeitplaner: Tagesaufgabe ${name} fehlgeschlagen:`, e && e.message); }
  }
  return aus;
}

function start(getDb) {
  if (timer) return;
  // Der Start hat heute schon aufgeräumt (database/init.js) — der Tageslauf dafür ist erst morgen wieder
  // dran. Liefe er 15 s nach dem Booten gleich noch einmal, verdeckte er im Test einen Lösch-Weg ohne Aufräumen.
  erledigtAm.reste = berlinJetzt().slice(0, 10);
  const lauf = () => {
    try { minutenLauf(getDb()); tagesLauf(getDb()); } catch (e) { console.error('Zeitplaner fehlgeschlagen:', e && e.message); }
  };
  setTimeout(lauf, 15000);              // kurz nach dem Start einmal
  timer = setInterval(lauf, 60 * 1000);
}

module.exports = { start, minutenLauf, tagesLauf, TAGESAUFGABEN };
