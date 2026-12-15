// --- Login ---
function renderLogin() {
  $app().innerHTML = `
    <div class="login-container">
      <div class="login-card">
        <h1>${esc(APP_NAME)}</h1>
        <p class="subtitle">Bitte melde dich an</p>
        ${S.anmeldeHinweis ? `<div class="login-hinweis" role="status">${esc(S.anmeldeHinweis)}</div>` : ''}
        <div class="error-msg" id="login-error"></div>
        <form id="login-form">
          <div class="form-group">
            <label>Benutzername</label>
            <input type="text" class="form-control" id="login-user" autocomplete="username" required>
          </div>
          <div class="form-group">
            <label>Passwort</label>
            <input type="password" class="form-control" id="login-pass" autocomplete="current-password" required>
          </div>
          <button type="submit" class="btn btn-primary btn-block">Anmelden</button>
        </form>
      </div>
      ${legalLinksHtml()}
    </div>`;
  document.getElementById('login-form').addEventListener('submit', handleLogin);
}

// Zweiter Schritt: Code aus der Authenticator-App. Eigene Maske statt eines zusätzlichen Feldes in
// der ersten — vorher weiss ja niemand, ob überhaupt ein Code verlangt wird.
function renderLoginCode(zwischenToken, geraetMerkbar) {
  $app().innerHTML = `
    <div class="login-container">
      <div class="login-card">
        <h1>${esc(APP_NAME)}</h1>
        <p class="subtitle">Code aus deiner Authenticator-App</p>
        <div class="error-msg" id="login-error"></div>
        <form id="code-form">
          <div class="form-group">
            <label>6-stelliger Code</label>
            <input type="text" class="form-control" id="login-code" inputmode="numeric" autocomplete="one-time-code"
                   pattern="[0-9 ]*" maxlength="7" placeholder="123456" required autofocus
                   style="font-size:1.5rem; letter-spacing:.3em; text-align:center">
          </div>
          ${geraetMerkbar ? `
          <div class="form-group" style="display:flex; align-items:center; gap:.5rem">
            <input type="checkbox" id="login-geraet-merken" checked style="width:auto">
            <label for="login-geraet-merken" style="margin:0">Diesem Gerät vertrauen</label>
          </div>` : ''}
          <button type="submit" class="btn btn-primary btn-block">Anmelden</button>
          <button type="button" class="btn btn-block" id="code-abbrechen" style="margin-top:.5rem">Abbrechen</button>
        </form>
      </div>
      ${legalLinksHtml()}
    </div>`;
  document.getElementById('code-abbrechen').addEventListener('click', () => renderLogin());
  document.getElementById('code-form').addEventListener('submit', (e) => handleLoginCode(e, zwischenToken));
}

async function handleLoginCode(e, zwischenToken) {
  e.preventDefault();
  const code = document.getElementById('login-code').value.replace(/\s/g, '');
  const merken = !!(document.getElementById('login-geraet-merken') || {}).checked;
  try {
    const data = await api('POST', '/api/auth/login/2fa', { zwischen_token: zwischenToken, code, geraet_merken: merken });
    if (!data) return;
    anmeldungAbschliessen(data);
  } catch (err) {
    // Der Zwischenschritt gilt nur 5 Minuten. Danach half kein Code mehr, und heraus kam man nur
    // über „Abbrechen" (R13) — jetzt geht es von selbst zurück zur Passworteingabe, mit Hinweis.
    if (err.code === 'ZWISCHENSCHRITT_ABGELAUFEN') {
      S.anmeldeHinweis = 'Der Code kam zu spät — nach dem Passwort bleiben dafür 5 Minuten. Bitte noch einmal anmelden.';
      renderLogin();
      return;
    }
    const el = document.getElementById('login-error');
    el.textContent = err.message;
    el.style.display = 'block';
    const feld = document.getElementById('login-code');
    if (feld) { feld.value = ''; feld.focus(); }
  }
}

