// ================================================================
// Betreuung — Oberfläche, Kern: Zustand, Server-Aufrufe, Hilfen, Dialoge, Seitenwahl
// ================================================================
// Klassische Skripte (keine Module): Alles hier ist global und wird von den Seiten-Dateien benutzt.
// Reihenfolge in index.html: diese Datei zuerst, app-9-start.js zuletzt.

// Der Name der App, wie ihn die Einstellungen vorgeben (Branding): Der Server setzt ihn in den Seitentitel,
// von dort übernehmen ihn Anmeldeseite und Kopfzeile.
const APP_NAME = document.title || 'Betreuung';

// --- State ---
// Beschädigter localStorage (abgestürzter Tab, voller Speicher) darf die App NICHT komplett lahmlegen:
// Ohne Absicherung wirft JSON.parse hier auf Modulebene → kein Skript läuft mehr → weiße Seite, man kann
// sich nicht einmal abmelden. Im Zweifel lieber ausloggen als abstürzen.
function _readStoredUser() {
  try { return JSON.parse(localStorage.getItem('user') || 'null'); }
  catch (_) {
    try { localStorage.removeItem('user'); localStorage.removeItem('token'); } catch (__) {}
    return null;
  }
}

function _readStoredZweiFaktor() {
  try { return JSON.parse(localStorage.getItem('zwei_faktor') || 'null'); } catch (_) { return null; }
}

const S = {
  token: localStorage.getItem('token'),
  user: _readStoredUser(),
  // Zwei-Faktor-Zustand: absichtlich NEBEN dem Nutzer, nicht darin — `user` wird eins zu eins
  // weitergereicht und im Speicher abgelegt. Aus dem Speicher gelesen, damit nach F5 nicht kurz
  // die normale App aufblitzt, bevor refreshUser() antwortet.
  zweiFaktor: _readStoredZweiFaktor(),
  avatarStand: {},          // { userId: Zeitstempel } — Frischemarke je Profilbild
  tabId: Math.random().toString(36).slice(2),
  sse: null,
  users: [],                // das Team (für „Notiz teilen")
  settings: {},
  // Zähler am Menü — siehe routes/badges.js
  badges: { heute: 0, abholen: 0, bulletin: 0, nachrichten: 0, abwesenheit: 0, vorrat: 0, tagesnotiz: 0, notes: 0 },
  hasLegal: { impressum: false, datenschutz: false }, // ob Impressum/Datenschutz hinterlegt sind (für Links)
  _lastRoute: '/start', // letzte Seite vor Impressum/Datenschutz (für den „Zurück"-Link)
  // Werte des Betriebs (übliche Betreuungszeit, Auswahllisten). Einmal je Sitzung geladen und hier
  // gemerkt — sie ändern sich selten und werden an mehreren Stellen zur Vorbelegung gebraucht.
  betrieb: null,
};

// Ein zweiter Tab desselben Geraets haelt sein Anmelde-Token im Speicher DIESER Seite. Wird es
// woanders erneuert — „Auf allen Geraeten abmelden" gibt sofort ein frisches aus, weil der Server
// alle aelteren entwertet —, wuesste er nichts davon und flaege beim naechsten Klick heraus,
// obwohl es dasselbe Geraet ist. Das `storage`-Ereignis feuert genau in den ANDEREN Tabs.
//
// Nur ein NEUES Token wird uebernommen. Verschwindet das Token (Abmelden in einem anderen Tab),
// passiert hier bewusst nichts: Bei einem JWT ist das reine Aufraeumen im Browser, das hiesige
// Token bleibt gueltig — und ungefragt aus einer laufenden Eingabe geworfen zu werden waere
// schlimmer als ein Tab, der noch offen ist.
window.addEventListener('storage', (e) => {
  if (e.key !== 'token' || !e.newValue || e.newValue === S.token) return;
  if (S.token && !istNeueresToken(e.newValue, S.token)) return;   // ein älteres nie (siehe unten)
  S.token = e.newValue;
});

// Inhalt eines Tokens lesen (ohne Prüfung — die macht der Server). null, wenn es keins ist.
function tokenInhalt(t) {
  try {
    let teil = String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    teil += '==='.slice((teil.length + 3) % 4);
    return JSON.parse(atob(teil));
  } catch (_) { return null; }
}

// Nur ein NEUERES, noch gültiges Token ersetzt das aktuelle (01.10.2026). Chrome lieferte bei „304 —
// unverändert" die gespeicherte Antwort samt altem `X-Neues-Token` aus; die App übernahm es, und weil dessen
// Anmeldung schon über der Höchstdauer lag, flog man direkt nach jeder Anmeldung wieder heraus (server.js
// speichert API-Antworten seitdem gar nicht mehr — das hier ist die zweite Sicherung).
function istNeueresToken(neu, aktuell) {
  const n = tokenInhalt(neu);
  if (!n || !(Number(n.exp) * 1000 > Date.now())) return false;
  const a = tokenInhalt(aktuell);
  return !a || Number(n.iat) > Number(a.iat);
}

// Frisches Token vom Server uebernehmen (gleitende Sitzung, R1). Zwei Riegel:
//  * Nur, solange hier noch jemand angemeldet ist. Eine Antwort, die erst NACH dem Abmelden
//    eintrifft, darf die Sitzung nicht wiederbeleben.
//  * Nur fuer DENSELBEN Nutzer — sonst koennte eine verspaetete Antwort nach einem
//    Nutzerwechsel auf einem geteilten Geraet das Token des Vorgaengers einsetzen.
// Das storage-Ereignis oben reicht das neue Token an die anderen Tabs weiter.
function tokenUebernehmen(neu) {
  if (!S.token || !S.user || !neu || neu === S.token) return;
  const inhalt = tokenInhalt(neu);
  if (!inhalt || Number(inhalt.userId) !== Number(S.user.id)) return;
  if (!istNeueresToken(neu, S.token)) return;
  S.token = neu;
  try { localStorage.setItem('token', neu); } catch (_) {}
}

// --- API Helper ---
// Doppel-Submit-Schutz (app-weit): identische, GLEICHZEITIG laufende Schreib-Anfragen werden zu EINER
// zusammengefasst. Klickt jemand bei wackeligem Netz 5× auf „Speichern", startet nur der erste Klick einen
// echten fetch; die weiteren erhalten dasselbe Promise → real geht nur EIN Request/Insert raus. Nach dem
// Abschluss wird der Schlüssel wieder freigegeben, sodass ein bewusster erneuter Versuch normal funktioniert.
const _inflightApi = new Map();
async function api(method, url, body, isFormData) {
  const mutating = /^(POST|PUT|PATCH|DELETE)$/i.test(method);
  // Nur JSON-Schreibanfragen deduplizieren; GETs (idempotent) und FormData-Uploads bleiben unberührt.
  const dedupKey = (mutating && !isFormData) ? `${method} ${url} ${body ? JSON.stringify(body) : ''}` : null;
  if (dedupKey && _inflightApi.has(dedupKey)) return _inflightApi.get(dedupKey);

  const run = (async () => {
    const opts = { method, headers: {} };
    if (S.token) opts.headers['Authorization'] = 'Bearer ' + S.token;
    opts.headers['X-Tab-Id'] = S.tabId;
    if (body && !isFormData) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    } else if (body && isFormData) {
      opts.body = body;
    }
    // `fetch` wirft ohne Verbindung einen TypeError mit „Failed to fetch" — englisch, technisch,
    // und JEDE Stelle, die api() benutzt, zeigt diesen Text ungefiltert an (gemessen am
    // 09.09.2026 beim Anlegen eines Produkts und beim Bestellen). Deshalb hier EINMAL zentral
    // uebersetzen, statt an dreissig Fangstellen einzeln.
    //
    // `verbindung: true` bleibt als Merkmal dran: Der Katalog-Spiegel unterscheidet danach, ob
    // er auf die Geraetekopie ausweichen darf — eine fachliche Absage des Servers darf er NICHT
    // ueberschreiben.
    let res;
    try {
      res = await fetch(url, opts);
    } catch (netzFehler) {
      // Beim LESEN wurde nichts gespeichert, weil nichts gespeichert werden sollte — dort
      // verwirrte der Satz nur (R4: „es wurde nichts gespeichert" auf einer Seite, die nur laden wollte).
      const e = new Error(mutating
        ? 'Keine Verbindung zum Server — es wurde nichts gespeichert. '
          + 'Sobald wieder Empfang da ist, noch einmal versuchen.'
        : 'Keine Verbindung zum Server. Sobald wieder Empfang da ist, noch einmal versuchen.');
      e.verbindung = true;
      e.ursprung = netzFehler && netzFehler.message;
      throw e;
    }
    // Gleitende Sitzung (R1): Der Server legt unterwegs ein frisches Token bei.
    const neuesToken = res.headers.get('X-Neues-Token');
    if (neuesToken) tokenUebernehmen(neuesToken);
    if (res.status === 401 && !url.includes('/auth/login')) {
      // Der GRUND entscheidet, ob ungespeicherte Eingaben bleiben duerfen (nur bei „abgelaufen").
      let grund = null;
      try { const d = await res.clone().json(); grund = d && d.code; } catch (_) {}
      logout(false, grund);
      // Ein SCHREIBENDER Aufruf darf nach dem Abmelden nie wie ein Erfolg aussehen. Frueher kam hier
      // `null` zurueck, und die Formulare hielten das fuer gelungen: Das Eintragsformular zeigte
      // „Eintrag erstellt", loeschte den Entwurf und sprang weiter — gespeichert war nichts
      // (R1, 24.09.2026; 136 Aufrufer pruefen das Ergebnis nicht). Mit dem Fehler landen sie alle
      // in ihrem ohnehin vorhandenen catch-Zweig. Lesende Aufrufe bleiben bei `null` — dort
      // pruefen die Aufrufer darauf, und ein Fehler wuerde nur zusaetzliche Meldungen erzeugen.
      if (mutating) {
        const e = new Error(grund === 'SITZUNG_ABGELAUFEN'
          ? 'Deine Sitzung war abgelaufen — das wurde NICHT gespeichert. Bitte melde dich neu an.'
          : 'Du bist nicht mehr angemeldet — das wurde NICHT gespeichert.');
        e.sitzung = true;
        throw e;
      }
      return null;
    }
    // Der Einrichtungs-Zwang meldet sich mit 403 und einer eigenen Kennung. Kein Abmelden — der
    // Nutzer soll ja gerade zur Einrichtung. Netz gegen einen veralteten Oberflaechen-Zustand.
    if (res.status === 403) {
      try {
        const d = await res.clone().json();
        if (d && d.code === 'ZWEI_FAKTOR_EINRICHTUNG') {
          S.zweiFaktor = { ...(S.zweiFaktor || {}), einrichtung_noetig: true, eingerichtet: false };
          try { localStorage.setItem('zwei_faktor', JSON.stringify(S.zweiFaktor)); } catch (_) {}
          if (getRoute() !== '/konto') navigate('/konto');
          throw new Error(d.error || 'Zwei-Faktor-Anmeldung einrichten');
        }
      } catch (e) { if (e && /Zwei-Faktor/.test(e.message || '')) throw e; }
    }
    if (res.headers.get('content-type')?.includes('json')) {
      const data = await res.json();
      if (!res.ok) {
        const e = new Error(data.error || 'Fehler');
        if (data.code) e.code = data.code;   // Kennung des Servers mitgeben — der Aufrufer kann danach unterscheiden
        throw e;
      }
      return data;
    }
    // Ohne JSON-Antwort kommt der Fehler meist nicht von der App, sondern vom Vorschalt-Server:
    // Waehrend eines Neustarts (Deploy) antwortet Caddy mit 502. Frueher stand dann nur „Fehler" da.
    if (!res.ok) {
      throw new Error([502, 503, 504].includes(res.status)
        ? 'Der Server ist gerade nicht erreichbar, vermutlich startet er neu. Bitte gleich noch einmal versuchen.'
        : 'Unerwarteter Fehler vom Server (' + res.status + ').');
    }
    return res;
  })();

  if (dedupKey) {
    _inflightApi.set(dedupKey, run);
    // .finally() erzeugt eine EIGENE Zusage. Schlaegt `run` fehl, lehnt auch diese ab — und um die
    // kuemmert sich niemand, weil der Aufrufer nur `run` bekommt. Ergebnis war bei jedem
    // fehlgeschlagenen POST/PUT/DELETE eine unbehandelte Ablehnung in der Konsole (gefunden am
    // 25.08.2026 ueber einen Test, der Konsolenfehler wirklich mitliest). Der Aufrufer sieht den
    // Fehler weiterhin — hier wird nur die Nebenkette stillgelegt.
    run.finally(() => _inflightApi.delete(dedupKey)).catch(() => {});
  }
  return run;
}

