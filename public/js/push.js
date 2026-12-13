
// Browser-Unterstuetzung: Service Worker + Push + Notification muessen alle vorhanden sein.
function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

// iOS/iPadOS unterstuetzt Push nur in einer zum Home-Bildschirm hinzugefuegten PWA (installiert).
function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

// VAPID-Public-Key (Base64url) → Uint8Array fuer applicationServerKey.
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

// Der Hintergrunddienst der App (Service Worker) — mit Zeitgrenze (R7). `navigator.serviceWorker.ready`
// wartet EWIG, wenn er nicht läuft (manche Browser, private Fenster, blockierte Website-Daten). Daran
// hingen „Abmelden" und „Benachrichtigungen an/aus": Der Knopf tat einfach nichts. `null` heißt:
// nach 3 s kein Dienst — dann gibt es hier auch kein Push-Abo.
const HINTERGRUNDDIENST_WARTEN_MS = 3000;
function hintergrunddienst() {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise(fertig => setTimeout(() => fertig(null), HINTERGRUNDDIENST_WARTEN_MS)),
  ]);
}

async function getPushSubscription() {
  if (!pushSupported()) return null;
  const reg = await hintergrunddienst();
  return reg ? reg.pushManager.getSubscription() : null;
}

// Browserfehler beim Push-Abo auf Deutsch (R9). Sie kommen englisch und technisch, z. B. in Brave
// „Registration failed - push service error". null = unbekannt, dann bleibt die Originalmeldung.
function pushFehlerText(e) {
  const name = e && e.name, text = String((e && e.message) || '');
  if (name === 'NotAllowedError') return 'Benachrichtigungen sind im Browser nicht erlaubt. Das lässt sich in den Website-Einstellungen des Browsers wieder freigeben.';
  if (name === 'NotSupportedError') return 'Dieser Browser unterstützt keine Push-Benachrichtigungen.';
  if (name === 'InvalidStateError') return 'Der Browser lässt Push-Benachrichtigungen hier gerade nicht zu, z. B. in einem privaten Fenster.';
  if (name === 'AbortError' || /push service/i.test(text)) {
    return 'Der Push-Dienst des Browsers hat die Anmeldung abgelehnt. In Brave muss dafür in den Einstellungen unter Datenschutz die Nutzung der Google-Dienste für Push-Nachrichten erlaubt sein.';
  }
  return null;
}

// Abonnieren: Erlaubnis anfragen → VAPID-Key holen → subscribe → an Server melden.
async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Benachrichtigungen wurden im Browser nicht erlaubt.');
  const keyResp = await api('GET', '/api/push/key');
  if (!keyResp || !keyResp.key) throw new Error('Push ist auf dem Server nicht konfiguriert.');
  const reg = await hintergrunddienst();
  if (!reg) throw new Error('Der Hintergrunddienst der App läuft in diesem Browser nicht — Benachrichtigungen sind hier nicht möglich (z. B. in einem privaten Fenster).');
  let sub;
  try {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyResp.key),
    });
  } catch (e) {
    const text = pushFehlerText(e);
    if (text) { console.error('Push-Abo:', e); throw new Error(text); }
    throw e;
  }
  await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
  // Geraeteweites „Opt-out" aufheben (s. PUSH_OPTOUT_KEY): bewusstes Aktivieren erlaubt wieder
  // das automatische Mitziehen beim Login.
  try { localStorage.removeItem(PUSH_OPTOUT_KEY); } catch (_) {}
}

// Geraeteweite Markierung „auf diesem Geraet bewusst per Knopf ausgeschaltet". Verhindert, dass
// syncPushSubscription() beim naechsten Login/App-Start wieder abonniert. Wird NICHT vom Logout
// gesetzt (dort soll das Abo dem naechsten Login wieder folgen), nur vom „Ausschalten"-Knopf.
const PUSH_OPTOUT_KEY = 'pushOptOut';