// Gemeinsamer Abschluss beider Wege (mit und ohne Code).
function anmeldungAbschliessen(data) {
  S.token = data.token;
  S.user = data.user;
  localStorage.setItem('token', data.token);
  localStorage.setItem('user', JSON.stringify(data.user));
  // R1: Entwuerfe eines ANDEREN, der vorher auf diesem Geraet angemeldet war, entsorgen — die
  // eigenen bleiben. Und zurueck dorthin, wo die Sitzung abgelaufen ist: Dort bietet das Formular
  // den gesicherten Entwurf sofort an.
  entwuerfeFremderLoeschen(data.user.id);
  const ziel = rueckkehrZiel(data.user.id);
  S.anmeldeHinweis = null;
  // Aus einer Meldung gekommen (abgemeldet angetippt)? Dann dorthin — die Meldung ist das, was man wollte
  const ausMeldung = S._nachAnmeldung; S._nachAnmeldung = null;
  navigate(ausMeldung || ziel || '/start');
  S.betrieb = null;   // gehört zum Konto: Eltern bekommen weniger als das Team
  initSSE();
  loadBadges();
  syncPushSubscription();
  refreshUser();   // holt auch den Zwei-Faktor-Zustand
  avatarStandLaden().then(() => avatareLaden(document));
}

// Dezente Impressum/Datenschutz-Links — nur zeigen, was hinterlegt ist (white-label: frischer Deploy bleibt sauber).
function legalLinksHtml() {
  const parts = [];
  if (S.hasLegal.impressum) parts.push('<a href="#/impressum">Impressum</a>');
  if (S.hasLegal.datenschutz) parts.push('<a href="#/datenschutz">Datenschutz</a>');
  return parts.length ? `<div class="login-legal">${parts.join(' · ')}</div>` : '';
}

// Öffentlich abrufbare Flags (auch ausgeloggt), damit Login-Seite + Nav wissen, ob Rechtstexte existieren.
async function loadLegalFlags() {
  try {
    const d = await api('GET', '/api/legal');
    if (!d) return;
    S.hasLegal = {
      impressum: !!(d.impressum && d.impressum.trim()),
      datenschutz: !!(d.datenschutz && d.datenschutz.trim()),
    };
    if (S.hasLegal.impressum || S.hasLegal.datenschutz) render(); // Links/Nav nachziehen
  } catch (_) {}
}

// Rechtsseite (Impressum/Datenschutz). Funktioniert eingeloggt UND ausgeloggt (Impressumspflicht).
async function renderLegal(kind) {
  const title = kind === 'datenschutz' ? 'Datenschutzerklärung' : 'Impressum';
  const back = (S.token && S.user) ? `<a href="#${S._lastRoute || '/start'}">← Zurück</a>` : '<a href="#/login">← Zurück zur Anmeldung</a>';
  // Erst der Rahmen mit Kreisel, dann der Text. Ohne Anmeldung gibt es kein .main — deshalb
  // zielt die Fehleranzeige auf den Textblock selbst.
  const card = `<div class="legal-page"><h1>${esc(title)}</h1><div class="legal-body" id="legal-body"><div class="loading"><div class="spinner"></div></div></div><p class="legal-back">${back}</p></div>`;
  if (S.token && S.user) {
    $app().innerHTML = layout(card, kind);
    bindLayout();
  } else {
    $app().innerHTML = `<div class="login-container"><div class="login-card legal-standalone">${card}</div></div>`;
  }
  // Frueher: Fehler geschluckt → „Für diese Seite wurde noch kein Inhalt hinterlegt", obwohl nur
  // kein Netz da war (R4).
  const data = await seiteLaden(() => api('GET', '/api/legal'), () => renderLegal(kind), '#legal-body');
  if (!data) return;
  const raw = kind === 'datenschutz' ? data.datenschutz : data.impressum;
  const el = document.getElementById('legal-body');
  if (!el) return;
  el.innerHTML = (raw && raw.trim())
    ? esc(raw).replace(/\n/g, '<br>')
    : `<p class="legal-empty">Für diese Seite wurde noch kein Inhalt hinterlegt.${(S.user && canSeeSettings()) ? ' Du kannst ihn unter <a href="#/settings">Einstellungen → Rechtliches</a> eintragen.' : ''}</p>`;
}