// --- Utilities ---
// HTML-escapen für Text UND Attribute. Wichtig: textContent→innerHTML escapt " und ' NICHT — in
// `value="${esc(x)}"`/`data-x="${esc(x)}"` könnte ein Anführungszeichen sonst aus dem Attribut ausbrechen.
// Deshalb werden Quotes zusätzlich ersetzt (im Textkontext unschädlich, der Browser zeigt sie normal an).
function esc(str) {
  if (!str) return '';
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Zahl aus einem Eingabefeld lesen. Leer → Default; Komma erlaubt; UNGÜLTIG → null, damit der Aufrufer eine
// Meldung zeigen kann statt still 0 zu speichern. Wichtig: Ein <input type="number"> mit unlesbarem Inhalt
// liefert value==="" — das erkennt man nur an validity.badInput, sonst sähe es wie „leer gelassen" aus.
function numFromField(idOrEl, def, min, max) {
  const el = typeof idOrEl === 'string' ? document.getElementById(idOrEl) : idOrEl;
  if (!el) return def;
  if (el.validity && el.validity.badInput) return null;
  const raw = String(el.value).trim().replace(',', '.');
  if (raw === '') return def;
  const n = parseFloat(raw);
  if (!isFinite(n)) return null;
  // Bereichsgrenzen (ersetzen die frühere min/max-Prüfung der type=number-Felder)
  if (min !== undefined && n < min) return null;
  if (max !== undefined && n > max) return null;
  return n;
}

// Zahl für die Anzeige in einem Eingabefeld: deutsches Dezimalkomma (7.5 → „7,5").
function numDe(v) { return String(v ?? 0).replace('.', ','); }

// --- Ansicht über Neuaufbauten hinweg erhalten (Scrollposition + aufgeklappte Bereiche) --------
// Jede Aktion (Speichern, Live-Update eines Kollegen, Filter) baut die Seite komplett neu auf. Ohne Hilfe
// springt man dabei nach ganz oben, aufgeklappte Verläufe schließen sich und seitlich gescrollte Bereiche
// stehen wieder links. Wir merken den Zustand fortlaufend PRO SEITE und stellen ihn nach dem Neuaufbau
// wieder her — bei einem echten Seitenwechsel wird bewusst oben gestartet.
const _viewState = { route: null, scroll: 0, open: new Set(), boxes: {}, frisch: false };
// Waehrend die Seite neu aufgebaut wird, springt der Browser von selbst (der Inhalt ist kurz weg,
// die Seite schrumpft, die Position wird auf 0 geklemmt). Dieses Springen darf NICHT als
// „der Nutzer hat gescrollt" verbucht werden — sonst merkt sich die App 0 und die muehsam
// gescrollte Position ist verloren.
let _imNeuaufbau = false;
const _SCROLLBOX_SEL = '.board-scroll, .timeline-scroll, .grid-scroll, .wh-scroll, .vac-ov-scroll, .table-scroll';

// Stabile Kennung eines aufklappbaren Bereichs (ohne die kann er nicht wiedererkannt werden).
function _viewKey(el, i) {
  return el.id || el.dataset.id || el.dataset.absKey || el.dataset.uiKey || (el.className ? el.className + '#' + i : null);
}

function viewStateSave() {
  _viewState.route = getRoute();
  _viewState.scroll = window.scrollY || document.documentElement.scrollTop || 0;
  const open = new Set();
  document.querySelectorAll('details[open]').forEach((d, i) => { const k = _viewKey(d, i); if (k) open.add(k); });
  _viewState.open = open;
  const boxes = {};
  document.querySelectorAll(_SCROLLBOX_SEL).forEach((b, i) => {
    if (b.scrollLeft || b.scrollTop) boxes[(b.className || 'box') + '#' + i] = { l: b.scrollLeft, t: b.scrollTop };
  });
  _viewState.boxes = boxes;
}

function viewStateRestore() {
  if (_viewState.route !== getRoute()) {
    // Neue Seite → EINMAL nach oben. Das „einmal" ist entscheidend: ohne es riss jede spätere
    // DOM-Änderung die Seite erneut hoch — auf der Willkommensseite tickt die Uhr im Sekundentakt,
    // man scrollte also nach unten und wurde jede Sekunde wieder nach oben geworfen.
    if (_viewState.frisch) { _viewState.frisch = false; window.scrollTo(0, 0); }
    return;
  }
  document.querySelectorAll('details').forEach((d, i) => {
    const k = _viewKey(d, i);
    if (k && _viewState.open.has(k)) d.open = true;
  });
  document.querySelectorAll(_SCROLLBOX_SEL).forEach((b, i) => {
    const s = _viewState.boxes[(b.className || 'box') + '#' + i];
    if (s) { b.scrollLeft = s.l; b.scrollTop = s.t; }
  });
  // Die senkrechte Position nur anfassen, wenn sie wirklich abweicht. Da beim Scrollen sofort
  // mitgeschrieben wird, stimmen Merker und Wirklichkeit im Normalfall ueberein — es passiert also
  // gar nichts und die Wiederherstellung kann nicht gegen den Finger kaempfen.
  const jetzt = window.scrollY || document.documentElement.scrollTop || 0;
  if (_viewState.scroll > 0 && Math.abs(jetzt - _viewState.scroll) > 4) window.scrollTo(0, _viewState.scroll);
}

// Beim echten Seitenwechsel verwerfen, damit die neue Seite oben startet (und nicht die Position der alten erbt).
function viewStateReset() {
  _viewState.route = null; _viewState.scroll = 0; _viewState.open = new Set(); _viewState.boxes = {};
  _viewState.frisch = true;   // der EINE Sprung nach oben steht noch aus
}

// Zustand fortlaufend mitschreiben …
let _saveTimer = null;
const _scheduleSave = () => { clearTimeout(_saveTimer); _saveTimer = setTimeout(viewStateSave, 120); };
// Beim Scrollen NUR die Position merken — sofort und ohne die Seite zu durchsuchen.
// Vorher lief hier alle 120 ms ein querySelectorAll über sämtliche <details> und Scrollboxen; das
// kostete waehrend des Scrollens spuerbar Zeit. Und weil der Wert dadurch bis zu 120 ms alt war,
// stellte ein zwischenzeitlicher Neuaufbau eine veraltete Position wieder her → Rueckwaerts-Sprung.
window.addEventListener('scroll', () => {
  if (_imNeuaufbau) return;   // vom Neuaufbau verursacht, nicht vom Nutzer
  _viewState.route = getRoute();
  _viewState.scroll = window.scrollY || document.documentElement.scrollTop || 0;
  _viewState.frisch = false;   // der Nutzer hat die Seite selbst positioniert
}, { passive: true });
document.addEventListener('toggle', (e) => { if (e.target && e.target.tagName === 'DETAILS') viewStateSave(); }, true);
document.addEventListener('scroll', (e) => {
  if (_imNeuaufbau) return;
  if (e.target && e.target.matches && e.target.matches(_SCROLLBOX_SEL)) _scheduleSave();
}, true);

// --- Scrollflächen so hoch machen, wie wirklich Platz ist -------------------------------------
// Im CSS standen feste Schätzungen: Zeitleiste `100vh - 260px`, Auftrags-Board `100vh - 160px`.
// Wie hoch das ist, was ÜBER der Fläche steht, ist aber je Seite verschieden. In der Planung waren
// es nur 166 px — auf jedem Handy blieben deshalb 94 px ungenutzt (gemessen von 360x640 bis
// 430x932, immer exakt 94). Auf dem Zeitnachweis steht dagegen viel darüber, dort wurde die Seite
// unnötig lang. Also wird gemessen statt geschätzt.
//
// Gerechnet wird in DOKUMENT-Koordinaten, damit das Ergebnis nicht davon abhängt, wie weit gerade
// gescrollt ist. Was UNTER der Karte noch kommt, wird abgezogen — sonst schöbe die Fläche eine
// Legende oder eine weitere Karte aus dem Bild.
const _FLAECHE_SEL = '.timeline-scroll, .board-scroll';
const _FLAECHE_LUFT = 10;    // schmaler Rand, damit die Karte nicht am Bildschirmrand klebt
// Unterhalb dieser Höhe lohnt sich eine eigene Scrollfläche nicht mehr: Man wischt in einem Kasten,
// der kaum mehr zeigt als drei Stunden, während die Seite darüber starr stehenbleibt — und wer auf
// den Kennzahlen wischt, bewegt gar nichts. Dann lieber die ganze Seite scrollen lassen, wie es
// Wochen- und Monatsansicht ohnehin tun (Alex, 26.08.2026: „so hätte ich es auch gern").
// 260 war zu niedrig: Auf einem 830-px-Handy blieben 317 px übrig — knapp darüber, also blieb es
// beim Kasten.
const _FLAECHE_MIN = 440;

function passeScrollflaechenAn() {
  const main = document.querySelector('.main');
  if (!main) return;
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  document.querySelectorAll(_FLAECHE_SEL).forEach(box => {
    // NICHT erst `maxHeight = ''` setzen und dann messen. Beide Messwerte hängen gar nicht von der
    // eigenen Höhe ab: Die Oberkante bestimmt, was DARÜBER steht, und `darunter` ist die Höhe der
    // Geschwister unter der Karte — die verschiebt sich mit, bleibt als Differenz also gleich.
    // Das Zurücksetzen legte die Seite nur unnötig ein zweites Mal aus, bei jedem Neuaufbau.
    // (Es war NICHT die Ursache der verschwundenen Sprechblase — das war ein ungeschütztes
    // mouseleave, siehe app-3-dashboard.js. Nachgemessen: ohne Wächter fällt der Test auch ohne
    // dieses Zurücksetzen um.)
    const karte = box.closest('.timeline-wrapper, .board-wrapper') || box;
    const obenImDokument = box.getBoundingClientRect().top + scrollY;
    const darunter = Math.max(0, main.getBoundingClientRect().bottom - karte.getBoundingClientRect().bottom);
    const platz = window.innerHeight - obenImDokument - darunter - _FLAECHE_LUFT;
    // Zu wenig Platz? Dann gar keine Begrenzung — die Karte nimmt ihre volle Höhe und die SEITE
    // scrollt, wie im Wochen- und Monatsraster.
    //
    // NUR wo die Fläche das ausdrücklich erlaubt (`data-frei`). Der Tagesverlauf im Zeitnachweis
    // zeichnet seit dem 26.08.2026 nur noch die Stunden des Tages und ist dadurch kurz genug
    // dafür. Die Zeitleiste der PLANUNG zeigt weiterhin 00:00–24:00 und springt danach auf 6:00 —
    // ohne Begrenzung liefe dieser Sprung ins Leere und man landete morgens um Mitternacht.
    const darfWachsen = box.hasAttribute('data-frei');
    const neu = (darfWachsen && platz < _FLAECHE_MIN) ? 'none' : Math.max(260, Math.round(platz)) + 'px';
    if (box.style.maxHeight !== neu) box.style.maxHeight = neu;   // unnötige Neuberechnung vermeiden
  });
}

let _flaechenTimer = null;
function _flaechenNachziehen() { clearTimeout(_flaechenTimer); _flaechenTimer = setTimeout(passeScrollflaechenAn, 120); }
window.addEventListener('resize', _flaechenNachziehen, { passive: true });
window.addEventListener('orientationchange', _flaechenNachziehen, { passive: true });

// … und nach jedem Neuaufbau der Hauptfläche automatisch wiederherstellen. Zentral per Beobachter, damit es
// für JEDE Seite gilt und nicht an ~19 Render-Stellen einzeln gepflegt werden muss.
let _restorePending = false;
function initViewStateKeeper() {
  const app = document.getElementById('app');
  if (!app || app._viewKeeper) return;
  app._viewKeeper = true;
  new MutationObserver((eintraege) => {
    // Reine Text-Änderungen sind KEIN Neuaufbau und dürfen nichts auslösen. Wichtigstes Beispiel:
    // die Uhr auf der Willkommensseite schreibt jede Sekunde ihren Text neu — dabei wird nur ein
    // Textknoten getauscht. Das löste bisher jede Sekunde eine Wiederherstellung aus.
    const strukturell = eintraege.some(m =>
      [...m.addedNodes, ...m.removedNodes].some(n => n.nodeType === 1));
    if (!strukturell) return;
    if (_restorePending) return;
    _restorePending = true;
    _imNeuaufbau = true;
    requestAnimationFrame(() => {
      _restorePending = false;
      // Erst die Höhe setzen, dann die Scroll-Position wiederherstellen: andersherum würde die
      // frisch gesetzte Höhe die eben zurückgestellte Position wieder abschneiden.
      try { passeScrollflaechenAn(); } catch (_) {}
      // Profilbilder nachladen. Hier und nicht nur in bindLayout(): Zeitleisten, Board und Listen
      // bauen ihren Inhalt NACH dem Rahmen auf — deren Platzhalter gaebe es zum Zeitpunkt von
      // bindLayout noch gar nicht.
      try { avatareLaden(document); } catch (_) {}
      try { viewStateRestore(); } catch (_) {}
      // Kurzer Nachlauf: das vom Umbau ausgeloeste Scroll-Ereignis trifft teils erst danach ein.
      setTimeout(() => { _imNeuaufbau = false; }, 80);
    });
  }).observe(app, { childList: true, subtree: true });
}

// --- Render-Wettlauf verhindern ---------------------------------------------------------------
// Render-Funktionen laden erst Daten (await) und schreiben danach in .main. Kommt eine langsame Antwort
// verspätet an, würde sie den Inhalt der inzwischen geöffneten Seite überschreiben. Jede Render-Funktion
// zieht darum zu Beginn eine Marke; vor dem Schreiben wird geprüft, ob sie noch die aktuelle ist.
// Zusätzlich zieht render() bei JEDEM Seitenwechsel eine Marke, und logout() ebenso: Dann ist ein
// Ladevorgang auch dann veraltet, wenn die NEUE Seite selbst gar nichts lädt (R5).
let _renderSeq = 0;
function renderToken() { return ++_renderSeq; }
function renderStale(tok) { return tok !== _renderSeq; }

// Ladefehler sichtbar machen statt den Spinner ewig drehen zu lassen (Baustelle ohne Empfang!).
// Zeigt Meldung + „Erneut versuchen"; der Knopf ruft die übergebene Funktion erneut auf.
function renderLoadError(target, msg, retryFn) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) return;
  const id = 'retry-' + Math.random().toString(36).slice(2);
  el.innerHTML = `<div class="load-error">
      <p><strong>&#9888; Konnte nicht geladen werden</strong></p>
      <p class="load-error-msg">${esc(msg || 'Keine Verbindung zum Server.')}</p>
      <button class="btn btn-outline" id="${id}">Erneut versuchen</button>
    </div>`;
  const btn = document.getElementById(id);
  if (btn && typeof retryFn === 'function') btn.addEventListener('click', () => retryFn());
}

// --- Seiten laden (R4 + R5) -------------------------------------------------------------------
// Jede Seite holt erst Daten und schreibt dann in .main. Dabei muss sie an ZWEI Dinge denken, und
// bis zum 25.09.2026 taten das nur vier von über zwanzig Seiten:
//  * Das Laden scheitert (Baustelle ohne Empfang). Die Meldung verschwand nach 3 s, der Kreisel
//    drehte weiter, und kein Knopf führte zurück — nur das Neuladen der ganzen App (R4). Manche
//    Seiten zeigten statt des Kreisels eine LEERE Liste, was noch schlimmer ist: „Keine Einträge
//    am Schwarzen Brett" stimmte nicht, es war nur kein Netz da.
//  * Man ist inzwischen woanders. Die verspätete Antwort überschrieb die neue Seite — Adresse und
//    Menü sagten „Mein Konto", zu sehen war das Auftrags-Board (R5, gemessen am 25.09.2026).
// seiteLaden() erledigt beides. `laden` holt ALLES, was die Seite zum Zeichnen braucht; danach
// zeichnet sie ohne weiteres Warten. Kommt `null` zurück, ist schon alles erledigt (Fehler steht
// da, abgemeldet, oder die Seite ist nicht mehr dran) — der Aufrufer hört einfach auf.
// `laden` muss darum ein Objekt liefern; `null` von dort bedeutet „abbrechen" (z. B. nach 401).
// Zwei Regeln für den Aufrufer:
//  * seiteLaden() ist das ERSTE Warten der Seite. Die Marke wird hier gezogen — wartet die Seite
//    vorher schon auf etwas anderes, hält sie sich hinterher für aktuell, obwohl längst eine
//    andere Seite offen ist. Was vorher geladen werden muss, gehört mit in `laden`.
//  * Nur auf SEITEN-Ebene: Ein Aufruf mitten in einer Seite zöge eine neue Marke und erklärte
//    damit die eigene Seite für veraltet.
async function seiteLaden(laden, nochmal, ziel) {
  const tok = renderToken();
  let daten;
  try {
    daten = await laden();
  } catch (e) {
    if (renderStale(tok)) return null;
    // Programmfehler (nicht Netz, nicht Server) nicht wörtlich zeigen: „Cannot read properties
    // of undefined" hilft niemandem. Die echte Meldung steht in der Konsole.
    const programmfehler = e instanceof TypeError || e instanceof ReferenceError || e instanceof SyntaxError;
    if (programmfehler) console.error(e);
    renderLoadError(ziel || '.main', programmfehler
      ? 'Unerwarteter Fehler beim Laden. Bitte die Seite neu laden.'
      : (e && e.message), nochmal);
    return null;
  }
  return renderStale(tok) ? null : daten;
}

async function loadBadges() {
  if (!S.token) return;
  try {
    const data = await api('GET', '/api/badges');
    if (!data) return;
    Object.assign(S.badges, data);
    refreshBadges();
  } catch (_) {}
}

function markSeen(topic) {
  if (!S.token) return;
  api('POST', '/api/badges/' + topic).catch(() => {});
}

// Welche Zähler es gibt — je einer am gleichnamigen Menüpunkt (id="nav-badge-<name>").
const ZAEHLER = ['heute', 'abholen', 'bulletin', 'nachrichten', 'abwesenheit', 'vorrat', 'tagesnotiz', 'notes'];
function refreshBadges() {
  for (const key of ZAEHLER) {
    const el = document.getElementById('nav-badge-' + key);
    if (!el) continue;
    const n = S.badges[key] || 0;
    el.textContent = n > 99 ? '99+' : String(n);
    el.style.display = n ? '' : 'none';
  }
  const total = ZAEHLER.reduce((summe, key) => summe + (S.badges[key] || 0), 0);
  if ('setAppBadge' in navigator) {
    if (total > 0) navigator.setAppBadge(total).catch(() => {});
    else navigator.clearAppBadge().catch(() => {});
  }
}


// Globaler Tooltip
let tooltipEl = null;
let _tooltipSuppressed = false;
function initTooltip() {
  if (tooltipEl) return;
  tooltipEl = document.createElement('div');
  tooltipEl.className = 'entry-tooltip';
  tooltipEl.style.display = 'none';
  // Auf die Sprechblase hinübergeglitten: offen lassen; wieder herunter: schließen (R24).
  tooltipEl.addEventListener('mouseenter', () => clearTimeout(_tooltipSchliessTimer));
  tooltipEl.addEventListener('mouseleave', () => {
    if (tooltipEl.classList.contains('entry-tooltip--lesbar')) tooltipVerlassen();
  });
  document.body.appendChild(tooltipEl);
}
// Wie lange eine Sprechblase stehen bleibt (R24). Vorher blendete sie nach langem Druck fest nach
// 4 s aus — zu kurz, um die Erklärung am Warnzeichen („Pause zu kurz …") zu lesen; und der alte
// Zeitgeber schloss auch eine NEUERE Sprechblase, wenn man zweimal kurz hintereinander hielt.
// Jetzt: Nach langem Druck bleibt sie, bis man irgendwo hintippt oder scrollt. Am Rechner bleibt eine
// Erklärung zum Lesen (showTooltipZumLesen) offen, solange die Maus auf dem Zeichen ODER auf der
// Sprechblase ist — mit kurzer Kulanz beim Hinübergleiten.
const TOOLTIP_KULANZ_MS = 400;
let _tooltipSchliessTimer = null;
let _tooltipBisBeruehrung = false;
document.addEventListener('touchstart', () => { if (_tooltipBisBeruehrung) hideTooltip(); }, { passive: true, capture: true });
window.addEventListener('scroll', () => { if (_tooltipBisBeruehrung) hideTooltip(); }, { passive: true, capture: true });