// Raw-Abmeldung des Geraete-Abos (Browser + Server). Aendert das Opt-out NICHT — wird auch vom
// manuellen Logout genutzt.
async function disablePush() {
  const sub = await getPushSubscription();
  if (sub) {
    const endpoint = sub.endpoint;
    try { await sub.unsubscribe(); } catch (_) {}
    await api('POST', '/api/push/unsubscribe', { endpoint });
  }
}


// Beim Login/App-Start: wenn die Browser-Erlaubnis bereits erteilt ist, das Geraete-Abo
// (ein Endpoint pro Browser) auf den AKTUELL eingeloggten Nutzer umziehen/auffrischen.
// So „folgt" das Abo dem angemeldeten User (wichtig bei geteilten Geraeten + beim Testen).
// Fragt NIE nach Erlaubnis — bei 'default'/'denied' passiert nichts.
async function syncPushSubscription() {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  // Auf diesem Geraet bewusst ausgeschaltet → nicht heimlich wieder abonnieren.
  try { if (localStorage.getItem(PUSH_OPTOUT_KEY) === '1') return; } catch (_) {}
  try {
    const reg = await hintergrunddienst();
    if (!reg) return;   // kein Dienst: dann gibt es auch nichts nachzuziehen (R7)
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const keyResp = await api('GET', '/api/push/key');
      if (!keyResp || !keyResp.key) return;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyResp.key),
      });
    }
    await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
  } catch (_) { /* still: Push bleibt einfach beim alten Stand */ }
}

// Eigene Seite „Benachrichtigungen" (Seitenleisten-Punkt, alle Rollen).
// Die eigene Seite „Benachrichtigungen" gibt es nicht mehr — die Karte steht seit dem 22.08.2026
// auf „Mein Konto" (public/js/app-1-core.js lenkt die alte Adresse dorthin um). An den
// Einstellungen selbst hat sich dabei NICHTS geaendert: Es sind dieselben Schalter, dieselbe
// Tabelle, dieselben Werte je Nutzer.