async function handleLogin(e) {
  e.preventDefault();
  const username = document.getElementById('login-user').value.trim();
  const password = document.getElementById('login-pass').value;
  try {
    const data = await api('POST', '/api/auth/login', { username, password });
    if (!data) return;
    // Verlangt der Server einen Code, kommt hier noch KEIN Token — nur der Zwischen-Token.
    if (data.zwei_faktor_erforderlich) {
      renderLoginCode(data.zwischen_token, data.geraet_merkbar);
      return;
    }
    anmeldungAbschliessen(data);
  } catch (err) {
    const el = document.getElementById('login-error');
    el.textContent = err.message;
    el.style.display = 'block';
  }
}

// Was der Anmeldeseite nach einem AUTOMATISCHEN Abmelden gesagt wird — je nach Grund.
function _abmeldeHinweis(grund, gesichert) {
  if (grund === 'SITZUNG_ABGELAUFEN') {
    return 'Deine Sitzung ist abgelaufen. Bitte melde dich neu an.'
      + (gesichert ? ' Deine nicht gespeicherten Eingaben sind gesichert und werden dir danach wieder angeboten.' : '');
  }
  if (grund === 'SITZUNG_BEENDET') return 'Diese Anmeldung wurde auf allen Geräten beendet. Bitte melde dich neu an.';
  if (grund === 'KONTO_AUSGESTELLT') return 'Dieses Konto ist gesperrt oder ruht. Bitte wende dich an die Leitung.';
  if (grund === 'KONTO_GELOESCHT') return 'Dieses Konto gibt es nicht mehr.';
  return 'Bitte melde dich neu an.';
}

// manual = bewusster Klick auf „Abmelden". grund = Code des Servers beim automatischen Abmelden
// (siehe middleware/auth.js, GRUND). Ohne grund (z. B. nach dem Einspielen einer Sicherung) wird
// wie bisher alles geloescht.
async function logout(manual, grund) {
  // Mehrere gleichzeitige Anfragen (Promise.all) melden dasselbe 401 — nur das ERSTE zaehlt,
  // sonst saehe der zweite Durchlauf schon die Anmeldeseite und merkte sich die falsche Stelle.
  if (!manual && !S.token) return;
  // Was jetzt noch laedt, gehoert zur alten Sitzung und darf nichts mehr zeichnen (R5). Die
  // Anmeldeseite kommt erst mit dem naechsten hashchange — bis dahin liefe eine Seite sonst mit
  // halben Daten (api() gibt nach 401 `null`) weiter.
  renderToken();
  // Nur der bewusste „Abmelden"-Klick: Push-Abo dieses Geraets abmelden (wichtig auf geteilten
  // Geraeten) und serverseitig fuers Audit-Log abmelden — beides MUSS passieren, solange das Token
  // noch gueltig ist, daher VOR dem Loeschen. Der automatische Logout (401) ruft logout(false, grund)
  // — dort protokolliert der Server ein Ablaufen bereits selbst als 'session_expired'.
  if (manual && S.token) {
    // Höchstens 5 s — Abmelden darf nie am Push-Abbau hängen bleiben (R7). Der Hintergrunddienst hat
    // ohnehin eine eigene Zeitgrenze; diese hier deckt zusätzlich ein zähes Netz beim Abmelden des Abos ab.
    try { await Promise.race([disablePush(), new Promise(fertig => setTimeout(fertig, 5000))]); }
    catch (_) { /* Push bleibt zur Not aktiv — kein Logout-Blocker */ }
    api('POST', '/api/auth/logout').catch(() => {});
  }
  stopSSE();
  // R1: Nur eine ABGELAUFENE Sitzung behaelt die Entwuerfe — derselbe Mensch meldet sich gleich
  // wieder an. Bewusstes Abmelden, „auf allen Geraeten beendet" (typisch: Handy verloren),
  // Ausstellen, Loeschen: Entwuerfe enthalten Kunde/Adresse/Notiz und muessen weg.
  if (!manual && grund === 'SITZUNG_ABGELAUFEN') {
    const gesichert = entwuerfeFuerNeuanmeldungSichern();   // VOR dem Leeren von S.user
    rueckkehrMerken(S.user && S.user.id, getRoute());
    S.anmeldeHinweis = _abmeldeHinweis(grund, gesichert);
  } else {
    entwurfAllesLoeschen();
    rueckkehrVergessen();
    S.anmeldeHinweis = manual ? null : _abmeldeHinweis(grund, 0);
  }
  S.token = null;
  S.user = null;
  S.betrieb = null;
  S._ziel = null;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  localStorage.removeItem('zwei_faktor');
  S.zweiFaktor = null;
  if ('clearAppBadge' in navigator) navigator.clearAppBadge().catch(() => {});
  navigate('/login');
}