function showTooltip(html, x, y) {
  if (_tooltipSuppressed) return;
  initTooltip();
  clearTimeout(_tooltipSchliessTimer);
  tooltipEl.classList.remove('entry-tooltip--lesbar');
  tooltipEl.innerHTML = html;
  tooltipEl.style.display = '';
  const rect = tooltipEl.getBoundingClientRect();
  const maxX = window.innerWidth - rect.width - 10;
  const maxY = window.innerHeight - rect.height - 10;
  tooltipEl.style.left = Math.max(5, Math.min(x + 12, maxX)) + 'px';
  tooltipEl.style.top = Math.max(5, Math.min(y + 12, maxY)) + 'px';
}
function hideTooltip() {
  clearTimeout(_tooltipSchliessTimer);
  _tooltipBisBeruehrung = false;
  if (tooltipEl) tooltipEl.style.display = 'none';
}
// Eine Erklärung, die man in Ruhe lesen will: Die Sprechblase nimmt die Maus an, damit man auf sie
// hinübergleiten kann. Nur hier — bei den großen Eintrags-Blöcken wandert die Sprechblase mit dem
// Zeiger und könnte am Rand unter ihn rutschen; dort bleibt sie für die Maus durchlässig.
function showTooltipZumLesen(html, x, y) {
  showTooltip(html, x, y);
  if (tooltipEl && tooltipEl.style.display !== 'none') tooltipEl.classList.add('entry-tooltip--lesbar');
}
// Die Maus verlässt den Auslöser: noch nicht schließen, vielleicht will sie auf die Sprechblase.
function tooltipVerlassen() {
  clearTimeout(_tooltipSchliessTimer);
  _tooltipSchliessTimer = setTimeout(hideTooltip, TOOLTIP_KULANZ_MS);
}
function suppressTooltip() {
  hideTooltip();
  _tooltipSuppressed = true;
  setTimeout(() => { _tooltipSuppressed = false; }, 500);
}

// Langer Druck zeigt die Details eines Eintrags (B7).
// Am Rechner erscheinen sie beim Drueberfahren mit der Maus — auf dem Handy gibt es kein
// „Drueberfahren", dort waere der einzige Weg, den Eintrag zum Bearbeiten zu oeffnen und wieder
// abzubrechen. Deshalb: gedrueckt halten = nachschauen, kurz tippen = wie bisher oeffnen.
// `htmlFor` wird erst beim Ausloesen aufgerufen, damit immer die aktuellen Daten gezeigt werden.
const LP_DAUER_MS = 500;      // ab hier gilt es als „gehalten"
const LP_WACKEL_PX = 8;       // Scrollen/Wischen bricht ab

// Nach dem Loslassen feuert der Browser noch einen Klick. Der darf nach einem langen Druck NICHT
// durchgehen, sonst zeigt die App die Details und oeffnet gleichzeitig das Bearbeiten-Formular.
// Der Riegel haengt am DOKUMENT: liegt der Finger auf dem Eintrag selbst (nicht auf einem
// Kind-Element), laufen Capture- und Bubble-Listener desselben Elements in REGISTRIERUNGS-
// reihenfolge — ein Riegel am Eintrag kaeme dann zu spaet, weil der vorhandene Klick-Handler
// frueher angemeldet wurde. Am Dokument greift Capture immer zuerst.
// Chrome schickt nach jeder Beruehrung zusaetzlich Maus-Ersatzereignisse (mouseover/mousemove),
// damit alte Seiten ohne Touch-Unterstuetzung funktionieren. Die duerfen den Hover-Tooltip NICHT
// ausloesen — sonst blitzt er auf dem Handy bei jedem Antippen und sogar beim Scrollen auf.
// Kurz nach einer Beruehrung gilt ein Mausereignis daher als unecht. Geraete mit Maus UND
// Touch (Convertible) behalten den Hover-Tooltip, sobald sie wirklich die Maus benutzen.
let _letzteBeruehrung = 0;
document.addEventListener('touchstart', () => { _letzteBeruehrung = Date.now(); }, { passive: true, capture: true });
document.addEventListener('touchend', () => { _letzteBeruehrung = Date.now(); }, { passive: true, capture: true });
function istMauszeiger() { return Date.now() - _letzteBeruehrung > 700; }

// ── Uhrzeit- und Datumsfelder: Antippen öffnet Uhr bzw. Kalender (R25, Alex 25./26.09.2026) ──
// Chrome auf Android hat das Uhrzeit-Feld umgestellt (bemerkt mit Version 154): Antippen markiert
// jetzt Stunde oder Minute zum Eintippen, die Uhr öffnet nur noch das Symbol rechts. Auf der
// Baustelle ist die Uhr der gewohnte Weg — also ruft die App sie beim Antippen selbst auf.
// Belegt mit einer Testseite: ohne App dasselbe Verhalten (also der Browser, nicht wir), und mit
// showPicker() öffnet sich die Uhr. (Auf claude.ai gab es dabei „SecurityError" — dort lag die Seite
// in einem fremden Rahmen, aus dem Chrome das verbietet; die App liegt in keinem.)
// Bewusst eng: nur Android mit Chrome-artigem Browser (Chrome, Samsung Internet, Edge) und nur bei
// Berührung. iPhone, Firefox und der Rechner bleiben unberührt — dort öffnet der Browser die Uhr
// selbst, oder man tippt ein. Das Symbol rechts funktioniert wie bisher; ein zweiter Aufruf, während
// die Uhr schon offen ist, wird vom Browser abgewiesen und hier still übergangen.
// Datum und Monat betrifft dieselbe Umstellung (Alex, 26.09.) — dort öffnet sich der Kalender.
const UHR_HILFE_ARTEN = new Set(['time', 'date', 'month', 'week', 'datetime-local']);
const UHR_HILFE = /Android/.test(navigator.userAgent) && /Chrome\//.test(navigator.userAgent) && !/Firefox\//.test(navigator.userAgent);
document.addEventListener('click', (ev) => {
  if (!UHR_HILFE) return;
  const feld = ev.target;
  if (!(feld instanceof HTMLInputElement) || !UHR_HILFE_ARTEN.has(feld.type) || feld.disabled || feld.readOnly) return;
  if (istMauszeiger() || typeof feld.showPicker !== 'function') return;
  try { feld.showPicker(); } catch (_) { /* schon offen oder abgelehnt: dann bleibt es beim Eintippen */ }
});

let _lpKlickSperren = false, _lpSperrTimer = null, _lpRiegelDa = false;
function _lpRiegelAnmelden() {
  if (_lpRiegelDa) return;
  _lpRiegelDa = true;
  document.addEventListener('click', ev => {
    if (!_lpKlickSperren) return;
    _lpKlickSperren = false;
    clearTimeout(_lpSperrTimer);
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }, true);
}

function attachLongPressTooltip(el, htmlFor) {
  _lpRiegelAnmelden();
  let timer = null, x = 0, y = 0, verrutscht = false;
  const stop = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('touchstart', ev => {
    if (!ev.touches || ev.touches.length !== 1) return;   // Zwei Finger = Zoomen, nicht halten
    verrutscht = false;
    x = ev.touches[0].clientX; y = ev.touches[0].clientY;
    stop();
    timer = setTimeout(() => {
      if (verrutscht) return;
      const html = htmlFor();
      if (!html) return;
      hideTooltip();
      showTooltip(html, x, y);
      _tooltipBisBeruehrung = true;   // bleibt, bis man irgendwo hintippt oder scrollt (R24)
      // Klick sperren. Falls doch keiner kommt (Finger wandert weg), nach kurzer Zeit loesen —
      // sonst schluckt der Riegel spaeter einen voellig unbeteiligten Klick.
      _lpKlickSperren = true;
      clearTimeout(_lpSperrTimer);
      _lpSperrTimer = setTimeout(() => { _lpKlickSperren = false; }, 1000);
    }, LP_DAUER_MS);
  }, { passive: true });
  el.addEventListener('touchmove', ev => {
    if (!ev.touches || !ev.touches.length) return;
    if (Math.abs(ev.touches[0].clientX - x) > LP_WACKEL_PX || Math.abs(ev.touches[0].clientY - y) > LP_WACKEL_PX) {
      verrutscht = true; stop();
    }
  }, { passive: true });
  el.addEventListener('touchend', stop, { passive: true });
  el.addEventListener('touchcancel', () => { stop(); _lpKlickSperren = false; }, { passive: true });
}

// --- Navigation: Dienst-/App-Auswahl statt fester Google-Maps-Bindung ---
// Web-Apps koennen die installierten Apps NICHT auflisten (kein Web-API). Daher: kuratierte Auswahl je
// Plattform + auf Android die native Geraete-Auswahl via geo:-Link. Jede URL nimmt q = encodeURIComponent(adresse).
const NAV_SERVICES = {
  device: { label: 'Geräte-Auswahl (installierte Apps)', scheme: true, url: q => 'geo:0,0?q=' + q },
  google: { label: 'Google Maps',    url: q => 'https://www.google.com/maps/dir/?api=1&destination=' + q },
  apple:  { label: 'Apple Karten',   url: q => 'https://maps.apple.com/?daddr=' + q },
  waze:   { label: 'Waze',           url: q => 'https://waze.com/ul?q=' + q + '&navigate=yes' },
  osm:    { label: 'OpenStreetMap',  url: q => 'https://www.openstreetmap.org/search?query=' + q },
  bing:   { label: 'Bing Maps',      url: q => 'https://www.bing.com/maps?q=' + q },
};
const NAV_PREF_KEY = 'navApp';

function navPlatform() {
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}
function navOptionsFor(platform) {
  if (platform === 'android') return ['device', 'google', 'waze'];
  if (platform === 'ios') return ['apple', 'google', 'waze'];
  return ['google', 'osm', 'apple', 'bing'];
}
function navPref() { try { return localStorage.getItem(NAV_PREF_KEY); } catch (_) { return null; } }

// Öffnet die Navigation zu einem gewählten Dienst. MUSS synchron im Klick-Handler laufen (sonst
// blockt der Browser window.open). geo: per location.href (OS-Übergabe), https per neuem Tab.
function launchNav(id, address) {
  const svc = NAV_SERVICES[id];
  if (!svc || !address) return;
  const url = svc.url(encodeURIComponent(address));
  if (svc.scheme) window.location.href = url;
  else window.open(url, '_blank', 'noopener');
}

// Einstieg von allen Navigations-Buttons. Gemerkte Wahl wird direkt verwendet, sonst Auswahl-Dialog.
// opts.force erzwingt den Dialog (zum Ändern der gemerkten Wahl).
function openNav(address, opts = {}) {
  if (!address) return;
  const options = navOptionsFor(navPlatform());
  const pref = navPref();
  if (!opts.force && pref && options.includes(pref)) { launchNav(pref, address); return; }
  chooseNavModal(address, options);
}

// Auswahl-Dialog im vorhandenen Modal-Stil (wie confirmModal). Klick auf eine Option startet die
// Navigation; „merken" speichert die Wahl (bzw. löscht sie, wenn abgewählt).
function chooseNavModal(address, options) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay dialog-modal';
  const remembered = !!navPref();
  const btns = options.map(id =>
    `<button class="btn btn-outline nav-choose-btn" data-nav="${id}">${esc(NAV_SERVICES[id].label)}</button>`
  ).join('');
  overlay.innerHTML = `
    <div class="modal" style="max-width:380px">
      <div class="modal-header"><h3>Navigation öffnen mit …</h3></div>
      <div class="modal-body">
        <div class="nav-choose-list">${btns}</div>
        <label class="nav-choose-remember"><input type="checkbox" id="nav-remember"${remembered ? ' checked' : ''}> Auswahl merken</label>
      </div>
      <div class="modal-footer" style="display:flex;justify-content:flex-end;padding:1rem">
        <button class="btn btn-outline" data-act="cancel">Abbrechen</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const aufraeumen = dialogBarrierefrei(overlay, () => finish());
  const finish = () => { document.removeEventListener('keydown', onKey); overlay.remove(); aufraeumen(); };
  const onKey = (e) => { if (e.key === 'Escape') finish(); };
  document.addEventListener('keydown', onKey);
  klickDanebenSchliesst(overlay, () => finish());
  overlay.querySelector('[data-act="cancel"]').addEventListener('click', finish);
  const ersteWahl = overlay.querySelector('.nav-choose-btn');
  if (ersteWahl) ersteWahl.focus();
  overlay.querySelectorAll('.nav-choose-btn').forEach(b => {
    b.addEventListener('click', () => {
      const id = b.dataset.nav;
      const remember = overlay.querySelector('#nav-remember').checked;
      try { if (remember) localStorage.setItem(NAV_PREF_KEY, id); else localStorage.removeItem(NAV_PREF_KEY); } catch (_) {}
      launchNav(id, address);
      finish();
    });
  });
}

function formatDateDE(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}.${m}.${y}`;
}
function formatDateTimeDE(dt) {
  if (!dt) return '';
  const d = new Date(dt.replace(' ', 'T') + 'Z');
  if (isNaN(d.getTime())) return dt;
  const berlin = new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
  const pad = n => String(n).padStart(2, '0');
  return `${pad(berlin.getDate())}.${pad(berlin.getMonth() + 1)}.${berlin.getFullYear()}, ${pad(berlin.getHours())}:${pad(berlin.getMinutes())}`;
}

// Welcher KALENDERTAG (bei uns) steckt in einem Zeitstempel aus der Datenbank?
// SQLite schreibt `strftime('now')` in UTC — im Sommer zwei Stunden hinter unserer Uhr. Ein
// naiver Vergleich `zeitstempel.slice(0, 10) === heute` liegt deshalb zwischen Mitternacht und
// 02:00 Uhr um einen Tag daneben: Ein Aushang, der um 00:30 Uhr geschrieben wurde, traegt
// UTC noch das Datum von gestern und faellt aus jedem „von heute"-Filter heraus.
function datumAusZeitstempel(dt) {
  if (!dt) return '';
  const d = new Date(String(dt).replace(' ', 'T') + 'Z');
  if (isNaN(d.getTime())) return String(dt).slice(0, 10);
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });   // sv-SE liefert JJJJ-MM-TT
}