// Baut die Benachrichtigungs-Karte (jetzt auf „Mein Konto").
async function initPushCard() {
  const card = document.getElementById('push-card');
  if (!card) return;
  if (!pushSupported()) {
    card.innerHTML = `<h3>&#128276; Benachrichtigungen</h3>
      <p class="push-hint">Dieses Gerät bzw. dieser Browser unterstützt keine Push-Benachrichtigungen.</p>`;
    return;
  }

  // Hat der Server Push überhaupt eingerichtet (VAPID-Schlüssel)? /key liefert sonst 503.
  // Dann gar nicht erst „Aktivieren" anbieten (sonst Browser-Abfrage → Fehlermeldung).
  let pushConfigured = true;
  try {
    const r = await fetch('/api/push/key', { headers: S.token ? { Authorization: 'Bearer ' + S.token } : {} });
    if (r.status === 503) pushConfigured = false; // 200 = eingerichtet; Netzfehler → nicht hart sperren
  } catch (_) { /* Netzproblem: Karte normal anzeigen, nicht faelschlich „nicht eingerichtet" */ }
  if (!pushConfigured) {
    const adminHint = (S.user && S.user.role === 'admin')
      ? ' Zum Aktivieren VAPID-Schlüssel in der <code>.env</code> setzen (siehe README/Konfiguration).'
      : '';
    card.innerHTML = `<h3>&#128276; Benachrichtigungen</h3>
      <p class="push-hint">Push-Benachrichtigungen sind auf diesem Server nicht eingerichtet.${adminHint}</p>`;
    return;
  }

  const denied = Notification.permission === 'denied';
  let active = false;
  try { active = !!(await getPushSubscription()); } catch (_) {}

  // Welche Schalter es für dieses Konto gibt und wie sie heißen, sagt der Server (push.js, KATEGORIEN) —
  // Eltern bekommen keine Schalter für Dinge angeboten, die sie nie erreichen.
  let prefs = { kategorien: [] };
  if (active) {
    try { const p = await api('GET', '/api/push/prefs'); if (p) prefs = p; } catch (_) {}
  }

  const iosHint = isIOS() && !isStandalone()
    ? `<p class="push-hint">📱 Auf dem iPhone/iPad: App über „Teilen → Zum Home-Bildschirm" installieren, damit Benachrichtigungen ankommen.</p>`
    : '';

  let statusHtml, controlsHtml = '';
  if (denied) {
    statusHtml = `<span class="push-status push-off">Im Browser blockiert</span>`;
    controlsHtml = `<p class="push-hint">Benachrichtigungen sind für diese Seite im Browser blockiert. Bitte in den Browser-/Seiteneinstellungen erlauben.</p>`;
  } else if (active) {
    statusHtml = `<span class="push-status push-on">Aktiv</span>`;
    const toggles = (prefs.kategorien || []).map(c => `
      <label class="push-cat">
        <input type="checkbox" data-cat="${esc(c.id)}" ${prefs[c.id] ? 'checked' : ''}>
        <span>${esc(c.name)}</span>
      </label>`).join('');
    controlsHtml = `
      <div class="push-cats">${toggles}</div>
      <p class="push-hint">Dass die Betreuung ausfällt oder geschlossen hat, wird immer gemeldet — unabhängig von diesen Schaltern.</p>
      <div class="push-actions">
        <button class="btn btn-sm" id="push-test">Test-Benachrichtigung</button>
        <button class="btn btn-sm btn-outline" id="push-disable">Ausschalten</button>
      </div>`;
  } else {
    statusHtml = `<span class="push-status push-off">Aus</span>`;
    controlsHtml = `
      <p class="push-hint">Erhalte eine Benachrichtigung auf dieses Gerät, auch wenn die App geschlossen ist – z. B. bei einer neuen Nachricht, einem Aushang oder wenn die Betreuung ausfällt.</p>
      <div class="push-actions"><button class="btn btn-sm btn-primary" id="push-enable">Benachrichtigungen aktivieren</button></div>`;
  }

  card.style.display = '';
  card.innerHTML = `<h3>&#128276; Benachrichtigungen ${statusHtml}</h3>${controlsHtml}${iosHint}`;

  const enableBtn = document.getElementById('push-enable');
  if (enableBtn) enableBtn.addEventListener('click', async () => {
    enableBtn.disabled = true;
    try { await enablePush(); toast('Benachrichtigungen aktiviert'); initPushCard(); }
    catch (e) { toast(e.message || 'Aktivierung fehlgeschlagen', 'error'); enableBtn.disabled = false; }
  });

  const disableBtn = document.getElementById('push-disable');
  if (disableBtn) disableBtn.addEventListener('click', async () => {
    disableBtn.disabled = true;
    try {
      await disablePush();
      // Bewusstes Ausschalten merken → bleibt aus, bis wieder „Aktivieren" gedrückt wird.
      try { localStorage.setItem(PUSH_OPTOUT_KEY, '1'); } catch (_) {}
      toast('Benachrichtigungen ausgeschaltet'); initPushCard();
    }
    catch (e) { toast(e.message || 'Fehler', 'error'); disableBtn.disabled = false; }
  });

  const testBtn = document.getElementById('push-test');
  if (testBtn) testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    try { await api('POST', '/api/push/test'); toast('Test-Benachrichtigung gesendet'); }
    catch (e) { toast(e.message || 'Senden fehlgeschlagen', 'error'); }
    testBtn.disabled = false;
  });

  card.querySelectorAll('input[data-cat]').forEach(cb => {
    cb.addEventListener('change', async () => {
      const body = {}; body[cb.dataset.cat] = cb.checked;
      try {
        await api('PUT', '/api/push/prefs', body); toast('Gespeichert', 'success');
      }
      catch (e) { toast('Konnte Einstellung nicht speichern', 'error'); cb.checked = !cb.checked; }
    });
  });
}