// Holt den aktuellen Nutzer (inkl. Rechte wie can_plan) frisch vom Server und aktualisiert S.user.
// Nötig, weil S.user aus der Login-Antwort gecacht ist — ändert ein Admin z.B. das Planungsrecht,
// soll das ohne erneutes Login (nach F5 / Tab-Rückkehr) greifen. Re-Render nur bei echter Rechte-Änderung.
// Das Profilbild in der Kopfzeile und im Menükopf neu holen — nach dem Hochladen oder Entfernen.
function kopfzeileAvatarAktualisieren() {
  const platz = document.getElementById('kopf-avatar');
  if (platz) { platz.innerHTML = avatarHtml(S.user, 28); avatareLaden(platz); }
  const menue = document.getElementById('menue-avatar');   // dasselbe Bild im Menükopf
  if (menue) { menue.innerHTML = avatarHtml(S.user, 44); avatareLaden(menue); }
}

async function refreshUser() {
  if (!S.token) return;
  try {
    const d = await api('GET', '/api/auth/me');
    if (!d || !d.user) return;
    // Rolle und ALLE Rechte vergleichen, nicht eine Teilliste (R8): Vorher fehlten can_order und die
    // Lagerrechte — eine Rechtevergabe zeigte sich erst nach einem Seitenwechsel. Die Liste kommt aus
    // dem Objekt selbst, damit ein neues Recht nicht wieder vergessen wird.
    // Dazu, was die Familienseite darf (Eltern oder Bezugsperson, welche Haken): Ändert die Leitung es, soll das Menü ohne F5 folgen.
    const norm = u => u ? [u.role, ...Object.keys(u).filter(k => k.startsWith('can_')).sort().map(k => k + '=' + (Number(u[k]) || 0)),
      u.ist_eltern ? 'E' : '', JSON.stringify(u.f_rechte || {})].join('|') : '';
    // Der Zwei-Faktor-Zustand gehoert mit in den Vergleich: Schaltet der Chef die Pflicht scharf,
    // soll die Oberflaeche ohne F5 auf „Mein Konto" umlenken.
    const zfNorm = z => z ? [!!z.einrichtung_noetig, !!z.eingerichtet, z.modus].join('|') : '';
    const changed = norm(S.user) !== norm(d.user) || zfNorm(S.zweiFaktor) !== zfNorm(d.zwei_faktor);
    S.user = d.user;
    S.zweiFaktor = d.zwei_faktor || null;
    localStorage.setItem('user', JSON.stringify(d.user));
    // Getrennt vom Nutzer abgelegt: `user` wird eins zu eins weitergereicht, der 2FA-Zustand hat
    // dort nichts verloren. Im Speicher, damit nach F5 nicht kurz die normale App aufblitzt.
    try { localStorage.setItem('zwei_faktor', JSON.stringify(d.zwei_faktor || null)); } catch (_) {}
    if (changed) render();
  } catch (_) { /* offline o.ä.: alter Stand bleibt bestehen */ }
}

// Echtzeit-Updates (SSE). Statt des langen Login-Tokens haengt der Client ein nur 60 s gueltiges
// Ticket an die URL und holt fuer JEDE (Wieder-)Verbindung ein frisches. Wiederverbinden uebernehmen
// wir selbst (EventSource wuerde sonst stur die alte, abgelaufene URL erneut verwenden).
let _sseStopped = false;
let _sseReconnectTimer = null;
let _sseBackoff = 1000;