// --- Farb-Hilfen fuer den eigenen Farbwaehler (HSV <-> Hex) ---
// Normalisiert eine Hex-Eingabe auf '#RRGGBB' (Grossschreibung) oder gibt null zurueck.
// Akzeptiert mit/ohne '#' und die 3-stellige Kurzform (#abc -> #AABBCC).
function normalizeHex(str) {
  if (typeof str !== 'string') return null;
  let s = str.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.split('').map(c => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  return '#' + s.toUpperCase();
}
// Hex '#RRGGBB' -> { h:0..360, s:0..100, v:0..100 }. Bei ungueltig: null.
function hexToHsv(hex) {
  const n = normalizeHex(hex);
  if (!n) return null;
  const r = parseInt(n.slice(1, 3), 16) / 255;
  const g = parseInt(n.slice(3, 5), 16) / 255;
  const b = parseInt(n.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : Math.round((d / max) * 100);
  const v = Math.round(max * 100);
  return { h, s, v };
}
// { h, s, v } -> '#RRGGBB' (h 0..360, s/v 0..100).
function hsvToHex(h, s, v) {
  h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(100, s)) / 100; v = Math.max(0, Math.min(100, v)) / 100;
  const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const hx = n => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return ('#' + hx(r) + hx(g) + hx(b)).toUpperCase();
}

// Markup eines eigenen Farbwaehlers. Das Hex-Textfeld traegt die uebergebene id (z.B. 'b-theme'),
// damit der bestehende Speichern-Handler unveraendert dessen .value (Hex) lesen kann.
function colorPickerHtml(id, label, value) {
  const hex = normalizeHex(value) || '#000000';
  return `
    <div class="form-group color-picker" data-cp="${id}">
      <label>${label}</label>
      <div class="cp-top">
        <span class="cp-swatch" data-cp-swatch></span>
        <input type="text" class="form-control cp-hex" id="${id}" value="${hex}" maxlength="7" spellcheck="false"
               autocapitalize="off" autocomplete="off" inputmode="text" aria-label="${label} Hex-Wert">
      </div>
      <div class="cp-sliders">
        <label class="cp-slabel">Farbton</label>
        <input type="range" class="cp-range cp-hue" data-cp-h min="0" max="360" step="1">
        <label class="cp-slabel">Sättigung</label>
        <input type="range" class="cp-range cp-sat" data-cp-s min="0" max="100" step="1">
        <label class="cp-slabel">Wert</label>
        <input type="range" class="cp-range cp-val" data-cp-v min="0" max="100" step="1">
      </div>
    </div>`;
}

// Verdrahtet einen Farbwaehler (HSV-Regler <-> Hex-Feld <-> Vorschau, beidseitig live).
function bindColorPicker(id) {
  const root = document.querySelector(`.color-picker[data-cp="${id}"]`);
  if (!root) return;
  const hexEl = root.querySelector('.cp-hex');
  const swatch = root.querySelector('[data-cp-swatch]');
  const hEl = root.querySelector('[data-cp-h]');
  const sEl = root.querySelector('[data-cp-s]');
  const vEl = root.querySelector('[data-cp-v]');

  const init = hexToHsv(hexEl.value) || { h: 0, s: 0, v: 0 };
  const st = { h: init.h, s: init.s, v: init.v, lastHue: init.h };

  function paintGradients() {
    // Farbton: statischer Regenbogen; Saettigung: Grau->Vollfarbe; Wert: Schwarz->Vollfarbe (beim akt. Farbton)
    hEl.style.background = 'linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)';
    const pure = hsvToHex(st.h, 100, 100);
    sEl.style.background = `linear-gradient(to right, ${hsvToHex(st.h, 0, st.v || 50)}, ${pure})`;
    vEl.style.background = `linear-gradient(to right, #000, ${hsvToHex(st.h, st.s, 100)})`;
  }
  function applyToUi(updateHexField = true) {
    hEl.value = st.h; sEl.value = st.s; vEl.value = st.v;
    const hex = hsvToHex(st.h, st.s, st.v);
    if (updateHexField) hexEl.value = hex;
    swatch.style.background = hex;
    paintGradients();
  }

  // Regler -> State -> Hex
  function onSlider() {
    st.h = parseInt(hEl.value, 10); st.s = parseInt(sEl.value, 10); st.v = parseInt(vEl.value, 10);
    if (st.s > 0) st.lastHue = st.h;
    applyToUi(true);
  }
  [hEl, sEl, vEl].forEach(el => el.addEventListener('input', onSlider));

  // Hex-Feld -> Regler (nur bei gueltiger Eingabe; Grau/Weiss: Farbton beibehalten)
  hexEl.addEventListener('input', () => {
    const hsv = hexToHsv(hexEl.value);
    if (!hsv) return; // ungueltig -> Regler stehen lassen, kein Crash
    st.s = hsv.s; st.v = hsv.v;
    st.h = hsv.s === 0 ? st.lastHue : hsv.h;
    if (hsv.s > 0) st.lastHue = hsv.h;
    applyToUi(false); // Hex-Feld waehrend des Tippens nicht ueberschreiben
  });
  hexEl.addEventListener('blur', () => {
    const n = normalizeHex(hexEl.value) || hsvToHex(st.h, st.s, st.v);
    hexEl.value = n;
  });

  // Initial: Regler + Vorschau aus gespeichertem Hex ableiten, das Hex-Feld selbst aber NICHT
  // ueberschreiben (sonst Rundungsdrift beim blossen Oeffnen). Swatch zeigt den echten Hex-Wert.
  hEl.value = st.h; sEl.value = st.s; vEl.value = st.v;
  swatch.style.background = normalizeHex(hexEl.value) || hsvToHex(st.h, st.s, st.v);
  paintGradients();
}

function formatDateISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getWeekRange(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const mon = new Date(d.setDate(diff));
  const sun = new Date(mon);
  sun.setDate(sun.getDate() + 6);
  return { from: formatDateISO(mon), to: formatDateISO(sun) };
}

function getMonthRange(date) {
  const y = date.getFullYear();
  const m = date.getMonth();
  const first = new Date(y, m, 1);
  const last = new Date(y, m + 1, 0);
  return { from: formatDateISO(first), to: formatDateISO(last) };
}

/**
 * Von den Kindern, die ein Konto der Familienseite sieht, nur die, bei denen es dieses Recht hat (Eltern: alle
 * eigenen; Bezugsperson: je Haken). Wer mit zwei Familien verbunden ist, darf nicht überall dasselbe — die
 * Auswahl in „Krank melden" oder im Stundennachweis soll nur anbieten, was der Server auch annimmt.
 * Beim Team trägt ein Kind keine `rechte` — es bleibt alles stehen.
 */
function kinderMitRecht(kinder, recht) {
  return (kinder || []).filter(k => !k.rechte || k.rechte[recht]);
}

/** Ein Geburtstag aus /api/termine oder /api/start in Worten: Kinder mit Alter, Erwachsene ohne (es gibt kein Jahr). */
function geburtstagText(g) {
  return g.art === 'person' || g.alter == null ? `${esc(g.name)} hat Geburtstag` : `${esc(g.name)} wird ${g.alter}`;
}

function roleName(role) {
  const map = { admin: 'Administrator', leitung: 'Leitung', betreuer: 'Betreuer/in', eltern: 'Eltern' };
  return map[role] || role;
}

// ── Profilbilder ───────────────────────────────────────────────────────────────────────────────
// Die Bilder liegen hinter der Anmeldung (siehe routes/avatare.js), ein einfaches <img src="…">
// bekaeme sie also nicht — ein Bild-Tag schickt keinen Anmelde-Token mit. Sie werden deshalb per
// fetch geholt und als blob:-Adresse angezeigt; dafuer steht `blob:` in der Sicherheitsrichtlinie
// (server.js). `data:` bleibt bewusst verboten, das waere die deutlich breitere Erlaubnis.
//
// Wer kein Bild hat, bekommt einen Kreis mit seinen Initialen — in der Farbe, die die App der
// Person ohnehin zuweist (colorFor). So sieht es einheitlich aus, auch wenn niemand ein Bild
// hochlaedt, und niemand muss eines hochladen, damit die Oberflaeche vollstaendig wirkt.
const _avatarBlobs = new Map();   // "id:stand" → blob:-Adresse

function initialenVon(name) {
  const teile = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!teile.length) return '?';
  if (teile.length === 1) return teile[0].slice(0, 2).toUpperCase();
  return (teile[0][0] + teile[teile.length - 1][0]).toUpperCase();
}

// Liefert das Grundgeruest: sofort sichtbar (Initialen), das Bild wird danach nachgeladen.
//
// Die Kennung steht IMMER dran, auch wenn (noch) nicht bekannt ist, ob es ein Bild gibt. Sonst
// baute die App die Kopfzeile beim Start, bevor die Uebersicht der Bilder eintrifft — der
// Platzhalter waere dann ohne Kennung und wuerde spaeter nie gefunden. Genau daran ist der
// Oberflaechen-Test beim ersten Lauf umgefallen.
// `ohneBild` steuert, was passiert, wenn jemand KEIN Profilbild hat (Alex, 22.08.2026):
//   'weg'       — der Platz bleibt leer, die Ansicht sieht aus wie vor den Profilbildern.
//                 Das ist die Vorgabe an allen Stellen im Betrieb: Wer kein Bild hochlaedt, aendert
//                 fuer die anderen nichts, und es entsteht kein halb bebildertes Mischbild.
//   'initialen' — Kreis mit Initialen in der Personenfarbe. Dort, wo eine Flaeche gebraucht wird,
//                 damit sie nicht leer wirkt (die Vorschau auf „Mein Konto"), und bei Namen in
//                 LISTEN und im Fliesstext (Willkommen „mit …", Abwesenheitsantraege, Meldungen,
//                 Aushaenge — Alex, 05.10.2026): Sonst stuenden Namen mit und ohne Bild durcheinander.
//
// Der Platzhalter steht auch bei 'weg' im Baum (nur unsichtbar) — sonst waere er beim Aufbau der
// Seite noch nicht bekannt und koennte spaeter nicht mehr gefuellt werden, wenn die Uebersicht
// der Bilder eintrifft.
// WICHTIG bei Aenderungen: `background-color` und NICHT die Kurzform `background`. Die Kurzform
// setzt `background-size` und `background-position` auf ihre Ausgangswerte zurueck, und weil sie
// hier inline steht, schlaegt sie das Stylesheet. Das Bild wuerde dann in seiner Originalgroesse
// oben links angesetzt — in einem 26-px-Kreis sieht man von einem 96-px-Bild nur eine Ecke.
function avatarHtml(user, groesse = 28, ohneBild = 'weg') {
  // Ab etwa 64 px lohnt die hohe Aufloesung — darunter waere sie nur unnoetiger Datenverkehr.
  const stufe = groesse >= 64 ? 'gross' : 'klein';
  const id = user && (user.id || user.user_id);
  const name = (user && (user.name || user.username)) || '';
  const stand = id ? (S.avatarStand || {})[id] : null;
  const farbe = colorFor(id);
  const zeigen = ohneBild === 'initialen' || !!stand;
  return `<span class="avatar${zeigen ? '' : ' avatar--leer'}" style="width:${groesse}px;height:${groesse}px;font-size:${Math.round(groesse * 0.4)}px;background-color:${farbe}"`
    + (id ? ` data-avatar="${id}" data-stufe="${stufe}"${stand ? ` data-stand="${esc(stand)}"` : ''}` : '')
    + ` title="${esc(name)}">${ohneBild === 'initialen' ? esc(initialenVon(name)) : ''}</span>`;
}

// Holt die Bilder fuer alle Platzhalter unterhalb von `wurzel` nach. Mehrfach aufrufbar; bereits
// geholte Bilder kommen aus dem Speicher.
// Ein Abruf je Person und Groesse — auch wenn sie auf einer Seite zehnmal steht (Kollegen-Menue,
// Uebersicht, Planung …). Laufende Abrufe werden geteilt, fehlende Bilder fuer die Sitzung gemerkt.
//
// Fund vom 05.10.2026 (barrierefrei-prodklon lief in eine Zeitueberschreitung): Bei 404 blieb der
// Inhalt der Antwort ungelesen. Fuer den Browser gilt die Verbindung dann als belegt — und weil
// jeder Kreis derselben Person neu fragte, haeuften sich die offenen Verbindungen. Ueber HTTP/1.1
// sind es hoechstens sechs je Server; danach haetten auch normale Anfragen der App gewartet.
// Passiert, sobald eine Bilddatei fehlt (Rueckspielen ohne Bilder, Zweitanlage, Prod-Kopie).
const _avatarLaufend = new Map();   // "id:stufe:stand" → Promise<blob:-Adresse | null>
const _avatarFehlt = new Set();     // "id:stufe:stand" — gibt es nicht, nicht noch einmal fragen
function avatarHolen(id, stufe, stand) {
  const schluessel = id + ':' + stufe + ':' + stand;
  if (_avatarBlobs.has(schluessel)) return Promise.resolve(_avatarBlobs.get(schluessel));
  if (_avatarFehlt.has(schluessel)) return Promise.resolve(null);
  if (_avatarLaufend.has(schluessel)) return _avatarLaufend.get(schluessel);
  const abruf = (async () => {
    try {
      const antwort = await fetch('/api/avatare/' + id + (stufe === 'gross' ? '?g=gross' : ''), {
        headers: { Authorization: 'Bearer ' + S.token },
      });
      if (!antwort.ok) {
        try { if (antwort.body) await antwort.body.cancel(); } catch (_) {}   // Verbindung sofort freigeben
        if (antwort.status === 404) _avatarFehlt.add(schluessel);            // nur „gibt es nicht" merken
        return null;
      }
      const url = URL.createObjectURL(await antwort.blob());
      _avatarBlobs.set(schluessel, url);
      return url;
    } catch (_) { return null; }        // offline o. ae. → beim naechsten Mal wieder versuchen
    finally { _avatarLaufend.delete(schluessel); }
  })();
  _avatarLaufend.set(schluessel, abruf);
  return abruf;
}

async function avatareLaden(wurzel) {
  // Solange die Uebersicht nicht da ist, wird NICHTS als erledigt markiert — sonst waeren die
  // Platzhalter verbraucht, bevor man weiss, wer ueberhaupt ein Bild hat.
  if (!S._avatarStandDa) return;
  const stellen = (wurzel || document).querySelectorAll('[data-avatar]:not([data-avatar-fertig])');
  await Promise.all([...stellen].map(async (el) => {
    el.setAttribute('data-avatar-fertig', '1');
    const stand = (S.avatarStand || {})[el.dataset.avatar];
    if (!stand) return;                        // diese Person hat sicher kein Bild → Initialen
    const stufe = el.dataset.stufe === 'gross' ? 'gross' : 'klein';
    const url = await avatarHolen(el.dataset.avatar, stufe, stand);
    if (!url) return;                          // kein Bild → Initialen bleiben stehen
    el.style.backgroundImage = `url("${url}")`;
    el.classList.add('avatar--bild');
    el.classList.remove('avatar--leer');       // jetzt gibt es etwas zu sehen
    el.textContent = '';
  }));
}

// Wer hat ueberhaupt ein Bild? Einmal je Sitzung, damit nicht jede Liste einzeln nachfragt.
async function avatarStandLaden() {
  try { S.avatarStand = (await api('GET', '/api/avatare')).stand || {}; }
  catch (_) { S.avatarStand = {}; }
  S._avatarStandDa = true;
}

// Farbpalette für Projekte/Mitarbeiter
const PALETTE = ['#4f46e5','#059669','#d97706','#dc2626','#7c3aed','#2563eb','#db2777','#65a30d','#0891b2','#ea580c','#6d28d9','#0d9488'];
function colorFor(id, fallback) { return id ? PALETTE[(id - 1) % PALETTE.length] : (fallback || '#64748b'); }


// ── Wer darf was ─────────────────────────────────────────────────────────────────────────────
// Spiegel von rechte.js auf dem Server. Die Oberfläche entscheidet damit nur, was sie ZEIGT —
// verboten wird auf dem Server. Neue Frage → dort UND hier, mit demselben Namen.
function istTeam() { return !!S.user && ['admin', 'leitung', 'betreuer'].includes(S.user.role); }
function istLeitung() { return !!S.user && ['admin', 'leitung'].includes(S.user.role); }
function istEltern() { return !!S.user && S.user.role === 'eltern'; }
// „eltern" ist die Rolle der ganzen Familienseite — Eltern UND Bezugspersonen (Oma, Onkel, Freundin der Familie).
// Ob das Konto irgendwo Eltern ist und was es als Bezugsperson darf, schickt der Server mit (rechte.js, familienseite).
function istElternteil() { return istEltern() && !!S.user.ist_eltern; }
function nurBezugsperson() { return istEltern() && !S.user.ist_eltern; }
// Hat das Konto dieses Recht in mindestens einer seiner Familien? Das Team immer. Rechte: abholen, kalender, aushang,
// gesundheit, melden, nachrichten, tagesnotiz.
function fRecht(recht) { return istTeam() || (istEltern() && !!(S.user.f_rechte || {})[recht]); }
function isAdmin() { return !!S.user && S.user.role === 'admin'; }
// Einzelrechte: Leitung und Admin haben sie über die Rolle, Betreuer per Haken
function _mitRecht(spalte) { return istLeitung() || (!!S.user && S.user.role === 'betreuer' && !!S.user[spalte]); }
function darfAushang() { return _mitRecht('can_bulletin'); }
function darfTermine() { return _mitRecht('can_termine'); }
function darfHochladen() { return _mitRecht('can_upload'); }
function darfKinder() { return _mitRecht('can_kinder'); }
function canSeeSettings() { return istLeitung(); }

// Werte des Betriebs holen (einmal je Sitzung): übliche Betreuungszeit, Uhrzeit der Erinnerung — und fürs
// Team die Auswahllisten für Einwilligungen und Vorrat. Bei Netzproblemen gelten die Vorgaben des Servers.
const BETRIEB_RUECKFALL = { name: '', betreuung_von: '07:30', betreuung_bis: '15:00', erinnerung_uhrzeit: '18:00', bundesland: '', einwilligungen: [], vorrat_vorschlaege: [] };
async function ladeBetrieb(frisch) {
  if (S.betrieb && !frisch) return S.betrieb;
  try {
    const d = await api('GET', '/api/settings/betrieb');
    S.betrieb = { ...BETRIEB_RUECKFALL, ...((d && d.betrieb) || {}) };
  } catch (_) { S.betrieb = S.betrieb || BETRIEB_RUECKFALL; }
  return S.betrieb;
}
function betriebJetzt() { return S.betrieb || BETRIEB_RUECKFALL; }

