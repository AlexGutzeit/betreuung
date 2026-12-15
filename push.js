// Web-Push-Versand. Reines Hilfsmodul (kein Express-Router) — wird an den Ereignis-Stellen
// (Aushang, Nachricht, Termin, Krankmeldung, Vorrat, Tagesnotiz, Notiz) aufgerufen und sendet echte
// Handy-/Desktop-Benachrichtigungen an die Betroffenen. Ziel ist immer „wessen Zähler steigt"
// (Logik analog routes/badges.js), nie der Auslöser selbst. WER die Betroffenen sind, sagt rechte.js.
//
// Fehlen die VAPID-Schluessel (.env), ist alles ein No-op — die App laeuft normal weiter,
// nur ohne Push. Der Versand ist „fire-and-forget": er darf den ausloesenden Request nicht
// verzoegern und Fehler eines Geraets duerfen die anderen nicht abbrechen.

const webpush = require('web-push');
const { iconBasePath } = require('./routes/branding');

// Die Kategorien — je eine Spalte in push_prefs und ein Schalter unter „Mein Konto". EINE Liste für
// Versand (hier), Schalter (routes/push.js) und Oberfläche (/api/push/prefs liefert sie mit).
//   fuer: wem der Schalter überhaupt angeboten wird — Eltern bekommen keine Krankmeldungen anderer,
//         das Team keine Tagesnotizen.
const KATEGORIEN = [
  { id: 'bulletin',    name: 'Aushänge',                    fuer: ['team', 'eltern'], icon: '/icons/cat-bulletin.png' },
  { id: 'nachrichten', name: 'Nachrichten',                 fuer: ['team', 'eltern'], icon: '/icons/cat-nachrichten.png' },
  { id: 'termine',     name: 'Termine und Erinnerungen',    fuer: ['team', 'eltern'], icon: '/icons/cat-termine.png' },
  { id: 'abwesenheit', name: 'Krank- und Abholmeldungen',   fuer: ['team'],           icon: '/icons/cat-absences.png' },
  { id: 'abholen',     name: 'Abholen („Wer holt ab?")',     fuer: ['eltern'],         icon: '/icons/cat-abholen.png' },
  { id: 'vorrat',      name: 'Vorrat (bitte mitbringen)',   fuer: ['team', 'eltern'], icon: '/icons/cat-vorrat.png' },
  { id: 'tagesnotiz',  name: 'Tagesnotiz zu meinem Kind',   fuer: ['eltern'],         icon: '/icons/cat-tagesnotiz.png' },
  { id: 'notes',       name: 'Notizen',                     fuer: ['team'],           icon: '/icons/cat-notes.png' },
];
const KATEGORIE_IDS = KATEGORIEN.map(k => k.id);
const CATEGORY_ICONS = Object.fromEntries(KATEGORIEN.map(k => [k.id, k.icon]));

const VAPID_PUBLIC = process.env.VAPID_PUBLIC || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@example.com';

let enabled = false;
if (VAPID_PUBLIC && VAPID_PRIVATE) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
    enabled = true;
  } catch (e) {
    console.error('Web-Push deaktiviert — ungültige VAPID-Konfiguration:', e.message);
  }
}

function isEnabled() {
  return enabled;
}

function getPublicKey() {
  return enabled ? VAPID_PUBLIC : null;
}

// category: eine Kennung aus KATEGORIEN — entspricht der Spalte in push_prefs. Ohne Kategorie (null)
// wird nicht gefiltert: Die Testmeldung und die Meldung, dass die Betreuung ausfällt, kommen immer an.
// payload: { title, body, url } — url ist die App-Route (Hash) fuer notificationclick.
// Sendet an alle Abos der Zielnutzer, die die Kategorie nicht abgeschaltet haben.
// Abgelaufene Abos (404/410) werden entfernt.
async function notifyUsers(db, userIds, category, payload, excludeUserId) {
  if (!enabled) return;
  try {
    const targets = [...new Set((userIds || []).filter(id => id != null && id !== excludeUserId))];
    if (targets.length === 0) return;

    // Kategorie-Schalter je Nutzer pruefen (fehlende Zeile = Standard „an").
    // Ohne Kategorie (z. B. Test-Push) wird nicht gefiltert. Nur erlaubte Spaltennamen zulassen.
    const allowed = (category && KATEGORIE_IDS.includes(category))
      ? targets.filter(uid => {
          const pref = db.prepare('SELECT ' + category + ' AS v FROM push_prefs WHERE user_id = ?').get(uid);
          return !pref || pref.v == null || pref.v === 1;
        })
      : targets;
    if (allowed.length === 0) return;

    // Zentrale Sperre: ausgestellte (deaktivierte) Nutzer bekommen NIE Push — egal welcher Ausloeser
    // sie in userIds reicht. COALESCE(active,1)=1 schliesst nur active=0 aus (Altstaende ohne Spalte
    // gelten als aktiv).
    const placeholders = allowed.map(() => '?').join(',');
    const subs = db.prepare(
      `SELECT s.id, s.endpoint, s.p256dh, s.auth
       FROM push_subscriptions s JOIN users u ON u.id = s.user_id
       WHERE s.user_id IN (${placeholders}) AND COALESCE(u.active, 1) = 1`
    ).all(...allowed);
    if (subs.length === 0) return;

    // Icon-Auswahl (rechtes Bild der Meldung): ausdrueckliches payload.icon hat Vorrang,
    // sonst ein Kategorie-Symbol (wie in der Seitenleiste), sonst das Branding-Logo des Kunden.
    // Das linke App-Avatar (PWA-Icon) bleibt davon unberuehrt.
    let brandIcon = '/icons/icon-192x192.png';
    try { brandIcon = iconBasePath() + '/icon-192x192.png'; } catch (_) {}
    const icon = payload.icon || CATEGORY_ICONS[category] || brandIcon;
    const body = JSON.stringify({
      title: payload.title || 'Betreuung',
      body: payload.body || '',
      url: payload.url || '/',
      // Was genau gemeint ist ({ art, id[, datum] }) — die App springt beim Antippen dorthin und hebt es
      // hervor (29.09.2026). Ohne Ziel (Zusammenfassung, Testmeldung) nur ins Menü bzw. gar nicht.
      ziel: payload.ziel || null,
      icon,
    });

    // urgency 'normal' (Standard) spart Akku; `payload.dringend` (Betreuung fällt aus, Krankmeldung
    // am Morgen) weckt das Gerät sofort. TTL 1 Tag: ältere, verpasste Meldungen sind ohnehin veraltet.
    const sendOpts = { urgency: payload.dringend ? 'high' : 'normal', TTL: 86400 };
    await Promise.all(subs.map(async (s) => {
      const subscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
      try {
        await webpush.sendNotification(subscription, body, sendOpts);
      } catch (err) {
        const code = err && err.statusCode;
        if (code === 404 || code === 410) {
          // Abo existiert auf dem Push-Dienst nicht mehr → aufraeumen.
          try { db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id); } catch (_) {}
        } else {
          console.error('Push-Versand fehlgeschlagen (Status ' + code + '):', err && err.message);
        }
      }
    }));
  } catch (e) {
    console.error('notifyUsers fehlgeschlagen:', e.message);
  }
}

module.exports = { isEnabled, getPublicKey, notifyUsers, KATEGORIEN, KATEGORIE_IDS };