// Tippt der Nutzer gerade, oder hat er ein Eingabeformular offen? Dann NICHT live neu aufbauen — sonst
// verschwindet das halb ausgefüllte Formular, sobald ein Kollege etwas speichert (Datenverlust).
// Die Änderung des Kollegen sieht er beim nächsten eigenen Seitenwechsel.
function _editorBusy(...areaSelectors) {
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return true;
  for (const sel of areaSelectors) {
    const el = document.querySelector(sel);
    if (el && el.offsetParent !== null && el.innerHTML.trim() !== '') return true;
  }
  return false;
}

// Was eine Live-Meldung des Servers auf welcher Seite auslöst: Art → [Adresse(n), Zeichner].
// Die Meldung selbst trägt keine Daten, nur die Art („es hat sich etwas an den Terminen getan") — die Seite
// holt sich frisch, was SIE sehen darf. Eine Adresse mit „/" am Ende gilt auch für alles darunter.
const LIVE = {
  bulletin: [['/bulletin', () => renderBulletin()], ['/start', () => renderStart()]],
  'bulletin-gelesen': [['/bulletin', () => { if (istTeam()) renderBulletin(); }]],
  termine: [['/kalender', () => renderKalender()], ['/start', () => renderStart()], ['/heute/', () => renderHeute(getRoute().split('/')[2])]],
  abwesenheit: [['/abwesenheit', () => renderAbwesenheit()], ['/heute/', () => renderHeute(getRoute().split('/')[2])], ['/start', () => renderStart()]],
  tag: [['/heute/', () => renderHeute(getRoute().split('/')[2])], ['/start', () => renderStart()]],
  tagesnotiz: [['/tagesnotizen', () => renderTagesnotizen()], ['/heute/', () => renderHeute(getRoute().split('/')[2])], ['/start', () => renderStart()]],
  vorrat: [['/vorrat', () => renderVorrat()], ['/heute/', () => renderHeute(getRoute().split('/')[2])], ['/start', () => renderStart()]],
  nachrichten: [['/nachrichten', () => renderNachrichten()]],
  'nachrichten-gelesen': [['/nachrichten', () => renderNachrichten()]],
  // '/kinder/' deckt Liste UND offenen Steckbrief ab: Geben die Eltern einer Bezugsperson Allergien und Hinweise frei
  // (oder nimmt das Team jemanden heraus), soll der offene Steckbrief der anderen folgen.
  familien: [['/familien', () => renderFamilien()], ['/kinder/', () => { const id = getRoute().split('/')[2]; if (id) renderKind(id); else renderKinder(); }], ['/team', () => renderTeam()], ['/heute/', () => renderHeute(getRoute().split('/')[2])], ['/start', () => renderStart()]],
};
const _routePasst = (route, adresse) => adresse.endsWith('/') ? (route === adresse.slice(0, -1) || route.startsWith(adresse)) : route === adresse;

function _sseOnMessage(e) {
  let p; try { p = JSON.parse(e.data); } catch (_) { return; }
  // Die Zähler laufen auf JEDER Seite mit — auch bei eigenen Aktionen (ein zweites Gerät, ein zweiter Tab)
  if (p.type !== 'notes-anwesend') loadBadges();
  if (p.originTab === S.tabId) return;
  // Familienseite: Ändert jemand etwas an den Familien (Haken einer Bezugsperson, Zugang verbunden oder gelöst), können
  // sich die EIGENEN Rechte geändert haben — Menü und Seitenwahl hängen daran. refreshUser() baut nur neu auf, wenn
  // sich wirklich etwas geändert hat; mit offenem Dialog oder halb Getipptem wartet es bis zum nächsten Schritt.
  if (p.type === 'familien' && istEltern() && !document.querySelector('.modal-overlay') && !_editorBusy()) refreshUser();
  const route = getRoute();
  // Ein offener Nachrichten-Faden wird nur ERGÄNZT, nie neu aufgebaut — sonst wäre die halb getippte Antwort weg
  if ((p.type === 'nachrichten' || p.type === 'nachrichten-gelesen') && /^\/nachrichten\/\d+$/.test(route)) { fadenAuffrischen(); return; }
  // Notizen: leise auffrischen statt neu aufbauen — bei Live-Notizen kommen diese Meldungen im Sekundentakt
  if ((p.type === 'notes' || p.type === 'notes-anwesend') && route === '/notes' && !_editorBusy('#note-form-area')) { notizenAuffrischen(); return; }
  // Tippt jemand gerade oder ist ein Dialog offen, bleibt die Seite stehen: Ein Neuaufbau risse das halb
  // ausgefüllte Formular weg. Die Änderung der anderen sieht man beim nächsten eigenen Schritt.
  if (document.querySelector('.modal-overlay') || _editorBusy()) return;
  for (const [adresse, zeichnen] of (LIVE[p.type] || [])) {
    if (_routePasst(route, adresse)) { try { zeichnen(); } catch (err) { console.error(err); } return; }
  }
}