let _letzteMeldung = 0;   // wann zuletzt etwas eingeblendet wurde (siehe Entwurfs-Hinweis)
// Rohe Programm- und Netzfehler, die sonst wörtlich in einer Meldung landeten (R9). Viele Stellen
// zeigen im catch einfach `e.message` — bei einem Programmfehler stand dann „Cannot read properties
// of null (reading 'folders')" auf dem Handy. Statt dreißig Fangstellen einzeln anzufassen, wird
// hier EINMAL übersetzt; die echte Meldung steht in der Konsole.
const ROHFEHLER_PROGRAMM = /(Cannot read propert|Cannot set propert|is not a function|is not defined|is not iterable|undefined is not|null is not an object|Unexpected token|Unexpected end of JSON|JSON\.parse)/i;
const ROHFEHLER_NETZ = /^(Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|Network request failed)$/i;
function meldungFuerMenschen(msg) {
  const s = String(msg == null ? '' : msg);
  if (ROHFEHLER_NETZ.test(s.trim())) return 'Keine Verbindung zum Server. Sobald wieder Empfang da ist, noch einmal versuchen.';
  if (ROHFEHLER_PROGRAMM.test(s)) {
    console.error('Meldung ersetzt (Programmfehler):', s);
    return 'Unerwarteter Fehler. Bitte die Seite neu laden.';
  }
  return s;
}

// Wie lange eine Meldung stehen bleibt, wenn der Aufrufer nichts vorgibt (R14): nach Textlänge.
// Vorher immer 3 s — eine zweizeilige Fehlermeldung las niemand zu Ende. Fehler bleiben länger,
// weil man dort etwas tun muss. Antippen schließt jede Meldung sofort (s. toast()).
function meldungsDauer(text, type) {
  const zeichen = String(text || '').length;
  return Math.min(15000, Math.max(type === 'error' ? 6000 : 3000, 1500 + zeichen * 70));
}

// `aktion` (optional): { text, beiKlick } — ein Knopf in der Meldung, z. B. „Rückgängig" nach
// „Bestellt" (R12). Er verschwindet mit der Meldung; die naechste Meldung setzt den Inhalt neu.
function toast(msg, type, duration, aktion) {
  if (type === 'error') {
    // Nach dem Abmelden stolpern noch laufende Aufrufe über die leere Antwort (api() liefert beim
    // Lesen `null`). Die Anmeldeseite erklärt schon, was los ist — kein „Unerwarteter Fehler" dazu.
    if (!S.token && ROHFEHLER_PROGRAMM.test(String(msg))) { console.error('Meldung unterdrückt (abgemeldet):', msg); return; }
    msg = meldungFuerMenschen(msg);
  }
  _letzteMeldung = Date.now();
  let t = document.querySelector('.toast');
  if (!t) {
    t = document.createElement('div');
    t.className = 'toast';
    // Ohne diese drei Angaben bleibt jede Rueckmeldung („gespeichert", „Bis-Zeit muss nach
    // Von-Zeit liegen") fuer einen Screenreader unsichtbar — sie taucht nur optisch auf.
    t.setAttribute('role', 'status');
    t.setAttribute('aria-live', 'polite');
    t.setAttribute('aria-atomic', 'true');
    // Antippen schließt (R14) — außer auf dem Knopf in der Meldung, der tut, was er sagt.
    t.addEventListener('click', (ev) => {
      if (ev.target.closest('.toast-aktion')) return;
      clearTimeout(t._hideTimer);
      t.classList.remove('show');
    });
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.className = 'toast ' + (type || '');
  if (aktion && aktion.text) {
    const knopf = document.createElement('button');
    knopf.type = 'button';
    knopf.className = 'toast-aktion';
    knopf.textContent = aktion.text;
    knopf.addEventListener('click', () => {
      clearTimeout(t._hideTimer);
      t.classList.remove('show');
      aktion.beiKlick();
    }, { once: true });
    t.appendChild(knopf);
  }
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(t._hideTimer);
  t._hideTimer = setTimeout(() => t.classList.remove('show'), duration || meldungsDauer(msg, type));
}

// ── Datei herunterladen (R18) ──
// dateiHerunterladen() und dateinameAus() stehen in js/datei-laden.js — EINE Stelle für App und
// Gästeseite (gast.html lädt diese Datei hier nicht).

// Klick neben ein Fenster schließt es — aber nur, solange darin nichts eingegeben wurde (R20).
// Vorher schloss ein Tipp daneben jedes Fenster, und der getippte Text war weg: der Ablehnungsgrund,
// ein halb angelegtes Produkt, ein Mitarbeiter mit allen Angaben. „Eingegeben" heißt: der Mensch hat
// ein Feld geändert (input/change) — was das Programm beim Öffnen vorbelegt, zählt nicht.
function klickDanebenSchliesst(overlay, schliessen) {
  let eingegeben = false;
  overlay.addEventListener('input', () => { eingegeben = true; });
  overlay.addEventListener('change', () => { eingegeben = true; });
  overlay.addEventListener('click', (ev) => {
    if (ev.target !== overlay) return;
    if (!eingegeben) { schliessen(); return; }
    toast('Deine Eingaben sind noch da. Zum Verwerfen „Abbrechen" wählen.', 'warning');
  });
}

// Passwort-Policy (spiegelt routes/users.js passwordPolicyError) — für die Live-Anzeige beim Setzen.
function passwordChecks(pw) {
  pw = pw || '';
  return [
    { ok: pw.length >= 8, text: 'Mindestens 8 Zeichen' },
    { ok: /[a-z]/.test(pw), text: 'Kleinbuchstabe' },
    { ok: /[A-Z]/.test(pw), text: 'Großbuchstabe' },
    { ok: /[0-9]/.test(pw), text: 'Ziffer' },
    { ok: /[^A-Za-z0-9]/.test(pw), text: 'Sonderzeichen' },
  ];
}
function passwordAllOk(pw) { return (pw || '').length <= 72 && passwordChecks(pw).every(c => c.ok); }
// Hängt Live-Feedback an ein Passwortfeld: färbt das Feld rot/grün und rendert die Checkliste (grün ✓ / rot ✗).
function wirePwField(input, list) {
  if (!input) return;
  const render = () => {
    const pw = input.value;
    if (list) list.innerHTML = passwordChecks(pw).map(c => `<li class="${c.ok ? 'ok' : 'bad'}">${esc(c.text)}</li>`).join('');
    input.classList.remove('pw-valid', 'pw-invalid');
    if (pw) input.classList.add(passwordAllOk(pw) ? 'pw-valid' : 'pw-invalid');
  };
  input.addEventListener('input', render);
  render();
}

// --- Gestylte Dialoge (ersetzen native confirm()/prompt()) ---
// confirmModal: Promise<boolean> — true bei OK, false bei Abbrechen/Esc/Outside-Klick.
// ================================================================
// Zurück schließt den Dialog (R28)
// ================================================================
// Dialoge hängen an <body>. Die Zurück-Taste am Handy (oder die Wischgeste) wechselte bisher die Seite
// DARUNTER, der Dialog blieb oben stehen. Jetzt legt jeder Dialog beim Öffnen einen Schritt in den
// Browser-Verlauf (gleiche Adresse, history.pushState). Zurück nimmt ihn weg und schließt den Dialog wie
// „Abbrechen" — vorher werden Formulare mit Entwurfs-Sicherung gesichert (Alex: „Abbrechen verwirft,
// Zurück sichert"). Schließt man den Dialog selbst, wird sein Schritt wieder entfernt (history.back()),
// damit das nächste Zurück wie gewohnt die Seite wechselt.
// Die Falle dabei: history.back() wirkt ZEITVERSETZT. Springt ein Knopf gleich nach dem Schließen auf eine
// andere Seite (navigate), käme das Zurück danach und machte den Sprung rückgängig. Deshalb warten
// navigate() und neue Verlaufsschritte, bis das eigene Zurück angekommen ist (_nachEigenemZurueck).
const _dialoge = [];                       // offene Dialoge, oberster zuletzt
let _eigenesZurueck = 0;                   // eigene history.back(), deren popstate noch aussteht
let _wartetAufZurueck = [];
let _dialogVerlaufNr = 0;
function _nachEigenemZurueck(fn) { if (_eigenesZurueck) _wartetAufZurueck.push(fn); else fn(); }
function _eigenesZurueckAusloesen() { _eigenesZurueck++; history.back(); }
function dialogImVerlauf(schliessen) {
  // Kennung über Neuladen hinweg eindeutig: Ein alter Verlaufsschritt darf nie einen neuen Dialog treffen
  const eintrag = { id: Date.now().toString(36) + '-' + (++_dialogVerlaufNr), schliessen, imVerlauf: false };
  _dialoge.push(eintrag);
  _nachEigenemZurueck(() => {
    if (!_dialoge.includes(eintrag)) return;              // inzwischen schon zu
    history.pushState({ dialog: eintrag.id }, '');
    eintrag.imVerlauf = true;
  });
  return () => {                                           // beim Schließen (aus dem Aufräumen)
    const i = _dialoge.indexOf(eintrag);
    if (i >= 0) _dialoge.splice(i, 1);
    // Nur den EIGENEN, noch aktuellen Schritt entfernen. Hat inzwischen ein Seitenwechsel stattgefunden
    // (Link im Dialog), bleibt er liegen — ein späteres Zurück überspringt ihn (s. popstate).
    if (eintrag.imVerlauf && history.state && history.state.dialog === eintrag.id) _eigenesZurueckAusloesen();
    eintrag.imVerlauf = false;
  };
}
// Alle offenen Dialoge schließen — beim Seitenwechsel (Router), sonst blieben sie über der neuen Seite stehen
function dialogeAlleSchliessen() {
  for (const d of [..._dialoge].reverse()) { try { d.schliessen(); } catch (_) {} }
}
window.addEventListener('popstate', (e) => {
  if (_eigenesZurueck) {
    if (--_eigenesZurueck === 0) { const f = _wartetAufZurueck; _wartetAufZurueck = []; f.forEach(fn => fn()); }
    return;
  }
  const oben = _dialoge[_dialoge.length - 1];
  const hier = e.state && e.state.dialog;
  // Zurück bei offenem Dialog: dessen Schritt ist verlassen → er geht zu, die Seite bleibt.
  // Gut zu wissen: Chrome meldet auch einen gewöhnlichen Adresswechsel (Link im Dialog, navigate) hier als
  // verlassenen Schritt — dann schließt der Dialog schon an dieser Stelle, ehe der Router ihn erreicht.
  // Unschädlich, weil kein Dialog springt, solange er offen ist (geprüft 29.09.2026); Sprünge NACH dem
  // Schließen warten in _nachEigenemZurueck.
  if (oben && oben.imVerlauf && hier !== oben.id) {
    oben.imVerlauf = false;                                 // sein Schritt ist schon weg
    if (entwuerfeSichern()) toast('Entwurf gesichert', 'success');
    oben.schliessen();
    return;
  }
  // Auf einem liegengebliebenen Schritt eines längst geschlossenen Dialogs gelandet: überspringen,
  // sonst wäre dieses Zurück ein „toter" Tastendruck (gleiche Adresse, nichts passiert)
  if (hier && !_dialoge.some(d => d.id === hier)) _eigenesZurueckAusloesen();
});

// ================================================================
// Dialoge barrierefrei machen (B8b)
// ================================================================
// Bisher konnte man mit der Tabulatortaste AUS einem offenen Dialog heraus in die Seite dahinter
// wandern — man tippt dann blind in ein Formular, das man gar nicht sieht. Screenreader lasen die
// Seite dahinter ebenfalls weiter vor, und nach dem Schliessen landete der Fokus am Seitenanfang
// statt beim ausloesenden Knopf.
// Diese Funktion ergaenzt: Rolle + Beschriftung, Fokus bleibt im Dialog, Hintergrund wird fuer
// Screenreader ausgeblendet, und beim Schliessen kehrt der Fokus dorthin zurueck, wo er herkam.
// Rueckgabe: Aufraeum-Funktion, die NACH dem Entfernen des Overlays aufgerufen werden muss.
// `schliessen` (R28): wie der Dialog auf „Abbrechen" zugeht — dann schließt ihn auch die Zurück-Taste.
let _dialogNr = 0;
const FOKUSIERBAR = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function dialogBarrierefrei(overlay, schliessen) {
  const vorher = document.activeElement;
  const ausVerlauf = typeof schliessen === 'function' ? dialogImVerlauf(schliessen) : () => {};
  const box = overlay.querySelector('.modal, .absence-form-card, .card') || overlay.firstElementChild || overlay;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const titel = box.querySelector('h2, h3, h4');
  if (titel) {
    if (!titel.id) titel.id = 'dlg-titel-' + (++_dialogNr);
    box.setAttribute('aria-labelledby', titel.id);
  }
  const felder = () => [...box.querySelectorAll(FOKUSIERBAR)]
    .filter(el => el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null);
  const onTab = (e) => {
    if (e.key !== 'Tab') return;
    const f = felder();
    if (!f.length) { e.preventDefault(); return; }
    const erster = f[0], letzter = f[f.length - 1];
    if (!box.contains(document.activeElement)) { e.preventDefault(); erster.focus(); return; }
    if (e.shiftKey && document.activeElement === erster) { e.preventDefault(); letzter.focus(); }
    else if (!e.shiftKey && document.activeElement === letzter) { e.preventDefault(); erster.focus(); }
  };
  document.addEventListener('keydown', onTab, true);
  const app = document.getElementById('app');
  if (app) app.setAttribute('aria-hidden', 'true');
  return () => {
    ausVerlauf();
    document.removeEventListener('keydown', onTab, true);
    // Erst freigeben, wenn wirklich KEIN Dialog mehr offen ist (Dialog auf Dialog kommt vor).
    if (app && !document.querySelector('[role="dialog"]')) app.removeAttribute('aria-hidden');
    if (vorher && document.contains(vorher) && typeof vorher.focus === 'function') {
      try { vorher.focus(); } catch (_) {}
    }
  };
}

function confirmModal(message, opts = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay dialog-modal';
    const danger = opts.danger !== false; // Bestätigungen sind meist destruktiv → rote OK-Taste
    overlay.innerHTML = `
      <div class="modal" style="max-width:440px">
        <div class="modal-header"><h3>${esc(opts.title || 'Bestätigen')}</h3></div>
        <div class="modal-body"><p style="margin:0;white-space:pre-line">${esc(message)}</p></div>
        <div class="modal-footer" style="display:flex;gap:0.5rem;justify-content:flex-end;padding:1rem">
          ${opts.nurOk ? '' : `<button class="btn btn-outline" data-act="cancel">${esc(opts.cancelLabel || 'Abbrechen')}</button>`}
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(opts.okLabel || 'OK')}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const aufraeumen = dialogBarrierefrei(overlay, () => finish(false));   // Zurück = Abbrechen (R28)
    const finish = (val) => { document.removeEventListener('keydown', onKey); overlay.remove(); aufraeumen(); resolve(val); };
    // Enter bestätigt NUR harmlose Dialoge. Bei destruktiven (danger) würde ein versehentliches Enter —
    // etwa direkt nach dem Tippen in einem Formular — sonst „Löschen" auslösen. Dort ist bewusst ein Klick nötig.
    const onKey = (e) => { if (e.key === 'Escape') finish(false); else if (e.key === 'Enter' && !danger) finish(true); };
    document.addEventListener('keydown', onKey);
    klickDanebenSchliesst(overlay, () => finish(false));
    const abbrechen = overlay.querySelector('[data-act="cancel"]');
    if (abbrechen) abbrechen.addEventListener('click', () => finish(false));
    overlay.querySelector('[data-act="ok"]').addEventListener('click', () => finish(true));
    // Fokus bei destruktiven Dialogen auf „Abbrechen" (sichere Vorauswahl), sonst auf OK.
    overlay.querySelector(danger && abbrechen ? '[data-act="cancel"]' : '[data-act="ok"]').focus();
  });
}
// choiceModal: Mehrfach-Auswahl. choices: [{ value, label, danger?, primary? }]. Liefert value oder null (Abbruch).
function choiceModal(message, choices, opts = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay dialog-modal';
    const btns = choices.map(c => `<button class="btn ${c.danger ? 'btn-danger' : (c.primary ? 'btn-primary' : 'btn-outline')}" data-val="${esc(c.value)}" style="width:100%;margin-bottom:0.5rem;text-align:left">${esc(c.label)}</button>`).join('');
    overlay.innerHTML = `
      <div class="modal" style="max-width:460px">
        <div class="modal-header"><h3>${esc(opts.title || 'Aktion wählen')}</h3></div>
        <div class="modal-body">${message ? `<p style="margin:0 0 0.9rem;white-space:pre-line">${esc(message)}</p>` : ''}${btns}</div>
        <div class="modal-footer" style="display:flex;justify-content:flex-end;padding:1rem">
          <button class="btn btn-outline" data-act="cancel">${esc(opts.cancelLabel || 'Abbrechen')}</button>
        </div>`;
    document.body.appendChild(overlay);
    const aufraeumen = dialogBarrierefrei(overlay, () => finish(null));
    const finish = (val) => { document.removeEventListener('keydown', onKey); overlay.remove(); aufraeumen(); resolve(val); };
    const onKey = (e) => { if (e.key === 'Escape') finish(null); };
    document.addEventListener('keydown', onKey);
    klickDanebenSchliesst(overlay, () => finish(null));
    overlay.querySelectorAll('[data-val]').forEach(b => b.addEventListener('click', () => finish(b.dataset.val)));
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => finish(null));
    const ersterKnopf = overlay.querySelector('[data-val]') || overlay.querySelector('[data-act="cancel"]');
    if (ersterKnopf) ersterKnopf.focus();   // Fokus MUSS in den Dialog, sonst greift die Falle nicht
  });
}
// promptModal: Promise<string|null> — String bei OK, null bei Abbrechen/Esc (wie natives prompt()).
// opts: { title, defaultValue, multiline (default true), required, requiredMsg, okLabel, placeholder,
//         pruefen (Wert → Fehlertext oder null; hält den Dialog offen), danger (rote OK-Taste) }
function promptModal(message, opts = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay dialog-modal';
    const multiline = opts.multiline !== false;
    const def = opts.defaultValue != null ? String(opts.defaultValue) : '';
    const ph = opts.placeholder ? ` placeholder="${esc(opts.placeholder)}"` : '';
    const field = multiline
      ? `<textarea id="pm-input" class="form-control" rows="3" style="width:100%"${ph}>${esc(def)}</textarea>`
      : `<input id="pm-input" type="${esc(opts.inputType || 'text')}" class="form-control" style="width:100%"${ph} value="${esc(def)}">`;
    overlay.innerHTML = `
      <div class="modal" style="max-width:480px">
        <div class="modal-header"><h3>${esc(opts.title || 'Eingabe')}</h3></div>
        <div class="modal-body">
          <p style="margin:0 0 0.6rem;white-space:pre-line">${esc(message)}</p>
          ${field}
          <div id="pm-error" style="color:#dc2626;font-size:0.85rem;margin-top:0.4rem;display:none"></div>
        </div>
        <div class="modal-footer" style="display:flex;gap:0.5rem;justify-content:flex-end;padding:1rem">
          <button class="btn btn-outline" data-act="cancel">Abbrechen</button>
          <button class="btn ${opts.danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(opts.okLabel || 'OK')}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const aufraeumen = dialogBarrierefrei(overlay, () => finish(null));
    const input = overlay.querySelector('#pm-input');
    const errEl = overlay.querySelector('#pm-error');
    const finish = (val) => { document.removeEventListener('keydown', onKey); overlay.remove(); aufraeumen(); resolve(val); };
    const submit = () => {
      const fehler = (opts.required && !input.value.trim()) ? (opts.requiredMsg || 'Pflichtfeld – bitte ausfüllen.')
        : (opts.pruefen ? opts.pruefen(input.value) : null);
      if (fehler) {
        errEl.textContent = fehler;
        errEl.style.display = '';
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', 'pm-error');
        input.focus();
        return;
      }
      finish(input.value);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') finish(null);
      else if (e.key === 'Enter' && !multiline) { e.preventDefault(); submit(); }
    };
    document.addEventListener('keydown', onKey);
    klickDanebenSchliesst(overlay, () => finish(null));
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => finish(null));
    overlay.querySelector('[data-act="ok"]').addEventListener('click', submit);
    input.focus();
    if (!multiline) input.select();
  });
}

