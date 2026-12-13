// --- Start der App: muss die LETZTE Skript-Datei sein (alle Seiten-Funktionen sind dann geladen) ---
// Doppel-Submit-Schutz fürs Auge (Ebene 2, app-weit): beim Absenden eines Formulars den Speichern-Button
// ausgrauen, damit man nicht 5× klickt (die Korrektheit garantiert ohnehin api() über Request-Coalescing).
// Bubble-Phase + „:not([disabled])": läuft NACH dem eigenen Submit-Handler des Formulars, sodass ein bereits
// vorhandener Schutz (z. B. B3 im Mitarbeiter-Formular) nicht doppelt/aushebelnd wirkt.
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!form || typeof form.querySelector !== 'function') return;
  const btn = form.querySelector('button[type="submit"]:not([disabled])');
  if (!btn) return;
  btn.disabled = true;
  const reenable = () => { btn.disabled = false; };
  const t = setTimeout(reenable, 1500); // Failsafe – deckt den Klick-Sturm ab; danach wieder bedienbar
  form.addEventListener('input', () => { clearTimeout(t); reenable(); }, { once: true }); // Validierungsfehler → sofort frei
});
window.addEventListener('hashchange', () => {
  // Echter Seitenwechsel: gemerkte Ansicht der alten Seite verwerfen, damit die neue oben startet.
  viewStateReset();
  render();
});
window.addEventListener('DOMContentLoaded', () => {
  _entwurfAufraeumen();     // abgelaufene Entwürfe (> 24 h) weg — nicht erst, wenn wieder ein Formular aufgeht (R28)
  seitenWachenEinrichten(); // erst jetzt sind alle Seiten-Funktionen geladen
  initViewStateKeeper();   // Scrollposition + aufgeklappte Bereiche über Neuaufbauten hinweg erhalten
  // Aus einer Meldung geöffnet, als die App zu war: Das genaue Ziel steht in ?meldung= (sw.js). Merken und
  // aus der Adresse nehmen (sonst griffe es beim nächsten Neuladen wieder). Nicht angemeldet: nach der Anmeldung.
  try {
    const m = new URLSearchParams(window.location.search).get('meldung');
    if (m) {
      zielVormerken(JSON.parse(m));
      if (!S.token) S._nachAnmeldung = window.location.hash.slice(1) || null;
      history.replaceState(history.state, '', window.location.pathname + window.location.hash);
    }
  } catch (_) { /* kaputtes Ziel: einfach normal starten */ }
  if (!S.token) navigate('/login');
  render();
  loadLegalFlags(); // öffentlich; blendet Impressum/Datenschutz-Links ein (auch ausgeloggt)
  // avatarStandLaden() zuerst und mit await: Ohne die Frischemarken wuesste avatarHtml() nicht,
  // wer ueberhaupt ein Bild hat, und es blieben ueberall Initialen stehen.
  if (S.token) { avatarStandLaden().then(() => avatareLaden(document)); initSSE(); loadBadges(); syncPushSubscription(); refreshUser(); }
});
// Beim Zurückkehren zum Tab Rechte/Rolle auffrischen (greift ohne F5, sobald der Tab wieder sichtbar ist)
// — und die Zähler gleich mit. Am Handy trennt das Betriebssystem den Live-Kanal, sobald der Bildschirm
// ausgeht; alles, was in dieser Zeit passiert, kommt nie an. Ohne dieses Nachziehen zeigte der Zähler
// noch eine ungelesene Nachricht, die längst gelesen war.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.token) {
    refreshUser(); loadBadges();
  }
});