function scheduleSSEReconnect() {
  if (_sseStopped || _sseReconnectTimer) return;
  const delay = _sseBackoff;
  _sseBackoff = Math.min(_sseBackoff * 2, 30000); // exponentiell, max. 30 s
  _sseReconnectTimer = setTimeout(() => { _sseReconnectTimer = null; connectSSE(); }, delay);
}

async function connectSSE() {
  if (_sseStopped || !S.token) return;
  if (S.sse) { try { S.sse.close(); } catch (_) {} S.sse = null; }
  let ticket;
  try {
    const r = await api('GET', '/api/events/ticket');
    if (!r || !r.ticket) return;        // null = 401/abgemeldet (api() hat schon ausgeloggt) → nicht erneut versuchen
    ticket = r.ticket;
  } catch (_) {
    scheduleSSEReconnect();             // Netzwerkfehler → spaeter erneut versuchen
    return;
  }
  if (_sseStopped || !S.token) return;
  const es = new EventSource('/api/events?ticket=' + encodeURIComponent(ticket));
  S.sse = es;
  es.onopen = () => {
    _sseBackoff = 1000;                     // erfolgreiche Verbindung → Backoff zuruecksetzen
    // Die Zaehler werden sonst NUR gesendet, nie geholt. War die Verbindung weg (Handy im Standby,
    // Funkloch, Tab im Hintergrund), sind alle Aenderungen aus dieser Zeit verloren — der Coin blieb
    // dann auf einem Stand stehen, den es nicht mehr gibt, bis jemand die Seite neu laedt. Nach jedem
    // Verbindungsaufbau also den echten Stand nachziehen.
    loadBadges();
  };
  es.onmessage = _sseOnMessage;
  es.onerror = () => {                  // getrennt / Ticket abgelaufen / Server-Force-Close → frisch verbinden
    try { es.close(); } catch (_) {}
    if (S.sse === es) S.sse = null;
    scheduleSSEReconnect();
  };
}

function initSSE() {
  _sseStopped = false;
  _sseBackoff = 1000;
  if (S.sse) return;
  connectSSE();
}

function stopSSE() {
  _sseStopped = true;
  if (_sseReconnectTimer) { clearTimeout(_sseReconnectTimer); _sseReconnectTimer = null; }
  if (S.sse) { try { S.sse.close(); } catch (_) {} S.sse = null; }
}