// „2026-06-30" → „30.06.2026"
function datumDe(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso || '');
}

// --- Meldung angetippt: hinspringen und hervorheben (29.09.2026) ---------------------------------------
// Eine Push-Meldung bringt ihr genaues Ziel mit ({ art, id[, datum] }, push.js). Denselben Merker setzt die
// Startseite für ihre Sprünge (Termin, Aushang). Die jeweilige Seite nimmt ihn beim Zeichnen (zielNehmen),
// scrollt hin und hebt kurz hervor — sonst landete man nur irgendwo auf der Seite.
function zielVormerken(ziel) {
  if (!ziel || !ziel.art) return;
  // EIN Merker für alle Seiten: { art, id, datum }. Die Seite, die ihn brauchen kann, nimmt ihn sich beim
  // Zeichnen (zielNehmen) — hinspringen, hervorheben, und er ist verbraucht.
  S._ziel = { art: String(ziel.art), id: Number(ziel.id) || null, datum: ziel.datum || null };
}
// Den Merker abholen, wenn er zu dieser Seite passt (sonst bleibt er liegen)
function zielNehmen(...arten) {
  const z = S._ziel;
  if (!z || !arten.includes(z.art)) return null;
  S._ziel = null;
  return z;
}
// Vom Service Worker (sw-register.js) und beim Start aus ?meldung= (app-8). Nicht angemeldet: Das Ziel
// überlebt die Anmeldung (S._nachAnmeldung) — vorher sprang die App danach auf die Willkommensseite.
function meldungAnsteuern(hash, ziel) {
  zielVormerken(ziel);
  if (!S.token) { S._nachAnmeldung = hash; return; }
  if (window.location.hash.slice(1) === hash) { render(); return; }   // schon dort: neu zeichnen, hervorheben
  window.location.hash = hash;
}
// Ein Element hinscrollen und kurz hervorheben (derselbe Rahmen wie bei den Sprüngen der Willkommensseite).
function hervorheben(el) {
  if (!el) return;
  const huelle = el.closest('details');
  if (huelle && !huelle.open) huelle.open = true;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('ziel-hervor');
  setTimeout(() => el.classList.remove('ziel-hervor'), 2500);
}

// --- Router ---
function navigate(hash) {
  // Steht das Entfernen eines Dialog-Schritts noch aus (R28), erst danach — sonst machte es den Sprung rückgängig
  _nachEigenemZurueck(() => { window.location.hash = hash; });
}

function getRoute() {
  return window.location.hash.slice(1) || '/start';
}

// --- Neu zeichnen nur auf der eigenen Seite (R23) -------------------------------------------------
// Ein Knopf, der nach dem Speichern seine Seite neu zeichnet (`await api(…); renderDocuments();`),
// überschrieb die inzwischen geöffnete Seite, wenn man währenddessen woanders hingegangen war: Adresse
// und Menü „Mein Konto", zu sehen die Dokumente (gemessen am 25.09.2026). Dasselbe Bild wie R5, nur ist
// der Aufruf hier frisch, nicht veraltet — seiteLaden() hilft nicht. Statt rund sechzig solcher Stellen
// einzeln zu hüten, wacht die Seite selbst: Der Router merkt sich, für welche Adresse er sie geöffnet
// hat. Ruft sie später jemand anderes auf (ein Knopf, eine Live-Meldung), zeichnet sie nur, solange diese
// Adresse noch gilt — sonst lässt sie die neue Seite in Ruhe. Auch künftige Knöpfe sind damit erfasst.
// Teil-Zeichner, die in die ganze Seite schreiben, gehören zu ihrer Seite.
// Jede Seite, die seiteWaehlen() aufruft, MUSS in SEITEN stehen — tests/neuzeichnen-ui.js prüft das.
const SEITEN = ['renderStart', 'renderHeute', 'renderKinder', 'renderKind', 'renderFamilien', 'renderKalender', 'renderAbwesenheit',
  'renderNachrichten', 'renderFaden', 'renderVorrat', 'renderTagesnotizen', 'renderNachweis', 'renderBulletin', 'renderBulletinForm',
  'renderNotizen', 'renderNotizEditor', 'renderDocuments', 'renderKontakte', 'renderTeam', 'renderKonto', 'renderSettings', 'renderAudit',
  'renderPapierkorb'];
const SEITEN_TEILE = {};
let _imRouter = false;
const _geoeffnetFuer = {};
function seitenWachenEinrichten() {
  const alle = [...SEITEN.map(n => [n, n]), ...Object.entries(SEITEN_TEILE)];
  for (const [name, seite] of alle) {
    const fn = window[name];
    if (typeof fn !== 'function' || fn._seitenWache) continue;
    const wache = function (...args) {
      if (_imRouter) { if (name === seite) _geoeffnetFuer[seite] = getRoute(); }
      else if (!S.token || _geoeffnetFuer[seite] !== getRoute()) return undefined;   // man ist woanders
      return fn.apply(this, args);
    };
    wache._seitenWache = true;
    window[name] = wache;
  }
}

// --- Render Engine ---
const $app = () => document.getElementById('app');

// ================================================================
// Suchfeld fuer Listen (B6)
// ================================================================
// Werkzeuge, Mitarbeiter, Dokumente, Bestellungen und der Papierkorb hatten keine Suche —
// man scrollte. Der Papierkorb waechst wegen der Revisionssicherheit sogar dauerhaft.
// Gefiltert wird IM BROWSER: die Listen sind ohnehin schon vollstaendig geladen, eine neue
// Server-Abfrage waere nur Wartezeit. Der Suchbegriff liegt neben der Liste (nicht im DOM),
// damit er einen Neuaufbau ueberlebt — z. B. wenn ein Kollege etwas speichert und das
// Live-Update die Liste neu zeichnet.
const _listenSuche = {};

function sucheBegriff(key) { return (_listenSuche[key] || '').trim().toLowerCase(); }
// Alle eingegebenen Woerter muessen vorkommen (egal in welchem Feld und in welcher Reihenfolge)
// — „bohr gross" findet die grosse Bohrmaschine.
function sucheTrifft(key, ...texte) {
  const q = sucheBegriff(key);
  if (!q) return true;
  const heu = texte.filter(t => t != null && t !== '').join(' ').toLowerCase();
  return q.split(/\s+/).every(w => heu.includes(w));
}
function listenSucheHtml(key, platzhalter) {
  return `<div class="list-search">
    <input type="search" class="form-control list-search-input" id="ls-${esc(key)}"
      placeholder="${esc(platzhalter || 'Suchen …')}" value="${esc(_listenSuche[key] || '')}"
      autocomplete="off" data-kein-entwurf="1" aria-label="${esc(platzhalter || 'Liste durchsuchen')}">
    <span class="list-search-count" id="ls-count-${esc(key)}"></span>
  </div>`;
}
// Gefiltert wird durch AUSBLENDEN einzelner Zeilen, nicht durch Neubauen der Liste.
// Damit bleiben alle bereits verdrahteten Knoepfe funktionsfaehig, das Suchfeld behaelt den
// Fokus, und es entsteht kein neuer Wettlauf mit den Live-Updates.
// Jede durchsuchbare Zeile traegt dafuer ein data-suchtext mit ihren sichtbaren Angaben.
function listenSucheAnwenden(key, containerSel) {
  const c = document.querySelector(containerSel);
  if (!c) return;
  const zeilen = [...c.querySelectorAll('[data-suchtext]')];
  let sichtbar = 0;
  zeilen.forEach(el => {
    const treffer = sucheTrifft(key, el.dataset.suchtext);
    el.style.display = treffer ? '' : 'none';
    if (treffer) sichtbar++;
  });
  sucheAnzahl(key, sichtbar, zeilen.length);
  // Der Hinweis kommt HINTER die Liste, nicht hinein: in einem <tbody> waere ein <div> ungueltiges
  // HTML, und der Browser wuerde es aus der Tabelle heraussortieren.
  const anker = c.closest('table') || c;
  let leer = anker.parentNode && anker.parentNode.querySelector(':scope > .list-search-empty');
  if (sucheBegriff(key) && sichtbar === 0 && zeilen.length) {
    if (!leer && anker.parentNode) {
      leer = document.createElement('div');
      leer.className = 'empty-state list-search-empty';
      anker.parentNode.insertBefore(leer, anker.nextSibling);
    }
    if (leer) {
      leer.textContent = 'Kein Treffer für „' + (_listenSuche[key] || '') + '".';
      leer.style.display = '';
    }
  } else if (leer) leer.style.display = 'none';
}
function bindListenSuche(key, containerSel) {
  const el = document.getElementById('ls-' + key);
  if (!el) return;
  const anwenden = () => { _listenSuche[key] = el.value; listenSucheAnwenden(key, containerSel); };
  el.addEventListener('input', anwenden);
  el.addEventListener('search', anwenden);        // das „x" im Suchfeld
  listenSucheAnwenden(key, containerSel);         // gemerkten Begriff nach einem Neuaufbau anwenden
}
function sucheAnzahl(key, sichtbar, gesamt) {
  const el = document.getElementById('ls-count-' + key);
  if (!el) return;
  el.textContent = sucheBegriff(key) ? `${sichtbar} von ${gesamt}` : '';
}