// --- Layout ---
// Das Menü: Eltern und Team bekommen verschiedene Punkte. Was hier NICHT steht, ist damit nur versteckt —
// gesperrt wird auf dem Server (rechte.js).
//   [Adresse, Kennung für „aktiv", Symbol, Beschriftung, Zähler (oder ''), sichtbar?]
function menuePunkte() {
  const team = istTeam(), eltern = istEltern();
  // Die Familienseite sieht, wofür sie ein Recht hat: Eltern alles, eine Bezugsperson nur das Angehakte.
  const r = (recht) => team || fRecht(recht);
  return [
    ['/start', 'start', '&#127968;', 'Start', eltern ? 'abholen' : '', true],
    ['/heute', 'heute', '&#9728;&#65039;', 'Heute', 'heute', team],
    ['/kalender', 'kalender', '&#128197;', 'Kalender', '', r('kalender')],
    ['/bulletin', 'bulletin', '&#128204;', 'Aushänge', 'bulletin', r('aushang')],
    ['/nachrichten', 'nachrichten', '&#128172;', 'Nachrichten', 'nachrichten', r('nachrichten')],
    ['/abwesenheit', 'abwesenheit', '&#129298;', eltern ? 'Krank / Urlaub melden' : 'Krank / Urlaub', 'abwesenheit', r('melden')],
    ['/vorrat', 'vorrat', '&#129530;', eltern ? 'Bitte mitbringen' : 'Vorrat', 'vorrat', team || istElternteil()],
    ['/tagesnotizen', 'tagesnotizen', '&#128211;', 'Tagesnotizen', 'tagesnotiz', r('tagesnotiz')],
    ['/kinder', 'kinder', '&#128118;', istElternteil() ? 'Mein Kind' : 'Kinder', '', true],
    ['/nachweis', 'nachweis', '&#9201;&#65039;', 'Stundennachweis', '', r('tagesnotiz')],
    ['/notes', 'notes', '&#128221;', 'Notizen', 'notes', team],
    ['/documents', 'documents', '&#128193;', 'Dokumente', '', r('aushang')],
    ['/kontakte', 'kontakte', '&#129309;', 'Kontakte', '', true],
    null,   // Trennlinie: darunter Verwaltung und Persönliches
    ['/familien', 'familien', '&#128106;', 'Familien', '', team],
    ['/team', 'team', '&#128101;', 'Team', '', istLeitung()],
    ['/konto', 'konto', '&#128100;', 'Mein Konto', '', true],
    ['/settings', 'settings', '&#9881;&#65039;', 'Einstellungen', '', canSeeSettings()],
    ['/audit', 'audit', '&#128220;', 'Protokoll', '', isAdmin()],
    ['/papierkorb', 'papierkorb', '&#128465;&#65039;', 'Papierkorb', '', istLeitung()],
  ];
}

// Der Plus-Knopf unten rechts: auf welcher Seite er was anlegt (und für wen es ihn gibt)
function plusKnopf(activeNav) {
  // Nur wo die Seite keinen eigenen Knopf im Kopf hat (die anderen Seiten tragen ihr „Neu …" oben)
  const knopf = {
    kalender: [darfTermine(), 'Neuer Termin'],
    bulletin: [darfAushang(), 'Neuer Aushang'],
    notes: [istTeam(), 'Neue Notiz'],
  }[activeNav];
  return (knopf && knopf[0]) ? `<button class="fab" id="fab-new" title="${knopf[1]}" aria-label="${knopf[1]}">+</button>` : '';
}

function layout(content, activeNav) {
  const punkt = (p) => {
    if (!p) return '<div class="sidebar-divider"></div>';
    const [adresse, kennung, symbol, text, zaehler, sichtbar] = p;
    if (!sichtbar) return '';
    const n = zaehler ? (S.badges[zaehler] || 0) : 0;
    return `<a href="#${adresse}" class="${activeNav === kennung ? 'active' : ''}">
          <span class="icon">${symbol}</span> ${text}
          ${zaehler ? `<span class="nav-badge" id="nav-badge-${zaehler}"${n ? '' : ' style="display:none"'}>${n || ''}</span>` : ''}
        </a>`;
  };
  return `
    <div class="sidebar-overlay" id="sidebar-overlay"></div>
    <div class="sidebar" id="sidebar" role="navigation" aria-label="Hauptmenü">
      <div class="sidebar-header">
        <div class="sidebar-kopf-text">
          <h2>${esc(S.user.name)}</h2>
          <span class="role-badge">${nurBezugsperson() ? 'Bezugsperson' : roleName(S.user.role)}</span>
        </div>
        <!-- Profilbild rechts neben Name und Rolle, führt wie oben in der Kopfzeile nach „Mein Konto".
             Ohne Bild verschwindet der ganze Link (CSS :has), damit kein unsichtbarer Tab-Stopp übrig bleibt. -->
        <a href="#/konto" class="sidebar-konto" id="menue-avatar" title="Mein Konto" aria-label="Mein Konto öffnen">${avatarHtml(S.user, 44)}</a>
      </div>
      <nav aria-label="Bereiche">
        ${menuePunkte().map(punkt).join('')}
        ${(S.hasLegal.impressum || S.hasLegal.datenschutz) ? `<div class="sidebar-divider"></div>
        ${S.hasLegal.impressum ? `<a href="#/impressum" class="${activeNav === 'impressum' ? 'active' : ''}">
          <span class="icon">&#167;</span> Impressum
        </a>` : ''}
        ${S.hasLegal.datenschutz ? `<a href="#/datenschutz" class="${activeNav === 'datenschutz' ? 'active' : ''}">
          <span class="icon">&#128274;</span> Datenschutz
        </a>` : ''}` : ''}
      </nav>
    </div>
    <div class="header" role="banner">
      <button class="menu-btn" id="menu-btn" aria-label="Menü öffnen" aria-controls="sidebar" aria-expanded="false">&#9776;</button>
      <span class="title">${esc(APP_NAME)}</span>
      <div class="user-info">
        <!-- Bild und Name führen nach „Mein Konto" — dort erwartet man sie. Der Menüpunkt bleibt daneben
             bestehen; beide Wege sind gewollt. Als <a>, damit Tastatur und Screenreader ihn finden. -->
        <a href="#/konto" class="konto-link" title="Mein Konto" aria-label="Mein Konto öffnen">
          <span id="kopf-avatar">${avatarHtml(S.user, 28)}</span>
          <span class="user-name">${esc(S.user.name)}</span>
        </a>
        <button class="logout-btn" id="logout-btn">Abmelden</button>
      </div>
    </div>
    <div class="main" role="main" id="hauptbereich">${content}</div>
    ${plusKnopf(activeNav)}
  `;
}