// ================================================================
// Auswahl mit Suche (Alex, 12.11.2026)
// ================================================================
// Ein langes Projekt-Dropdown heisst: wischen, wischen, wischen. Jetzt tippt man in die Zeile,
// und jeder Buchstabe filtert die Liste weiter — dieselbe Wortregel wie die Listensuche.
//
// Das ALTE <select> bleibt im Formular, nur unsichtbar, und ist weiterhin die einzige Quelle des
// Werts. Alles, was daran haengt — Freitext sperren, Adresse/Kunde uebernehmen, Projektbereich,
// Speichern, Entwurfs-Sicherung, Tests mit page.select — laeuft dadurch unveraendert weiter.
// Damit die Anzeige auch Werte mitbekommt, die Code OHNE Ereignis setzt (Entwurf, Live-Notiz,
// „Freitext leert die Auswahl"), haengt sich der Baustein an value/selectedIndex/disabled
// genau DIESES einen Elements.
//
// opt.freitext:  Freitext-Feld daneben. Dann bietet die Liste „„xyz" als Freitext übernehmen" an.
// opt.suchtext:  value → weiterer durchsuchbarer Text (z. B. Kunde, Adresse)
// opt.nebentext: value → kleiner grauer Zusatz in der Liste (z. B. Kunde)
let _suchAuswahlNr = 0;
function suchAuswahl(sel, opt = {}) {
  if (typeof sel === 'string') sel = document.getElementById(sel);
  if (!sel || sel._suchAuswahl) return;
  const nr = ++_suchAuswahlNr;
  const ft = typeof opt.freitext === 'string' ? document.getElementById(opt.freitext) : opt.freitext;

  const huelle = document.createElement('div');
  huelle.className = 'such-auswahl';
  const feld = document.createElement('input');
  feld.type = 'text';
  feld.className = (sel.className + ' such-auswahl-feld').trim();
  feld.id = (sel.id || 'such-auswahl-' + nr) + '-suche';
  feld.autocomplete = 'off';
  feld.spellcheck = false;
  feld.dataset.keinEntwurf = '1';
  feld.setAttribute('role', 'combobox');
  feld.setAttribute('aria-autocomplete', 'list');
  feld.setAttribute('aria-expanded', 'false');
  const liste = document.createElement('ul');
  liste.className = 'such-auswahl-liste';
  liste.id = feld.id + '-liste';
  liste.setAttribute('role', 'listbox');
  liste.hidden = true;
  feld.setAttribute('aria-controls', liste.id);
  const leeren = document.createElement('button');
  leeren.type = 'button';
  leeren.className = 'such-auswahl-x';
  leeren.innerHTML = '&times;';
  leeren.tabIndex = -1;
  leeren.setAttribute('aria-label', 'Auswahl leeren');
  huelle.append(feld, leeren, liste);
  sel.classList.add('such-auswahl-quelle');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  sel.after(huelle);

  // Beschriftung: <label for> zeigt jetzt auf die Suchzeile, sonst traegt die Zeile den Text selbst
  const lbl = sel.id ? document.querySelector(`label[for="${CSS.escape(sel.id)}"]`) : null;
  if (lbl) lbl.htmlFor = feld.id;
  else {
    const gruppe = sel.closest('.form-group');
    const l = gruppe && gruppe.querySelector('label');
    feld.setAttribute('aria-label', (l ? l.textContent.trim() : (sel.options[0] ? sel.options[0].textContent.replace(/-/g, '').trim() : 'Auswahl')));
  }

  const leerText = () => { const o = [...sel.options].find(x => x.value === ''); return o ? o.textContent.replace(/^-+\s*|\s*-+$/g, '') : ''; };
  let offen = false, getippt = false, aktiv = -1, eintraege = [];

  const anzeigen = () => {
    feld.disabled = sel.disabled;
    const o = sel.options[sel.selectedIndex];
    leeren.hidden = sel.disabled || !sel.value;
    const name = o && o.value !== '' ? o.textContent : '';
    if (offen) {   // offen: nicht unter den Fingern wegschreiben, nur der Platzhalter folgt
      feld.placeholder = name || leerText() || 'Suchen …';
      return;
    }
    feld.value = name;
    feld.placeholder = (leerText() || 'Auswahl') + ' – tippen zum Suchen';
  };

  // Werte, die Code ohne Ereignis setzt, landen trotzdem in der Anzeige
  for (const prop of ['value', 'selectedIndex', 'disabled']) {
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
    Object.defineProperty(sel, prop, {
      configurable: true,
      get() { return d.get.call(this); },
      set(v) { d.set.call(this, v); anzeigen(); },
    });
  }

  const melden = () => {
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const waehlen = (wert) => {
    const vorher = sel.value;
    sel.value = wert;
    schliessen();
    if (sel.value !== vorher) melden();
  };
  const freitextUebernehmen = (text) => {
    if (sel.value !== '') { sel.value = ''; melden(); }
    schliessen();
    ft.disabled = false;
    ft.value = text;
    ft.dispatchEvent(new Event('input', { bubbles: true }));
    ft.focus();
  };

  const zeichnen = () => {
    const q = getippt ? feld.value.trim().toLowerCase() : '';
    const woerter = q ? q.split(/\s+/) : [];
    eintraege = [];
    for (const o of sel.options) {
      if (o.disabled) continue;
      if (woerter.length) {
        if (o.value === '') continue;   // „Kein Projekt"/„Alle" nur ohne Suchbegriff
        const heu = (o.textContent + ' ' + (opt.suchtext ? opt.suchtext(o.value) || '' : '')).toLowerCase();
        if (!woerter.every(w => heu.includes(w))) continue;
      }
      eintraege.push({ wert: o.value, text: o.textContent, neben: opt.nebentext ? opt.nebentext(o.value) : '' });
    }
    const roh = feld.value.trim();
    if (ft && getippt && roh && !eintraege.some(e => e.text.trim().toLowerCase() === q)) {
      eintraege.push({ frei: roh });
    }
    if (aktiv >= eintraege.length) aktiv = eintraege.length - 1;
    if (aktiv < 0 && woerter.length && eintraege.length) aktiv = 0;
    liste.innerHTML = eintraege.length ? eintraege.map((e, i) => e.frei
      ? `<li role="option" id="${liste.id}-${i}" class="such-auswahl-frei${i === aktiv ? ' aktiv' : ''}" data-i="${i}" aria-selected="${i === aktiv}">„${esc(e.frei)}" als Freitext übernehmen</li>`
      : `<li role="option" id="${liste.id}-${i}" class="${e.wert === '' ? 'such-auswahl-leer' : ''}${i === aktiv ? ' aktiv' : ''}${e.wert === sel.value ? ' aktuelle-wahl' : ''}" data-i="${i}" aria-selected="${i === aktiv}">${esc(e.text)}${e.neben ? ` <small>${esc(e.neben)}</small>` : ''}</li>`).join('')
      : '<li class="such-auswahl-nichts" aria-disabled="true">Kein Treffer</li>';
    if (aktiv >= 0) {
      feld.setAttribute('aria-activedescendant', `${liste.id}-${aktiv}`);
      const li = liste.querySelector('.aktiv');
      if (li) li.scrollIntoView({ block: 'nearest' });
    } else feld.removeAttribute('aria-activedescendant');
  };
  // Handy (Alex, 12.11.2026): Die Bildschirmtastatur nimmt die untere Haelfte ein. Beim Antippen
  // rollt die Zeile deshalb direkt unter die Kopfleiste, und die Liste wird nie hoeher als der Platz
  // bis zur Tastatur (visualViewport = der wirklich sichtbare Teil). Beim Aufgehen der Tastatur
  // aendert sich der sichtbare Teil — dann beides noch einmal, sonst schiebt der Browser selbst.
  const istTouch = () => !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  // Steht die Zeile weit unten, ist unter dem Formular zu wenig Seite zum Hochrollen (gemessen:
  // 327 px moeglich, ~650 noetig). Solange die Liste offen ist, haengt deshalb unsichtbarer Platz
  // an der Seite; die Tastatur verkleinert die Seite auf den meisten Handys NICHT, sie liegt nur darueber.
  let platzhalter = null;
  const nachObenRollen = () => {
    if (!platzhalter) {
      platzhalter = document.createElement('div');
      platzhalter.className = 'such-auswahl-platz';
      platzhalter.setAttribute('aria-hidden', 'true');
      platzhalter.style.height = window.innerHeight + 'px';
      document.body.appendChild(platzhalter);
      // Verschwindet das Formular, solange die Liste offen ist (Seitenwechsel, Neuaufbau), meldet
      // Chrome nicht immer ein blur — der Platz darf dann trotzdem nicht stehen bleiben.
      window.addEventListener('hashchange', schliessen, { once: true });
    }
    const kopf = document.querySelector('.header');
    feld.style.scrollMarginTop = (Math.max(0, kopf ? kopf.getBoundingClientRect().bottom : 0) + 12) + 'px';
    feld.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  const platzAnpassen = () => {
    if (!offen) return;
    const vv = window.visualViewport;
    const unten = vv ? vv.offsetTop + vv.height : window.innerHeight;
    const frei = unten - feld.getBoundingClientRect().bottom - 10;
    liste.style.maxHeight = `min(18rem, ${Math.round(Math.max(140, frei))}px)`;
    const li = liste.querySelector('.aktiv');
    if (li) li.scrollIntoView({ block: 'nearest' });
  };
  const sichtGeaendert = (e) => {
    if (!offen) return;
    if (!feld.isConnected) { schliessen(); return; }
    if (e && e.type === 'resize' && istTouch()) nachObenRollen();
    platzAnpassen();
  };
  const sichtBeobachten = (an) => {
    const f = an ? 'addEventListener' : 'removeEventListener';
    if (window.visualViewport) { visualViewport[f]('resize', sichtGeaendert); visualViewport[f]('scroll', sichtGeaendert); }
    window[f]('scroll', sichtGeaendert, { passive: true });
  };

  const oeffnen = () => {
    if (offen || sel.disabled) return;
    offen = true; getippt = false;
    if (istTouch()) nachObenRollen();
    // Zeile leeren, die bisherige Wahl steht grau als Platzhalter: So filtert der erste
    // Buchstabe sofort, statt hinten an den alten Namen angehaengt zu werden.
    feld.value = '';
    anzeigen();
    aktiv = [...sel.options].filter(o => !o.disabled).findIndex(o => o.value === sel.value);
    zeichnen();
    liste.hidden = false;
    feld.setAttribute('aria-expanded', 'true');
    platzAnpassen();
    sichtBeobachten(true);
  };
  function schliessen() {
    if (!offen) { anzeigen(); return; }
    offen = false; getippt = false; aktiv = -1;
    sichtBeobachten(false);
    if (platzhalter) { platzhalter.remove(); platzhalter = null; window.removeEventListener('hashchange', schliessen); }
    liste.hidden = true;
    feld.setAttribute('aria-expanded', 'false');
    feld.removeAttribute('aria-activedescendant');
    anzeigen();
  }
  const nehmen = (i) => {
    const e = eintraege[i];
    if (!e) return;
    if (e.frei) freitextUebernehmen(e.frei); else waehlen(e.wert);
  };

  feld.addEventListener('focus', oeffnen);
  feld.addEventListener('click', oeffnen);
  feld.addEventListener('input', () => {
    if (!offen) { const t = feld.value; oeffnen(); feld.value = t; }
    getippt = true; aktiv = -1;
    zeichnen();
  });
  // Weggeklickt ohne Wahl: die bisherige Auswahl bleibt — nichts geht versehentlich verloren
  feld.addEventListener('blur', schliessen);
  feld.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!offen) { oeffnen(); return; }
      if (!eintraege.length) return;
      aktiv = e.key === 'ArrowDown' ? Math.min(aktiv + 1, eintraege.length - 1) : Math.max(aktiv - 1, 0);
      zeichnen();
    } else if (e.key === 'Enter') {
      e.preventDefault();   // nie das Formular abschicken
      if (!offen) oeffnen(); else if (aktiv >= 0) nehmen(aktiv);
    } else if (e.key === 'Escape' && offen) {
      e.stopPropagation();  // nur die Liste schliessen, nicht den Dialog drumherum
      schliessen();
    }
  });
  // mousedown abfangen: sonst verliert die Zeile den Fokus, bevor der Klick ankommt
  liste.addEventListener('mousedown', (e) => e.preventDefault());
  liste.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) nehmen(Number(li.dataset.i));
  });
  leeren.addEventListener('mousedown', (e) => e.preventDefault());
  leeren.addEventListener('click', () => { waehlen(''); });
  sel.addEventListener('change', anzeigen);

  sel._suchAuswahl = { schliessen, feld };
  anzeigen();
}

// ================================================================
// Entwurfs-Sicherung fuer Formulare (B4)
// ================================================================
// Warum ueberhaupt: Kommt waehrend des Ausfuellens ein Anruf, geht die App in den Hintergrund.
// Hat das Handy zu wenig Speicher, BEENDET das Betriebssystem sie — ohne Vorwarnung und ohne
// Gelegenheit fuer eine Rueckfrage ('beforeunload' feuert auf Mobilgeraeten dabei nicht).
// Der einzige verlaessliche Zeitpunkt ist 'visibilitychange' → hidden: der feuert bei Anruf,
// Home-Taste und Bildschirm-Aus. Genau dort (und nebenbei beim Tippen) sichern wir.
const ENTWURF_PRAEFIX = 'entwurf:';
const ENTWURF_MAX_ALTER_MS = 24 * 60 * 60 * 1000;   // aeltere Entwuerfe nicht mehr anbieten
const ENTWURF_SPEICHER_MS = 400;                    // Tippen entschaerfen
let _entwuerfe = [];                                // gerade offene Formulare

function _entwurfSchluessel(name) {
  return ENTWURF_PRAEFIX + ((S.user && S.user.id) || 'anon') + ':' + name;
}
// Nur echte Eingabefelder mit stabiler Kennung. Dateien und Passwoerter bleiben aussen vor:
// Dateien lassen sich ohnehin nicht wiederherstellen, Passwoerter haben in localStorage nichts verloren.
function _entwurfFelder(container) {
  return [...container.querySelectorAll('input, textarea, select')]
    .filter(el => (el.id || el.name) && el.type !== 'file' && el.type !== 'password' && !el.dataset.keinEntwurf);
}
function _entwurfLesen(container) {
  const daten = {};
  _entwurfFelder(container).forEach(el => {
    const k = el.id || el.name;
    if (el.type === 'checkbox' || el.type === 'radio') daten[k] = el.checked;
    else if (el.multiple) daten[k] = [...el.selectedOptions].map(o => o.value);
    else daten[k] = el.value;
  });
  return daten;
}
// Reihenfolge ist hier entscheidend:
//   1. Auswahlfelder/Haken setzen und ihre Aenderung melden — an ihnen haengt das Ein-/Ausblenden
//      abhaengiger Bloecke (Regie-Empfaenger, Freitextfeld) UND Automatik, die andere Felder
//      ueberschreibt: die Projekt-Auswahl traegt z. B. Adresse, Kunde und Notiz des Projekts ein.
//   2. ERST DANACH die uebrigen Felder schreiben. Andersherum wuerde genau diese Automatik das
//      gerade Wiederhergestellte wieder zerstoeren.
// Bei Text-/Datums-/Zeitfeldern wird bewusst KEIN 'change' gemeldet — daran haengt u. a. der
// Startzeit-Vorschlag, der die wiederhergestellte Uhrzeit ueberschreiben wuerde.
function _entwurfSchreiben(container, daten) {
  const istAuswahl = el => el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'radio';
  const setzen = el => {
    const k = el.id || el.name;
    if (!(k in daten)) return;
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!daten[k];
    else if (el.multiple) [...el.options].forEach(o => { o.selected = (daten[k] || []).includes(o.value); });
    else el.value = daten[k];
  };
  const felder = _entwurfFelder(container);
  felder.filter(istAuswahl).forEach(el => { setzen(el); el.dispatchEvent(new Event('change', { bubbles: true })); });
  felder.filter(el => !istAuswahl(el)).forEach(el => {
    setzen(el);
    if (el.disabled) return;
    el.dispatchEvent(new Event('input', { bubbles: true }));   // Anzeigen wie „netto Stunden" nachziehen
  });
}
function entwurfLoeschen(name) {
  try { localStorage.removeItem(_entwurfSchluessel(name)); } catch (_) {}
  _entwuerfe = _entwuerfe.filter(e => e.name !== name);
}
function entwurfAllesLoeschen() {   // beim Abmelden: auf geteilten Geraeten darf nichts stehen bleiben
  try {
    Object.keys(localStorage).filter(k => k.startsWith(ENTWURF_PRAEFIX)).forEach(k => localStorage.removeItem(k));
  } catch (_) {}
  _entwuerfe = [];
}
// ── Abgelaufene Sitzung (R1) ──
// Laeuft nur die Sitzung ab, meldet sich gleich DERSELBE Mensch wieder an (gemessen: 197 von 218
// Faellen binnen 3 Minuten). Seine ungespeicherten Eingaben gehoeren ihm und bleiben liegen —
// die Schluessel tragen ohnehin seine Nutzer-ID (_entwurfSchluessel), ein anderer bekommt sie nie
// angeboten. Sichern MUSS vor dem Leeren von S.user passieren, sonst landen sie unter 'anon'.
// Rueckgabe: Anzahl gesicherter Formulare.
function entwuerfeFuerNeuanmeldungSichern() {
  const n = entwuerfeSichern();
  _entwuerfe = [];   // die Formulare verschwinden gleich; danach nichts mehr (unter 'anon') sichern
  return n;
}
// Meldet sich auf dem Geraet ein ANDERER an, haben die Entwuerfe des Vorgaengers hier nichts mehr
// verloren (geteilte Geraete: Kunde, Adresse, Notiz). Die eigenen bleiben.
function entwuerfeFremderLoeschen(userId) {
  const eigen = ENTWURF_PRAEFIX + userId + ':';
  try {
    Object.keys(localStorage)
      .filter(k => k.startsWith(ENTWURF_PRAEFIX) && !k.startsWith(eigen))
      .forEach(k => localStorage.removeItem(k));
  } catch (_) {}
}
// Wohin nach der Neuanmeldung? Dorthin, wo man war — dort bietet das Formular den Entwurf an.
const RUECKKEHR_KEY = 'nach_anmeldung';
function rueckkehrMerken(userId, route) {
  if (!userId || !route || route === '/login' || route === '/impressum' || route === '/datenschutz') return;
  try { localStorage.setItem(RUECKKEHR_KEY, JSON.stringify({ uid: userId, route, t: Date.now() })); } catch (_) {}
}
function rueckkehrVergessen() { try { localStorage.removeItem(RUECKKEHR_KEY); } catch (_) {} }
// Liefert die gemerkte Seite nur fuer DENSELBEN Nutzer und nur, solange sie frisch ist. Einmalig.
function rueckkehrZiel(userId) {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(RUECKKEHR_KEY) || 'null'); } catch (_) {}
  rueckkehrVergessen();
  if (!d || Number(d.uid) !== Number(userId) || !d.route || !String(d.route).startsWith('/')) return null;
  if (Date.now() - (d.t || 0) > ENTWURF_MAX_ALTER_MS) return null;
  return d.route;
}