// Menü-Gruppen per Tippen, Klick oder Enter/Leertaste auf- und zuklappen — an jedem Gerät gleich.
// Kein Aufklappen per Hover (siehe style.css, .nav-group).
function navGruppeBinden(label) {
  if (!label) return;
  const umschalten = () => {
    const gruppe = label.closest('.nav-group');
    if (!gruppe) return;
    const offen = gruppe.classList.toggle('open');
    label.setAttribute('aria-expanded', offen ? 'true' : 'false');
  };
  label.addEventListener('click', umschalten);
  label.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); umschalten(); }
  });
}

function bindLayout() {
  // Profilbilder nachladen — bindLayout laeuft nach JEDEM Seitenaufbau, damit erwischt es die
  // Kopfzeile und alle Platzhalter der jeweiligen Seite in einem Aufwasch.
  try { avatareLaden(document); } catch (_) {}
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const menuBtn = document.getElementById('menu-btn');
  const logoutBtn = document.getElementById('logout-btn');
  const fab = document.getElementById('fab-new');

  // Der aktive Menuepunkt ist bisher nur farblich markiert — eine CSS-Klasse sagt einem
  // Screenreader nichts. aria-current benennt ihn als „aktuelle Seite" (B8b). Zentral hier statt
  // in ~20 Vorlagen einzeln.
  if (sidebar) sidebar.querySelectorAll('nav a').forEach(a => {
    if (a.classList.contains('active')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  const menueAuf = (auf) => {
    sidebar.classList.toggle('open', auf);
    overlay.classList.toggle('open', auf);
    if (menuBtn) menuBtn.setAttribute('aria-expanded', auf ? 'true' : 'false');
  };
  if (menuBtn) menuBtn.addEventListener('click', () => menueAuf(true));
  if (overlay) overlay.addEventListener('click', () => menueAuf(false));
  // Close sidebar on nav click
  if (sidebar) sidebar.querySelectorAll('nav a').forEach(a => {
    a.addEventListener('click', () => menueAuf(false));
  });
  // Escape schliesst das ausgeklappte Menue (auf dem Handy liegt es ueber dem Inhalt).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar && sidebar.classList.contains('open')) {
      menueAuf(false);
      if (menuBtn) menuBtn.focus();
    }
  });
  document.querySelectorAll('.nav-group-label').forEach(navGruppeBinden);

  if (logoutBtn) logoutBtn.addEventListener('click', () => logout(true));
  if (fab) fab.addEventListener('click', () => {
    const route = getRoute();
    if (route === '/kalender') terminFormular(null).then(ok => { if (ok) renderKalender(); });
    else if (route === '/bulletin') navigate('/bulletin/new');
    else if (route === '/notes') showNoteForm();
  });
}