function _entwurfAufraeumen() {     // abgelaufene Entwuerfe stillschweigend entsorgen
  try {
    Object.keys(localStorage).filter(k => k.startsWith(ENTWURF_PRAEFIX)).forEach(k => {
      let d = null;
      try { d = JSON.parse(localStorage.getItem(k)); } catch (_) {}
      if (!d || !d.t || Date.now() - d.t > ENTWURF_MAX_ALTER_MS) localStorage.removeItem(k);
    });
  } catch (_) {}
}
// Speichert alle offenen Formulare, deren Inhalt sich seit dem Oeffnen geaendert hat.
// Rueckgabe: Anzahl gesicherter Entwuerfe (fuer den Hinweis beim Verlassen).
function entwuerfeSichern() {
  let n = 0;
  _entwuerfe = _entwuerfe.filter(e => document.contains(e.container));   // geschlossene Formulare raus
  _entwuerfe.forEach(e => {
    const jetzt = JSON.stringify(e.lesen());
    if (jetzt === e.ausgangswert) return;   // unveraendert → kein Entwurf
    try {
      localStorage.setItem(_entwurfSchluessel(e.name), JSON.stringify({ t: Date.now(), ...JSON.parse(jetzt) }));
      n++;
    } catch (_) { /* Speicher voll: lieber nichts sichern als abstuerzen */ }
  });
  return n;
}

// opt.zusatzLesen/zusatzSchreiben: fuer Zustand, der NICHT in Eingabefeldern mit Kennung steht.
// Beispiel Planung: die ausgewaehlten Tage liegen in einer JS-Liste, ihre Zeilen haben nur
// data-idx. Ohne diesen Haken wuerde ein Entwurf die Mehrtages-Auswahl verlieren.
function initDraftKeeper(container, name, opt) {
  if (!container) return;
  opt = opt || {};
  _entwurfAufraeumen();
  const lesen = () => ({ f: _entwurfLesen(container), z: opt.zusatzLesen ? opt.zusatzLesen() : null });
  const ausgangswert = JSON.stringify(lesen());
  _entwuerfe = _entwuerfe.filter(e => e.name !== name && document.contains(e.container));
  _entwuerfe.push({ container, name, ausgangswert, lesen, opt });

  let timer = null;
  container.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(entwuerfeSichern, ENTWURF_SPEICHER_MS); });
  container.addEventListener('change', () => { clearTimeout(timer); timer = setTimeout(entwuerfeSichern, ENTWURF_SPEICHER_MS); });

  // Liegt ein Entwurf vor, der sich vom gerade geladenen Stand unterscheidet? Dann anbieten —
  // nicht stillschweigend einsetzen, sonst stehen ploetzlich Werte da, die man nicht getippt hat.
  let gespeichert = null;
  try { gespeichert = JSON.parse(localStorage.getItem(_entwurfSchluessel(name)) || 'null'); } catch (_) {}
  if (!gespeichert || !gespeichert.f) return;
  if (Date.now() - (gespeichert.t || 0) > ENTWURF_MAX_ALTER_MS) { entwurfLoeschen(name); return; }
  if (JSON.stringify({ f: gespeichert.f, z: gespeichert.z || null }) === ausgangswert) { entwurfLoeschen(name); return; }

  const zeit = new Date(gespeichert.t);
  const heute = zeit.toDateString() === new Date().toDateString();
  const wann = (heute ? '' : zeit.toLocaleDateString('de-DE') + ', ')
    + zeit.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const leiste = document.createElement('div');
  leiste.className = 'draft-bar';
  leiste.innerHTML = `<span>Nicht gespeicherter Entwurf von ${esc(wann)} gefunden.</span>
    <span class="draft-bar-actions">
      <button type="button" class="btn btn-sm btn-primary" id="entwurf-uebernehmen">Wiederherstellen</button>
      <button type="button" class="btn btn-sm btn-outline" id="entwurf-verwerfen">Verwerfen</button>
    </span>`;
  container.insertBefore(leiste, container.firstChild);
  leiste.querySelector('#entwurf-uebernehmen').addEventListener('click', () => {
    // Zusatz-Zustand ZUERST (er baut z. B. die Tageszeilen neu auf), dann die Felder.
    if (opt.zusatzSchreiben && gespeichert.z) opt.zusatzSchreiben(gespeichert.z);
    _entwurfSchreiben(container, gespeichert.f);
    leiste.remove();
    toast('Entwurf wiederhergestellt', 'success');
  });
  leiste.querySelector('#entwurf-verwerfen').addEventListener('click', () => {
    entwurfLoeschen(name);
    leiste.remove();
    // Formular bleibt registriert, damit ab jetzt neu Getipptes wieder gesichert wird.
    _entwuerfe.push({ container, name, ausgangswert, lesen, opt });
  });
}

// App geht in den Hintergrund (Anruf, Home-Taste, Bildschirm aus) → der verlaessliche Moment.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') entwuerfeSichern(); });
window.addEventListener('pagehide', entwuerfeSichern);
// Seitenwechsel: sichern und kurz Bescheid geben. Dieser Listener wird VOR dem render()-Listener
// in app-8 angemeldet (Datei laedt frueher) und laeuft daher noch am alten Formular.
window.addEventListener('hashchange', () => {
  if (entwuerfeSichern() === 0) return;
  // Der Hinweis ist die unwichtigste Meldung der App — er darf NIE eine andere ueberdecken.
  // Beispiel: ein inzwischen geloeschter Aushang meldet „existiert nicht mehr" und springt
  // zurueck; dabei feuert ein zweites hashchange. Ohne diese Sperre haette der Entwurfs-Hinweis
  // die Erklaerung ueberschrieben und der Nutzer haette nie erfahren, warum er wieder in der
  // Liste steht. Es gibt nur EIN Meldungsfeld, jede Meldung ersetzt die vorherige.
  if (Date.now() - _letzteMeldung < 3000) return;
  toast('Entwurf gesichert', 'success');
});

function render() {
  // Jeder Seitenwechsel macht alle noch laufenden Ladevorgänge ungültig — auch wenn die neue Seite
  // selbst nichts lädt (R5, s. seiteLaden).
  renderToken();
  // Die Sprechblase haengt an document.body, nicht an .main — ein Seitenwechsel raeumt sie also
  // NICHT mit weg. Sichtbar geworden auf einem Bildschirmfoto: Der Tooltip eines Planungseintrags
  // stand noch auf der Willkommensseite. Normalerweise nimmt ihn `mouseleave`, aber nach dem
  // Wechsel gibt es das Element, an dem der Zeiger haengt, gar nicht mehr — es feuert nie.
  hideTooltip();
  // Eine offene Notiz (gemeinsame Bearbeitung) endet mit jedem Seitenwechsel — auch zurück in die
  // Übersicht oder beim Abmelden. Ist es dieselbe Notiz, baut ihre Seite die Sitzung gleich neu auf.
  if (typeof notizSitzungVerlassen === 'function') notizSitzungVerlassen();
  // Dialoge hängen an <body> und blieben sonst über der neuen Seite stehen (R28). Entwürfe sind schon
  // gesichert (hashchange-Wächter oben).
  dialogeAlleSchliessen();
  // Was jetzt aufgerufen wird, öffnet der Router — die Seite merkt sich ihre Adresse (R23)
  _imRouter = true;
  try { seiteWaehlen(); } finally { _imRouter = false; }
}

// Welche Seite gehört zu welcher Adresse. Jede hier aufgerufene Seite MUSS in SEITEN stehen (R23).
function seiteWaehlen() {
  const r0 = getRoute();
  // Rechtsseiten sind bewusst OHNE Login erreichbar (Impressumspflicht) → vor dem Auth-Guard behandeln.
  if (r0 === '/impressum' || r0 === '/datenschutz') { renderLegal(r0.slice(1)); return; }
  S._lastRoute = r0; // letzte „echte" Seite merken → „Zurück" aus Impressum/Datenschutz kehrt dorthin zurück
  if (!S.token || !S.user) { renderLogin(); return; }
  const route = getRoute();
  // Einrichtungs-Zwang: Ist er faellig, geht nur „Mein Konto". Das ist Bequemlichkeit, keine
  // Sicherheit — die verlaesslich sperrende Pruefung sitzt serverseitig in middleware/auth.js.
  if (S.zweiFaktor && S.zweiFaktor.einrichtung_noetig && route !== '/konto') { renderKonto(); return; }
  if (route === '/konto') { renderKonto(); return; }
  const teil = route.split('/');   // '/kinder/7' → ['', 'kinder', '7']
  // Seiten des Teams: Eltern, die eine solche Adresse aufrufen (altes Lesezeichen, geteilter Link), landen auf
  // der Startseite. Das ist Bequemlichkeit — die Sperre selbst sitzt auf dem Server.
  const nurTeam = ['heute', 'familien', 'notes', 'team', 'settings', 'audit', 'papierkorb'];
  if (nurTeam.includes(teil[1]) && !istTeam()) { renderStart(); return; }
  // Dasselbe für Bezugspersonen: Seiten, für die ihnen der Haken fehlt, gibt es für sie nicht.
  const brauchtRecht = { kalender: 'kalender', bulletin: 'aushang', documents: 'aushang', abwesenheit: 'melden', nachrichten: 'nachrichten',
    tagesnotizen: 'tagesnotiz', nachweis: 'tagesnotiz' };
  if (istEltern() && ((brauchtRecht[teil[1]] && !fRecht(brauchtRecht[teil[1]])) || (teil[1] === 'vorrat' && !istElternteil()))) { renderStart(); return; }
  if (route === '/start') renderStart();
  else if (teil[1] === 'heute') renderHeute(teil[2]);
  else if (route === '/kinder') renderKinder();
  else if (teil[1] === 'kinder') renderKind(teil[2]);
  else if (route === '/familien') renderFamilien();
  else if (route === '/kalender') renderKalender();
  else if (route === '/abwesenheit') renderAbwesenheit();
  else if (route === '/nachrichten') renderNachrichten();
  else if (teil[1] === 'nachrichten') renderFaden(teil[2]);
  else if (route === '/vorrat') renderVorrat();
  else if (route === '/tagesnotizen') renderTagesnotizen();
  else if (route === '/nachweis') renderNachweis();
  else if (route === '/bulletin') renderBulletin();
  else if (route === '/bulletin/new') renderBulletinForm();
  else if (route.startsWith('/bulletin/edit/')) renderBulletinForm(teil[3]);
  else if (route === '/notes') renderNotizen();
  else if (teil[1] === 'notes') renderNotizEditor(teil[2]);
  else if (route === '/documents' || teil[1] === 'documents') renderDocuments();
  else if (route === '/kontakte') renderKontakte();
  else if (route === '/team') renderTeam();
  else if (route === '/settings') renderSettings();
  else if (route === '/audit') renderAudit();
  else if (route === '/papierkorb') renderPapierkorb();
  else renderStart();
}


// ── Persönliche Erinnerungen — gemeinsame Bausteine (Meldungen 01.10., Notizen 02.10.2026) ─────────────────
// Der Server (erinnerungen.js) schickt nur die EIGENEN Erinnerungen. Was eine Erinnerung im jeweiligen Fall
// bedeutet (ruht, verfallen, warum), sagt die Seite selbst (standText) — Zeitangabe, Liste und Formular sind
// für alle gleich.

// „Di 27.10.2026, 07:00" aus der Ortszeit 'JJJJ-MM-TT HH:MM' (so speichert der Server)
function erinnerungZeit(um) {
  const t = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})$/.exec(String(um || ''));
  if (!t) return String(um || '');
  const wt = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(`${t[1]}-${t[2]}-${t[3]}T12:00:00Z`).getUTCDay()];
  return `${wt} ${t[3]}.${t[2]}.${t[1]}, ${t[4]}`;
}

// Die Liste „Meine Erinnerungen": je Eintrag Zeit, Stand, Knöpfe und Hinweis. opts.standText(e) liefert den
// Stand als fertiges HTML ('' = nichts dazuschreiben), opts.ruht färbt wartende als ruhend, opts.darfAendern
// zeigt „Ändern"/„Neues Datum" (löschen geht immer).
function erinnerungEintraegeHtml(liste, opts) {
  if (!liste || !liste.length) return '';
  return `<ul class="erinnerung-liste">${liste.map(e => {
    const stand = opts.standText(e);
    return `
      <li class="erinnerung-eintrag erinnerung-${e.stand}${e.stand === 'wartet' && opts.ruht ? ' erinnerung-ruht' : ''}" data-eid="${e.id}">
        <span class="erinnerung-zeit">${esc(erinnerungZeit(e.um))}</span>${stand ? ` <span class="erinnerung-stand">${stand}</span>` : ''}
        <span class="erinnerung-knoepfe">
          ${opts.darfAendern ? `<button class="btn btn-xs btn-outline" data-e="aendern">${e.stand === 'wartet' ? 'Ändern' : 'Neues Datum'}</button>` : ''}
          <button class="btn btn-xs btn-outline" data-e="loeschen" aria-label="Erinnerung vom ${esc(erinnerungZeit(e.um))} löschen">Löschen</button>
        </span>
        ${e.hinweis ? `<span class="erinnerung-hinweis">${esc(e.hinweis)}</span>` : ''}
      </li>`; }).join('')}</ul>`;
}

// Formular: Datum (mit „morgen / in 1 Woche / in 4 Wochen"), Uhrzeit (Beginn der Betreuung), Hinweis.
// opts: { e (zum Ändern), kontext, erklaerung, platzhalter, senden(body) → api-Ergebnis mit `erinnerungen` }.
// Liefert die neue Liste der eigenen Erinnerungen — oder null (abgebrochen).
function erinnerungFormular(opts) {
  const e = opts.e || null;
  return new Promise((fertig) => {
    const tag = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return formatDateISO(d); };
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay dialog-modal erinnerung-form';
    overlay.innerHTML = `
      <div class="modal" style="max-width:440px">
        <div class="modal-header"><h3>${e ? 'Erinnerung ändern' : '🔔 Erinnern'}</h3></div>
        <div class="modal-body erinnerung-formular">
          ${opts.kontext ? `<p class="erinnerung-kontext">${esc(opts.kontext)}</p>` : ''}
          <label>Am <input id="ef-datum" type="date" class="form-control" min="${tag(0)}" value="${esc(e ? e.um.slice(0, 10) : tag(1))}"></label>
          <div class="erinnerung-schnell" role="group" aria-label="Schnellauswahl">
            ${[[1, 'morgen'], [7, 'in 1 Woche'], [28, 'in 4 Wochen']].map(([n, t]) => `<button type="button" class="btn btn-xs btn-outline" data-tage="${n}">${t}</button>`).join('')}
          </div>
          <label>Um <input id="ef-uhr" type="time" class="form-control" value="${esc(e ? e.um.slice(11, 16) : (betriebJetzt().betreuung_von || '07:30'))}"></label>
          <label>Hinweis (freiwillig)
            <input id="ef-hinweis" class="form-control" maxlength="200" placeholder="${esc(opts.platzhalter || '')}" value="${esc(e && e.hinweis ? e.hinweis : '')}"></label>
          ${opts.erklaerung ? `<p class="erinnerung-erklaerung">${esc(opts.erklaerung)}</p>` : ''}
          <div id="ef-fehler" class="erinnerung-fehler" style="display:none"></div>
        </div>
        <div class="modal-footer" style="display:flex;gap:0.5rem;justify-content:flex-end;padding:1rem">
          <button class="btn btn-outline" data-act="cancel">Abbrechen</button>
          <button class="btn btn-primary" data-act="ok">${e ? 'Speichern' : 'Erinnern'}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (sel) => overlay.querySelector(sel);
    const schliessen = (liste) => { overlay.remove(); aufraeumen(); fertig(liste || null); };
    const aufraeumen = dialogBarrierefrei(overlay, () => schliessen(null));
    klickDanebenSchliesst(overlay, () => schliessen(null));
    overlay.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); schliessen(null); } });
    $('[data-act="cancel"]').addEventListener('click', () => schliessen(null));
    overlay.querySelectorAll('[data-tage]').forEach(b => b.addEventListener('click', () => { $('#ef-datum').value = tag(Number(b.dataset.tage)); }));
    $('[data-act="ok"]').addEventListener('click', async () => {
      const body = { datum: $('#ef-datum').value, uhrzeit: $('#ef-uhr').value, hinweis: $('#ef-hinweis').value };
      try {
        const r = await opts.senden(body);
        if (r) schliessen(r.erinnerungen);
      } catch (err) { $('#ef-fehler').textContent = err.message; $('#ef-fehler').style.display = ''; }
    });
    $('#ef-datum').focus();
  });
}
