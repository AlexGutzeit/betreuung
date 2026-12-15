// ── „Mein Konto" ───────────────────────────────────────────────────────────────────────────────
// Die persönliche Seite jedes Kontos — für Eltern wie für das Team: Profilbild, Passwort, Zwei-Faktor,
// Benachrichtigungen, was man für die Kontaktliste freigibt, und die eigenen Daten.
//
// Ist die Zwei-Faktor-Einrichtung fällig, ist das hier die EINZIGE erreichbare Seite (Seitenwahl in
// app-1-core.js, serverseitig abgesichert in middleware/auth.js).
async function renderKonto() {
  const faellig = !!(S.zweiFaktor && S.zweiFaktor.einrichtung_noetig);
  $app().innerHTML = layout(`
    <div class="welcome-page">
      <div class="welcome-header"><h1>&#128100; Mein Konto</h1></div>
      ${faellig ? `<div class="warning-box" style="margin-bottom:1rem">
        <strong>Zwei-Faktor-Anmeldung einrichten</strong><br>
        Für deine Rolle ist ein zweiter Faktor vorgeschrieben. Bis du ihn eingerichtet hast, kommst
        du nicht in die App.
      </div>` : ''}
      <div class="welcome-section" id="konto-stammdaten"></div>
      <div class="welcome-section" id="konto-passwort"></div>
      <div class="welcome-section" id="push-card"><div class="loading"><div class="spinner"></div></div></div>
      <div class="welcome-section" id="konto-avatar"></div>
      <div class="welcome-section" id="konto-kontakt"></div>
      <div class="welcome-section" id="konto-geburtstag"></div>
      <div class="welcome-section" id="konto-2fa"><div class="loading"><div class="spinner"></div></div></div>
      <div class="welcome-section" id="konto-geraete" style="display:none"></div>
      <div class="welcome-section" id="konto-sicherheit"></div>
    </div>`, 'konto');
  bindLayout();
  await kontoStammdatenKarte();
  kontoPasswortKarte();
  // Benachrichtigungen: initPushCard() baut die Karte in #push-card (push.js)
  initPushCard();
  await kontoAvatarKarte();
  await kontoKontaktKarte();
  await kontoGeburtstagKarte();
  await kontoZweiFaktorKarte();
  kontoSicherheitKarte();
  // Von der Startseite hierher geschickt („Bitte ändere dein Startpasswort")? Dann die Karte zeigen.
  if (S._kontoZiel) {
    const ziel = document.getElementById(S._kontoZiel);
    S._kontoZiel = null;
    if (ziel) hervorheben(ziel);
  }
}

// Was die App über mich als Konto führt. Ändern kann es nur die Leitung — hier steht es zum Nachsehen.
async function kontoStammdatenKarte() {
  const k = document.getElementById('konto-stammdaten');
  if (!k) return;
  let d;
  try { d = await api('GET', '/api/users/meine-stammdaten'); }
  catch (_) { k.style.display = 'none'; return; }
  if (!d || !k.isConnected) return;   // Seite inzwischen neu gezeichnet — der neue Durchlauf baut die Karte
  const zeile = (bez, wert) => (wert === null || wert === undefined || wert === '') ? ''
    : `<tr><td style="padding:.3rem .75rem .3rem 0; color:var(--text-light); white-space:nowrap; vertical-align:top">${esc(bez)}</td>
           <td style="padding:.3rem 0"><strong>${esc(String(wert))}</strong></td></tr>`;
  k.innerHTML = `
    <h3>&#128203; Meine Daten</h3>
    <table style="border-collapse:collapse">
      ${zeile('Name', d.name)}
      ${zeile('Benutzername', d.username)}
      ${zeile('Rolle', d.rolle)}
      ${(d.verbindungen && d.verbindungen.length)
        ? d.verbindungen.map(v => zeile(v.art === 'eltern' ? 'Eltern in' : 'Bezugsperson bei', `${v.familie}${v.kinder.length ? ' (' + v.kinder.join(', ') + ')' : ''}`)).join('')
        : zeile('Familie', d.familie)}
      ${(d.verbindungen || []).filter(v => v.rechte).map(v => zeile(`Dort darfst du`, v.rechte.length ? v.familie + ': ' + v.rechte.join('; ') : v.familie + ': nur abholen, wenn eingetragen')).join('')}
      ${d.rechte ? zeile('Zusätzliche Rechte', d.rechte.join(', ') || 'keine') : ''}
    </table>
    <p style="color:var(--text-light); font-size:.85rem; margin-bottom:0">
      Stimmt etwas nicht? Sag der Leitung Bescheid — ändern kann es nur sie.</p>`;
}

// „Überall abmelden" und die Datenauskunft — zwei Dinge, die man selten braucht und dann sofort.
function kontoSicherheitKarte() {
  const k = document.getElementById('konto-sicherheit');
  if (!k) return;
  k.innerHTML = `
    <h3>&#128272; Sitzungen und Daten</h3>
    <button class="btn btn-outline btn-sm" id="alle-abmelden">Auf allen Geräten abmelden</button>
    <div style="font-size:.78rem;color:var(--text-light);margin-top:.25rem;margin-bottom:.9rem">
      Beendet jede Anmeldung — auch auf einem verlorenen Handy. Hier bleibst du angemeldet.
      Gemerkte Geräte der Zwei-Faktor-Anmeldung werden dabei ebenfalls zurückgesetzt.
    </div>
    <button class="btn btn-outline btn-sm" id="daten-auskunft">Meine Daten herunterladen</button>
    <div style="font-size:.78rem;color:var(--text-light);margin-top:.25rem">
      Alles, was zu deinem Konto${istEltern() ? ' und zu deinem Kind' : ''} gespeichert ist, als Datei (Auskunft nach Art. 15 DSGVO).
    </div>`;

  document.getElementById('alle-abmelden').addEventListener('click', async () => {
    const weiter = await confirmModal(
      'Auf allen Geräten abmelden?\n\n'
      + 'Jede andere Anmeldung wird sofort ungültig — Handy, Tablet, fremder Rechner. '
      + 'Auf DIESEM Gerät bleibst du angemeldet.');
    if (!weiter) return;
    try {
      const d = await api('POST', '/api/auth/alle-abmelden');
      // Frisches Token übernehmen, sonst würde man sich mit dem eigenen Klick hinauswerfen.
      if (d && d.token) { S.token = d.token; localStorage.setItem('token', d.token); }
      toast('Alle anderen Anmeldungen wurden beendet', 'success');
      await kontoZweiFaktorKarte();
    } catch (err) { toast(err.message, 'error'); }
  });

  document.getElementById('daten-auskunft').addEventListener('click', async () => {
    try {
      // Mit Anmelde-Token holen und als Datei anbieten — ein einfacher Link könnte den Token nicht mitschicken.
      const antwort = await fetch('/api/users/meine-daten', { headers: { Authorization: 'Bearer ' + S.token } });
      if (!antwort.ok) throw new Error('Auskunft nicht möglich');
      dateiHerunterladen(await antwort.blob(), `meine-daten-${(S.user.username || 'konto')}.json`);
      toast('Datei wird heruntergeladen', 'success');
    } catch (err) { toast(err.message || 'Auskunft nicht möglich', 'error'); }
  });
}

// Was ich für die Kontaktliste freigebe. Die Regeln dahinter stehen in routes/kontakte.js; der Text hier
// sagt jedem, WER das Eingetragene sieht — das ist für Eltern und Team verschieden.
async function kontoKontaktKarte() {
  const k = document.getElementById('konto-kontakt');
  if (!k) return;
  let p;
  try { p = await api('GET', '/api/kontakte/mein-profil'); } catch (_) { k.style.display = 'none'; return; }
  if (!p || !k.isConnected) return;
  const eltern = istEltern(), bezug = nurBezugsperson();
  const wem = bezug ? 'auch den Familien zeigen' : (eltern ? 'auch den anderen Familien zeigen' : 'auch den Eltern zeigen');
  k.innerHTML = `
    <h3>&#129309; Meine Kontaktdaten</h3>
    <p class="kollegen-konto-hinweis">${bezug
      ? 'Telefon und E-Mail, die du hier einträgst, sieht <strong>die Betreuung</strong> — so erreicht sie dich, wenn du abholst oder im Notfall. Die Eltern und <strong>andere Familien</strong> sehen sie nur mit deinem Haken.'
      : eltern
      ? 'Telefon und E-Mail, die du hier einträgst, sieht <strong>die Betreuung</strong> — so erreicht sie dich. Ob auch die <strong>anderen Familien</strong> dich in der Kontaktliste finden, entscheidest du mit den Haken. Alles ist freiwillig und jederzeit zurückzunehmen.'
      : 'Du stehst als Teil des Teams in der Kontaktliste. Telefon und E-Mail sieht das <strong>Team</strong> immer; die <strong>Eltern</strong> nur mit Haken.'}</p>
    <div class="error-msg" id="kk-fehler"></div>
    <form id="kontakt-profil-form">
      ${eltern ? `<div class="form-group">
        <label class="kk-haken"><input type="checkbox" id="kk-zeigen"${p.zeigen ? ' checked' : ''}> <strong>Ich möchte in der Kontaktliste stehen</strong> — ${bezug ? 'mit meinem Namen' : 'mit meinem Namen und dem Vornamen meines Kindes'}</label>
      </div>` : ''}
      <div class="form-group">
        <label for="kk-telefon">Telefon</label>
        <input type="tel" class="form-control" id="kk-telefon" maxlength="30" autocomplete="tel" value="${esc(p.telefon)}" placeholder="0171 2345678">
        <label class="kk-haken"><input type="checkbox" id="kk-telefon-zeigen"${p.telefon_zeigen ? ' checked' : ''}${p.telefon ? '' : ' disabled'}> ${wem}</label>
      </div>
      <div class="form-group">
        <label for="kk-email">E-Mail</label>
        <input type="email" class="form-control" id="kk-email" maxlength="120" autocomplete="email" value="${esc(p.email)}" placeholder="name@beispiel.de">
        <label class="kk-haken"><input type="checkbox" id="kk-email-zeigen"${p.email_zeigen ? ' checked' : ''}${p.email ? '' : ' disabled'}> ${wem}</label>
      </div>
      <div class="form-group">
        <label for="kk-info">Ein paar Zeilen über dich (freiwillig)</label>
        <textarea class="form-control" id="kk-info" rows="3" maxlength="1000"
          placeholder="${eltern ? 'z. B. Wir suchen eine Fahrgemeinschaft aus Richtung Bahnhof' : 'z. B. Montag bis Mittwoch da · am besten nach 15 Uhr erreichbar'}">${esc(p.info)}</textarea>
        <div class="kk-zaehler"><span id="kk-zeichen">${p.info.length}</span> / 1000 — steht in der Kontaktliste, sobald etwas drinsteht</div>
      </div>
      <div class="kk-knoepfe">
        <button type="submit" class="btn btn-primary">Speichern</button>
        <a href="#/kontakte" class="btn btn-outline">Zur Kontaktliste &rarr;</a>
      </div>
    </form>`;

  const $k = (id) => document.getElementById(id);
  $k('kk-info').addEventListener('input', () => { $k('kk-zeichen').textContent = $k('kk-info').value.length; });
  // Ein Haken ohne Inhalt ergibt keinen Sinn (der Server räumt es ohnehin gerade)
  for (const [feld, haken] of [['kk-telefon', 'kk-telefon-zeigen'], ['kk-email', 'kk-email-zeigen']]) {
    $k(feld).addEventListener('input', () => {
      const leer = !$k(feld).value.trim();
      $k(haken).disabled = leer;
      if (leer) $k(haken).checked = false;
    });
  }
  $k('kontakt-profil-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $k('kk-fehler').textContent = ''; $k('kk-fehler').style.display = 'none';
    try {
      await api('PUT', '/api/kontakte/mein-profil', {
        zeigen: eltern ? $k('kk-zeigen').checked : false,
        info: $k('kk-info').value, telefon: $k('kk-telefon').value, telefon_zeigen: $k('kk-telefon-zeigen').checked,
        email: $k('kk-email').value, email_zeigen: $k('kk-email-zeigen').checked,
      });
      toast('Gespeichert', 'success');
    } catch (err) {
      $k('kk-fehler').textContent = err.message || 'Konnte nicht gespeichert werden';
      $k('kk-fehler').style.display = 'block';
    }
  });
}


// Der eigene Geburtstag: Tag und Monat, ohne Jahr. Im Kalender für alle steht er nur mit eigenem Haken —
// jeder entscheidet für sich (und die Eltern für ihr Kind: im Steckbrief). Regeln: routes/kontakte.js, routes/termine.js.
async function kontoGeburtstagKarte() {
  const k = document.getElementById('konto-geburtstag');
  if (!k) return;
  let g;
  try { g = await api('GET', '/api/kontakte/mein-geburtstag'); } catch (_) { k.style.display = 'none'; return; }
  if (!g || !k.isConnected) return;
  const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const wahl = (von, bis, gewaehlt, text) => `<option value="">–</option>` + Array.from({ length: bis - von + 1 }, (_, i) => von + i)
    .map(n => `<option value="${n}"${n === gewaehlt ? ' selected' : ''}>${text ? text(n) : n + '.'}</option>`).join('');
  k.innerHTML = `
    <h3>&#127874; Mein Geburtstag</h3>
    <p class="kollegen-konto-hinweis">Freiwillig — und nur Tag und Monat, kein Jahr. Im Kalender und auf der Startseite der anderen steht „${esc(S.user.name)} hat Geburtstag" <strong>nur, wenn du den Haken setzt</strong>.${istElternteil() ? ' Den Geburtstag deines Kindes gibst du in seinem <a href="#/kinder">Steckbrief</a> frei.' : ''}</p>
    <div class="error-msg" id="gb-fehler"></div>
    <form id="geburtstag-form">
      <div class="form-row" style="grid-template-columns:minmax(5rem,7rem) minmax(8rem,12rem)">
        <div class="form-group"><label for="gb-tag">Tag</label><select class="form-control" id="gb-tag">${wahl(1, 31, g.tag)}</select></div>
        <div class="form-group"><label for="gb-monat">Monat</label><select class="form-control" id="gb-monat">${wahl(1, 12, g.monat, (n) => MONATE[n - 1])}</select></div>
      </div>
      <label class="kk-haken"><input type="checkbox" id="gb-zeigen"${g.zeigen ? ' checked' : ''}${g.tag ? '' : ' disabled'}> <strong>Im Kalender für alle zeigen</strong></label>
      <div class="kk-knoepfe"><button type="submit" class="btn btn-primary">Speichern</button></div>
    </form>`;
  const $g = (id) => document.getElementById(id);
  const abgleich = () => { const da = !!($g('gb-tag').value && $g('gb-monat').value); $g('gb-zeigen').disabled = !da; if (!da) $g('gb-zeigen').checked = false; };
  $g('gb-tag').addEventListener('change', abgleich); $g('gb-monat').addEventListener('change', abgleich);
  $g('geburtstag-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $g('gb-fehler').textContent = ''; $g('gb-fehler').style.display = 'none';
    try {
      const r = await api('PUT', '/api/kontakte/mein-geburtstag', { tag: $g('gb-tag').value || null, monat: $g('gb-monat').value || null, zeigen: $g('gb-zeigen').checked });
      toast(!r.tag ? 'Gespeichert — kein Geburtstag hinterlegt.' : (r.zeigen ? 'Gespeichert — dein Geburtstag steht jetzt für alle im Kalender.' : 'Gespeichert — dein Geburtstag ist nicht freigegeben, niemand sieht ihn.'), 'success', 5000);
    } catch (err) {
      $g('gb-fehler').textContent = err.message || 'Konnte nicht gespeichert werden';
      $g('gb-fehler').style.display = 'block';
    }
  });
}

// ================================================================
// Zuschnitt-Fenster fuers Profilbild
// ================================================================
// Vorher hat die App geraten (`sharp` mit `position: attention` — Luminanz, Saettigung,
// Hauttoene; KEINE Gesichtserkennung). Das trifft ein Portrait meistens, aber bei einem
// Gruppenfoto oder jemandem am Bildrand eben nicht, und der Nutzer konnte nichts dagegen tun.
//
// Bedient wird nicht der Rahmen, sondern das BILD: Der Kreis steht fest, das Foto wird darunter
// geschoben und gezoomt. Am Handy ist das die vertraute Geste (schieben, mit zwei Fingern
// aufziehen), und der Rahmen kann nie aus dem Bild laufen.
//
// Gerechnet wird in Bildpunkten des ORIGINALS, nicht in Bildschirmpunkten: `mx`/`my` ist der
// Punkt des Fotos, der in der Mitte des Kreises steht. Damit ist das Ergebnis unabhaengig davon,
// wie gross das Fenster gerade ist — und genau diese Zahlen gehen an den Server.
//
// @param {{datei?: File, url?: string}} quelle
// @returns {Promise<null | {links:number, oben:number, breite:number, hoehe:number, bildBreite:number, bildHoehe:number}>}
function avatarZuschnittDialog(quelle) {
  return new Promise((resolve) => {
    const objektUrl = quelle.datei ? URL.createObjectURL(quelle.datei) : null;
    const quellUrl = objektUrl || quelle.url;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay dialog-modal';
    overlay.innerHTML = `
      <div class="modal zuschnitt-modal">
        <div class="modal-header"><h3>Ausschnitt wählen</h3></div>
        <div class="modal-body">
          <p class="zuschnitt-hinweis">Bild verschieben, mit zwei Fingern oder dem Regler zoomen.
             Was im Kreis steht, wird dein Profilbild.</p>
          <div class="zuschnitt-buehne" id="zs-buehne">
            <img id="zs-bild" alt="" draggable="false">
            <div class="zuschnitt-maske"></div>
          </div>
          <div class="zuschnitt-regler">
            <span aria-hidden="true">&#128269;</span>
            <input type="range" id="zs-zoom" min="100" max="400" value="100" step="1"
                   aria-label="Vergrößerung">
          </div>
          <div class="zuschnitt-vorschau-zeile">
            <span class="zuschnitt-vorschau" id="zs-vorschau-gross" aria-hidden="true"></span>
            <span class="zuschnitt-vorschau klein" id="zs-vorschau-klein" aria-hidden="true"></span>
            <span class="zuschnitt-vorschau-text">So sieht es aus — groß auf dieser Seite,
              klein in Listen und Spalten.</span>
          </div>
        </div>
        <div class="modal-footer" style="display:flex;gap:0.5rem;justify-content:flex-end;padding:1rem">
          <button class="btn btn-outline" data-act="cancel">Abbrechen</button>
          <button class="btn btn-primary" data-act="ok" id="zs-ok" disabled>Übernehmen</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const aufraeumen = dialogBarrierefrei(overlay, () => fertig(null));

    const buehne = overlay.querySelector('#zs-buehne');
    const bild = overlay.querySelector('#zs-bild');
    const regler = overlay.querySelector('#zs-zoom');
    const vorschauGross = overlay.querySelector('#zs-vorschau-gross');
    const vorschauKlein = overlay.querySelector('#zs-vorschau-klein');

    let natB = 0, natH = 0;      // Masse des Fotos, wie der Browser es sieht (EXIF beruecksichtigt)
    let mx = 0, my = 0;          // Punkt des Fotos in der Mitte des Kreises
    let zoom = 1;
    const kante = () => buehne.clientWidth || 1;
    const basis = () => kante() / Math.min(natB, natH);   // Zoom 1 = kuerzere Seite fuellt den Kreis
    const seite = () => kante() / (basis() * zoom);       // Fenstergroesse in Bildpunkten

    function begrenzen() {
      const h = seite() / 2;
      mx = Math.max(h, Math.min(mx, natB - h));
      my = Math.max(h, Math.min(my, natH - h));
    }
    function zeichnen() {
      if (!natB) return;
      begrenzen();
      const s = basis() * zoom;
      bild.style.width = (natB * s) + 'px';
      bild.style.height = (natH * s) + 'px';
      bild.style.left = (kante() / 2 - mx * s) + 'px';
      bild.style.top = (kante() / 2 - my * s) + 'px';
      // Die Vorschauen zeigen denselben Ausschnitt — als Hintergrundbild, damit sie unabhaengig
      // von der Buehnengroesse stimmen.
      for (const [el, px] of [[vorschauGross, 84], [vorschauKlein, 30]]) {
        const f = px / seite();
        el.style.backgroundImage = `url("${quellUrl}")`;
        el.style.backgroundSize = `${natB * f}px ${natH * f}px`;
        el.style.backgroundPosition = `${-(mx - seite() / 2) * f}px ${-(my - seite() / 2) * f}px`;
      }
    }

    bild.onload = () => {
      natB = bild.naturalWidth; natH = bild.naturalHeight;
      mx = natB / 2; my = natH / 2; zoom = 1;
      regler.value = '100';
      overlay.querySelector('#zs-ok').disabled = false;
      zeichnen();
    };
    bild.onerror = () => { fertig(null); toast('Das Bild konnte nicht geladen werden.', 'error'); };
    bild.src = quellUrl;

    // --- Schieben und Zoomen -------------------------------------------------
    const zeiger = new Map();
    let letzteMitte = null, letzterAbstand = 0;
    buehne.addEventListener('pointerdown', (e) => {
      // In try/catch: Bei einem synthetischen Zeiger (Test, Hilfstechnik) kennt der Browser die
      // Kennung nicht und wirft — das darf das Schieben nicht verhindern.
      try { buehne.setPointerCapture(e.pointerId); } catch (_) {}
      zeiger.set(e.pointerId, { x: e.clientX, y: e.clientY });
      letzteMitte = null; letzterAbstand = 0;
      e.preventDefault();
    });
    buehne.addEventListener('pointermove', (e) => {
      if (!zeiger.has(e.pointerId) || !natB) return;
      zeiger.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const punkte = [...zeiger.values()];
      const s = basis() * zoom;
      if (punkte.length === 1) {
        const p = punkte[0];
        if (letzteMitte) { mx -= (p.x - letzteMitte.x) / s; my -= (p.y - letzteMitte.y) / s; }
        letzteMitte = { x: p.x, y: p.y };
      } else {
        // Zwei Finger: Abstand steuert den Zoom, die Mitte zwischen ihnen das Schieben.
        const [a, b] = punkte;
        const abstand = Math.hypot(a.x - b.x, a.y - b.y);
        const mitte = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (letzterAbstand > 0 && abstand > 0) zoomSetzen(zoom * (abstand / letzterAbstand));
        if (letzteMitte) { const s2 = basis() * zoom; mx -= (mitte.x - letzteMitte.x) / s2; my -= (mitte.y - letzteMitte.y) / s2; }
        letzterAbstand = abstand; letzteMitte = mitte;
      }
      zeichnen();
      e.preventDefault();
    });
    const loslassen = (e) => {
      zeiger.delete(e.pointerId);
      if (zeiger.size < 2) letzterAbstand = 0;
      if (zeiger.size === 0) letzteMitte = null;
      else letzteMitte = null;   // beim Wechsel der Fingerzahl neu ansetzen, sonst springt es
    };
    buehne.addEventListener('pointerup', loslassen);
    buehne.addEventListener('pointercancel', loslassen);
    buehne.addEventListener('wheel', (e) => {
      if (!natB) return;
      zoomSetzen(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
      zeichnen();
      e.preventDefault();
    }, { passive: false });

    function zoomSetzen(z) {
      zoom = Math.max(1, Math.min(4, z));
      regler.value = String(Math.round(zoom * 100));
    }
    regler.addEventListener('input', () => { zoomSetzen(Number(regler.value) / 100); zeichnen(); });
    window.addEventListener('resize', zeichnen);

    // --- Schliessen ----------------------------------------------------------
    function fertig(wert) {
      window.removeEventListener('resize', zeichnen);
      document.removeEventListener('keydown', beiTaste);
      overlay.remove(); aufraeumen();
      if (objektUrl) URL.revokeObjectURL(objektUrl);
      resolve(wert);
    }
    const beiTaste = (e) => { if (e.key === 'Escape') fertig(null); };
    document.addEventListener('keydown', beiTaste);
    klickDanebenSchliesst(overlay, () => fertig(null));
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => fertig(null));
    overlay.querySelector('[data-act="ok"]').addEventListener('click', () => {
      if (!natB) return fertig(null);
      begrenzen();
      const sw = seite();
      fertig({
        links: Math.round(mx - sw / 2), oben: Math.round(my - sw / 2),
        breite: Math.round(sw), hoehe: Math.round(sw),
        bildBreite: natB, bildHoehe: natH,
      });
    });
  });
}

async function kontoAvatarKarte() {
  const k = document.getElementById('konto-avatar');
  if (!k) return;
  await avatarStandLaden();
  // Ändert die Leitung ein Recht, während jemand auf „Mein Konto" steht, zeichnet das Laden die Seite ein
  // zweites Mal. Diese Karte wartete noch und suchte dann ihre Knöpfe auf der NEUEN Seite — dort gab es sie
  // noch nicht → Skriptfehler. Deshalb die Prüfung darunter.
  if (!k.isConnected) return;   // Seite inzwischen neu gezeichnet (z. B. Recht geändert) — der neue Durchlauf baut die Karte
  const hatBild = !!(S.avatarStand || {})[S.user.id];
  k.innerHTML = `
    <h3>&#128100; Profilbild</h3>
    <div style="display:flex; gap:1rem; align-items:center; flex-wrap:wrap">
      <span id="avatar-vorschau">${avatarHtml(S.user, 96, 'initialen')}</span>
      <div style="flex:1; min-width:200px">
        <p style="margin:0 0 .5rem">Erscheint neben deinem Namen — oben, im Menükopf, in der Kontaktliste, in den
           Nachrichten und an deinen Aushängen. Du musst keines hochladen: Ohne Bild steht dort ein Kreis mit
           deinen Initialen.</p>
        <input type="file" id="avatar-datei" accept="image/*" style="display:none">
        <div style="display:flex;gap:.5rem;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" id="avatar-waehlen">${hatBild ? 'Anderes Bild wählen' : 'Bild hochladen'}</button>
          ${hatBild ? '<button class="btn btn-outline btn-sm" id="avatar-ausschnitt">Ausschnitt ändern</button>' : ''}
          ${hatBild ? '<button class="btn btn-outline btn-sm" id="avatar-weg">Entfernen</button>' : ''}
        </div>
        <div style="font-size:.78rem;color:var(--text-light);margin-top:.4rem">
          Du wählst selbst, welcher Ausschnitt in den Kreis kommt — und kannst das später jederzeit
          ändern, ohne das Foto noch einmal herauszusuchen. Sehen kann es nur, wer in der App angemeldet ist
          (Team und Eltern) — entfernen kannst du es immer.
        </div>
      </div>
    </div>`;
  // Das Bild in der Vorschau nachladen (falls schon eines da ist).
  avatareLaden(k);

  const datei = document.getElementById('avatar-datei');
  document.getElementById('avatar-waehlen').addEventListener('click', () => datei.click());
  datei.addEventListener('change', async () => {
    if (!datei.files || !datei.files[0]) return;
    const gewaehlt = datei.files[0];
    // Das Feld leeren, sonst loest dieselbe Datei beim naechsten Mal kein `change` aus.
    datei.value = '';
    const rechteck = await avatarZuschnittDialog({ datei: gewaehlt });
    if (!rechteck) return;                    // abgebrochen — nichts hochladen
    const fd = new FormData();
    fd.append('bild', gewaehlt);
    fd.append('zuschnitt', JSON.stringify(rechteck));
    try {
      await api('POST', '/api/avatare', fd, true);
      toast('Profilbild gespeichert', 'success');
      await kontoAvatarKarte();
      kopfzeileAvatarAktualisieren();
    } catch (err) { toast(err.message || 'Hochladen fehlgeschlagen', 'error'); }
  });

  // Ausschnitt aendern, ohne neues Foto: Das Original liegt auf dem Server.
  const ausschnitt = document.getElementById('avatar-ausschnitt');
  if (ausschnitt) ausschnitt.addEventListener('click', async () => {
    let url = null;
    try {
      // Mit Anmelde-Token holen — das Original liegt hinter der Anmeldung, ein blosses <img src>
      // koennte den Token nicht mitschicken.
      const antwort = await fetch('/api/avatare/original', { headers: { Authorization: 'Bearer ' + S.token } });
      if (!antwort.ok) throw new Error('Zu diesem Bild ist kein Original gespeichert. Bitte lade es einmal neu hoch.');
      url = URL.createObjectURL(await antwort.blob());
      const rechteck = await avatarZuschnittDialog({ url });
      if (!rechteck) return;
      await api('POST', '/api/avatare/zuschnitt', { zuschnitt: rechteck });
      toast('Ausschnitt gespeichert', 'success');
      await kontoAvatarKarte();
      kopfzeileAvatarAktualisieren();
    } catch (err) { toast(err.message || 'Ausschnitt konnte nicht geändert werden', 'error'); }
    finally { if (url) URL.revokeObjectURL(url); }
  });
  const weg = document.getElementById('avatar-weg');
  if (weg) weg.addEventListener('click', async () => {
    try {
      await api('DELETE', '/api/avatare');
      toast('Profilbild entfernt', 'success');
      await kontoAvatarKarte();
      kopfzeileAvatarAktualisieren();
    } catch (err) { toast(err.message, 'error'); }
  });
}

// Eigenes Passwort ändern — für jede Rolle. Eltern bekommen ihr erstes Passwort von der Leitung; hier machen
// sie es zu ihrem eigenen (die Startseite bittet so lange darum, siehe routes/start.js, passwort_aendern).
function kontoPasswortKarte() {
  const k = document.getElementById('konto-passwort');
  if (!k) return;
  k.innerHTML = `
    <h3>&#128273; Passwort ändern</h3>
    <div class="error-msg" id="pw-fehler"></div>
    <form id="konto-pw-form">
      <div class="form-group">
        <label>Aktuelles Passwort</label>
        <input type="password" class="form-control" id="pw-alt" autocomplete="current-password" required>
      </div>
      <div class="form-group">
        <label>Neues Passwort</label>
        <input type="password" class="form-control" id="pw-neu" autocomplete="new-password" required>
        <ul class="pw-reqs" id="pw-neu-reqs"></ul>
      </div>
      <div class="form-group">
        <label>Neues Passwort wiederholen</label>
        <input type="password" class="form-control" id="pw-neu2" autocomplete="new-password" required>
      </div>
      <button type="submit" class="btn btn-primary">Passwort ändern</button>
      <div style="font-size:.78rem;color:var(--text-light);margin-top:.4rem">
        Meldet dich auf allen anderen Geräten ab — hier bleibst du angemeldet.
        Gemerkte Geräte der Zwei-Faktor-Anmeldung werden dabei zurückgesetzt.
      </div>
    </form>`;
  // Dieselbe Live-Prüfliste wie im Konten-Dialog — eine Darstellung der Regeln, nicht zwei.
  // Erwartet ELEMENTE, nicht Kennungen (app-1-core.js:915) — hier hatte ich zuerst Kennungen
  // uebergeben, dann waere die Liste stumm geblieben.
  wirePwField(document.getElementById('pw-neu'), document.getElementById('pw-neu-reqs'));
  document.getElementById('konto-pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fehler = document.getElementById('pw-fehler');
    fehler.style.display = 'none';
    const alt = document.getElementById('pw-alt').value;
    const neu = document.getElementById('pw-neu').value;
    const neu2 = document.getElementById('pw-neu2').value;
    if (neu !== neu2) {
      fehler.textContent = 'Die beiden neuen Passwörter stimmen nicht überein';
      fehler.style.display = 'block';
      return;
    }
    try {
      const d = await api('PUT', '/api/auth/password', { aktuell: alt, neu });
      // Der Wechsel beendet ALLE Anmeldungen, auch die hiesige — der Server gibt dafuer ein frisches
      // Token mit. Ohne es zu uebernehmen, floege man beim naechsten Klick selbst hinaus.
      if (d && d.token) { S.token = d.token; localStorage.setItem('token', d.token); }
      toast('Passwort geändert — auf allen anderen Geräten wurdest du abgemeldet', 'success');
      if (S.user) { S.user.passwort_selbst = 1; try { localStorage.setItem('user', JSON.stringify(S.user)); } catch (_) {} }
      document.getElementById('konto-pw-form').reset();
      const reqs = document.getElementById('pw-neu-reqs'); if (reqs) reqs.innerHTML = '';
      await kontoZweiFaktorKarte();   // die gemerkten Geraete sind weg
    } catch (err) {
      fehler.textContent = err.message;
      fehler.style.display = 'block';
    }
  });
}

// Anmerkung zu den Kennungen: Sie heissen `zfa-…` und nicht `2fa-…`. Eine CSS-Kennung darf nicht
// mit einer Ziffer beginnen — `getElementById` verzeiht das zwar, aber `querySelector('#2fa-start')`
// wirft einen Syntaxfehler, und eine CSS-Regel griffe nie. Im Oberflaechen-Test ist genau das
// aufgeschlagen.
//
// Drei Zustaende, die man auseinanderhalten muss:
//   nichts eingerichtet → „Einrichten"
//   stillgelegt         → „Wieder aktivieren" (die App kennt den Schluessel noch!)
//   aktiv               → ggf. „Abschalten" + „Neuen Schluessel erzeugen"
async function kontoZweiFaktorKarte() {
  const k = document.getElementById('konto-2fa');
  if (!k) return;
  let z;
  try { z = (await api('GET', '/api/auth/2fa/status')).zwei_faktor; }
  catch (_) { k.innerHTML = '<h3>&#128274; Zwei-Faktor-Anmeldung</h3><p>Zustand nicht abrufbar.</p>'; return; }
  if (!k.isConnected) return;   // Seite inzwischen neu gezeichnet (z. B. Recht geändert) — der neue Durchlauf baut die Karte
  S.zweiFaktor = z;

  if (z.notabschaltung) {
    k.innerHTML = `<h3>&#128274; Zwei-Faktor-Anmeldung</h3>
      <div class="warning-box">Die Zwei-Faktor-Anmeldung ist serverweit per Notfall-Schalter
      abgeschaltet. Es wird derzeit kein Code verlangt.</div>`;
    return;
  }

  const kopf = '<h3>&#128274; Zwei-Faktor-Anmeldung</h3>';
  const neuerSchluesselKnopf = `
    <hr style="margin:1rem 0; border:none; border-top:1px solid var(--border)">
    <button class="btn btn-outline btn-sm" id="zfa-neu">&#127922; Neuen Schlüssel erzeugen</button>
    <div style="font-size:.78rem;color:var(--text-light);margin-top:.25rem">
      Für ein neues Handy. Der bisherige Schlüssel gilt so lange weiter, bis der neue bestätigt ist.
    </div>`;

  if (z.eingerichtet) {
    // Wie oft ein Code verlangt wird, darf jeder selbst bestimmen (Alex, 23.08.2026). Gibt die Leitung
    // für die Rolle etwas vor, ist das das MINIMUM: strenger geht, milder nicht (Alex, 03.10.2026). Die
    // Auswahl kommt vom Server (modi_auswahl) und enthält dann nur die erlaubten Stufen.
    const auswahlWert = (z.modi_auswahl || []).some(m => m.wert === z.eigen_modus) ? z.eigen_modus : z.wirksam;
    const intervallHtml = z.eigen_modus_waehlbar ? `
      <hr style="margin:1rem 0; border:none; border-top:1px solid var(--border)">
      <div class="error-msg" id="zfa-intervall-fehler"></div>
      <form id="zfa-intervall" style="display:flex; gap:.5rem; flex-wrap:wrap; align-items:flex-end">
        <div class="form-group" style="margin:0">
          <label for="zfa-modus">Wie oft soll ein Code verlangt werden?</label>
          <select class="form-control" id="zfa-modus" style="min-width:12rem">
            ${(z.modi_auswahl || []).map(m => `<option value="${esc(m.wert)}"${m.wert === auswahlWert ? ' selected' : ''}>${esc(m.text)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group" style="margin:0">
          <label for="zfa-modus-code">Aktueller Code</label>
          <input type="text" class="form-control" id="zfa-modus-code" inputmode="numeric" maxlength="7" placeholder="123456" required style="width:9rem">
        </div>
        <button type="submit" class="btn btn-primary">Übernehmen</button>
      </form>
      <div style="font-size:.78rem;color:var(--text-light);margin-top:.25rem">
        ${z.pflicht ? `Für deine Rolle gibt die Leitung mindestens <strong>${esc(z.modus_text)}</strong> vor — strenger kannst du es jederzeit einstellen, milder nicht. ` : ''}Der Code ist nötig, damit an einem unbeaufsichtigten Gerät niemand deine Absicherung
        lockern kann. Beim Umstellen werden die gemerkten Geräte zurückgesetzt — sonst würde eine
        strengere Einstellung dort nicht greifen.
      </div>` : '';

    k.innerHTML = `${kopf}
      <p><strong style="color:var(--success)">Aktiv.</strong>
         Abfrage: <strong>${esc(z.wirksam_text || (z.pflicht ? z.modus_text : z.eigen_modus_text))}</strong>${
           !z.pflicht ? ' (von dir gewählt)'
           : (z.wirksam && z.wirksam !== z.modus) ? ` (von dir gewählt — strenger als die Vorgabe „${esc(z.modus_text)}")`
           : ' (von der Leitung vorgegeben)'}.</p>
      ${intervallHtml}
      ${z.abschaltbar
        ? `<div class="error-msg" id="zfa-aus-fehler"></div>
           <form id="konto-2fa-aus" style="display:flex; gap:.5rem; flex-wrap:wrap; align-items:flex-end">
             <div class="form-group" style="margin:0">
               <label>Zum Abschalten: aktueller Code</label>
               <input type="text" class="form-control" id="zfa-aus-code" inputmode="numeric" maxlength="7" placeholder="123456" required style="width:9rem">
             </div>
             <button type="submit" class="btn del-btn">Abschalten</button>
           </form>
           <div style="font-size:.78rem;color:var(--text-light);margin-top:.25rem">
             Der Schlüssel bleibt erhalten — schaltest du später wieder ein, funktioniert dieselbe
             App weiter. Nur die Geräte, die ohne Code hineinkommen, werden dabei zurückgesetzt.
           </div>`
        : `<p style="color:var(--text-light)">Solange deine Rolle die Zwei-Faktor-Anmeldung
             verlangt, lässt sie sich <strong>nicht abschalten</strong> — auch nicht von einem
             Administrator. Der kann den Schlüssel nur <em>zurücksetzen</em>, etwa bei einem
             verlorenen Handy; du müsstest dann sofort einen neuen einrichten. Wirklich abschalten
             kannst du erst, wenn die Leitung die Pflicht für deine Rolle wieder aufhebt.</p>`}
      ${neuerSchluesselKnopf}
      <div id="zfa-einrichtung" style="display:none; margin-top:1rem"></div>`;
    const intervall = document.getElementById('zfa-intervall');
    if (intervall) intervall.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fehler = document.getElementById('zfa-intervall-fehler');
      fehler.style.display = 'none';
      try {
        await api('POST', '/api/auth/2fa/eigener-modus', {
          modus: document.getElementById('zfa-modus').value,
          code: document.getElementById('zfa-modus-code').value.replace(/\s/g, ''),
        });
        toast('Gespeichert', 'success');
        await kontoZweiFaktorKarte();
      } catch (err) {
        fehler.textContent = err.message || 'Konnte nicht gespeichert werden';
        fehler.style.display = 'block';
      }
    });

    const form = document.getElementById('konto-2fa-aus');
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fehler = document.getElementById('zfa-aus-fehler'); fehler.style.display = 'none';
      try {
        await api('POST', '/api/auth/2fa/aus', { code: document.getElementById('zfa-aus-code').value.replace(/\s/g, '') });
        toast('Zwei-Faktor-Anmeldung abgeschaltet', 'success');
        await kontoZweiFaktorKarte();
        await kontoGeraeteKarte();
      } catch (err) { fehler.textContent = err.message; fehler.style.display = 'block'; }
    });
    zfaNeuKnopfVerdrahten(true);
    await kontoGeraeteKarte();
    return;
  }

  if (z.stillgelegt) {
    // Der Schluessel ist noch da — nur nicht in Benutzung. Hier waere „Einrichten" mit neuem
    // QR-Code der falsche Weg: Die App der Person kennt den alten ja noch.
    k.innerHTML = `${kopf}
      <p>Du hast bereits einen Authenticator eingerichtet, er ist zurzeit nur <strong>nicht in
         Benutzung</strong>.${z.pflicht ? ` Für deine Rolle ist er jetzt <strong>vorgeschrieben</strong> (${esc(z.modus_text)}) — bitte wieder aktivieren.` : ''}</p>
      <div class="error-msg" id="zfa-fehler"></div>
      <form id="zfa-verify" style="display:flex; gap:.5rem; align-items:flex-end; flex-wrap:wrap">
        <div class="form-group" style="margin:0">
          <label>Code aus deiner Authenticator-App</label>
          <input type="text" class="form-control" id="zfa-code" inputmode="numeric" autocomplete="one-time-code"
                 maxlength="7" placeholder="123456" required style="width:9rem; font-size:1.2rem; letter-spacing:.2em; text-align:center">
        </div>
        <button type="submit" class="btn btn-primary">Wieder aktivieren</button>
      </form>
      ${neuerSchluesselKnopf}
      <div id="zfa-einrichtung" style="display:none; margin-top:1rem"></div>`;
    zfaCodeFormularVerdrahten();
    zfaNeuKnopfVerdrahten(true);
    return;
  }

  // Noch gar nichts eingerichtet
  k.innerHTML = `${kopf}
    <p>Zusätzlich zum Passwort ein 6-stelliger Code aus einer Authenticator-App
       (Google Authenticator, Aegis, 2FAS …).${z.pflicht ? ` Für deine Rolle <strong>vorgeschrieben</strong> (${esc(z.modus_text)}).` : ''}</p>
    <button class="btn btn-primary" id="zfa-start">Einrichten</button>
    <div id="zfa-einrichtung" style="display:none; margin-top:1rem"></div>`;
  document.getElementById('zfa-start').addEventListener('click', (e) => {
    e.target.style.display = 'none';
    zfaEinrichtungStarten(false);
  });
}

// „Neuen Schlüssel erzeugen" — mit deutlicher Warnung, denn der alte wird dabei ungültig.
function zfaNeuKnopfVerdrahten(warnen) {
  const knopf = document.getElementById('zfa-neu');
  if (!knopf) return;
  knopf.addEventListener('click', async () => {
    if (warnen) {
      const weiter = await confirmModal(
        'Neuen Schlüssel erzeugen?\n\n'
        + 'Du bekommst einen neuen QR-Code und musst deine Authenticator-App NEU einlernen. '
        + 'Der bisherige Eintrag in der App wird damit wertlos — lösche ihn danach dort.\n\n'
        + 'Bis du den neuen Code bestätigt hast, gilt weiterhin der alte. Du sperrst dich also '
        + 'nicht aus, wenn du hier abbrichst.');
      if (!weiter) return;
    }
    knopf.disabled = true;
    zfaEinrichtungStarten(true);
  });
}

// Holt einen (neuen) Schlüssel und zeigt QR + Eingabefeld.
async function zfaEinrichtungStarten(istNeu) {
  const bereich = document.getElementById('zfa-einrichtung');
  if (!bereich) return;
  try {
    const d = await api('POST', '/api/auth/2fa/setup', istNeu ? { neu: true } : {});
    bereich.style.display = 'block';
    // Der QR-Code kommt als fertiges SVG vom Server und wird EINGEBETTET — die
    // Sicherheitsrichtlinie der App erlaubt Bilder nur von der eigenen Herkunft, ein
    // data:-Bild würde der Browser stumm verwerfen.
    bereich.innerHTML = `
      ${istNeu ? `<div class="warning-box" style="margin-bottom:.75rem">
        <strong>Neuer Schlüssel.</strong> Erst wenn du unten einen Code aus dem NEUEN Eintrag
        bestätigst, wird er gültig. Bis dahin funktioniert dein bisheriger weiter.
      </div>` : ''}
      <p>1. In der Authenticator-App diesen Code scannen:</p>
      <div id="zfa-qr" style="background:#fff; padding:.5rem; display:inline-block; border-radius:8px">${d.qr_svg}</div>
      <p style="margin-top:.75rem">Kein Scannen möglich (z. B. weil die App auf demselben Handy läuft)?
         Dann diesen Schlüssel eintippen:</p>
      <code style="display:block; word-break:break-all; background:var(--bg); padding:.5rem; border-radius:6px">${esc(d.geheim)}</code>
      <p style="margin-top:.75rem">2. Den angezeigten 6-stelligen Code hier eingeben:</p>
      <div class="error-msg" id="zfa-fehler"></div>
      <form id="zfa-verify" style="display:flex; gap:.5rem; align-items:flex-end; flex-wrap:wrap">
        <div class="form-group" style="margin:0">
          <input type="text" class="form-control" id="zfa-code" inputmode="numeric" autocomplete="one-time-code"
                 maxlength="7" placeholder="123456" required style="width:9rem; font-size:1.2rem; letter-spacing:.2em; text-align:center">
        </div>
        <button type="submit" class="btn btn-primary">Bestätigen</button>
      </form>`;
    zfaCodeFormularVerdrahten();
  } catch (err) {
    toast(err.message || 'Einrichtung nicht möglich', 'error');
    const knopf = document.getElementById('zfa-neu'); if (knopf) knopf.disabled = false;
    const start = document.getElementById('zfa-start'); if (start) start.style.display = '';
  }
}

function zfaCodeFormularVerdrahten() {
  const form = document.getElementById('zfa-verify');
  if (!form) return;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fehler = document.getElementById('zfa-fehler');
    if (fehler) fehler.style.display = 'none';
    try {
      const r = await api('POST', '/api/auth/2fa/verify', { code: document.getElementById('zfa-code').value.replace(/\s/g, '') });
      S.zweiFaktor = r.zwei_faktor;
      try { localStorage.setItem('zwei_faktor', JSON.stringify(r.zwei_faktor)); } catch (_) {}
      toast('Zwei-Faktor-Anmeldung ist aktiv', 'success');
      await kontoZweiFaktorKarte();
      // War die Einrichtung erzwungen, ist der Weg jetzt frei.
      if (!r.zwei_faktor.einrichtung_noetig) render();
    } catch (err) {
      if (fehler) { fehler.textContent = err.message; fehler.style.display = 'block'; }
      else toast(err.message, 'error');
    }
  });
}

// Liste der Geräte, die ohne Code hineinkommen. Ohne sie wäre ein verlorenes Handy bei
// „einmal pro Gerät" dauerhaft berechtigt.
async function kontoGeraeteKarte() {
  const k = document.getElementById('konto-geraete');
  if (!k) return;
  let geraete = [];
  try { geraete = (await api('GET', '/api/auth/2fa/geraete')).geraete || []; } catch (_) { }
  if (!geraete.length) { k.style.display = 'none'; return; }
  k.style.display = '';
  const datum = (t) => t ? new Date(String(t).replace(' ', 'T') + 'Z').toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  // Die Ueberschrift hiess frueher „Geraete ohne Code-Abfrage" — das stimmte nur bei „einmal pro
  // Geraet". Bei „woechentlich" wird sehr wohl gefragt, nur seltener (Alex, 24.08.2026). Also
  // neutral benennen und darunter sagen, was auf diesen Geraeten wirklich gilt.
  const zf = S.zweiFaktor || {};
  const wirksam = zf.wirksam || (zf.pflicht ? zf.modus : (zf.eigen_modus || 'geraet'));   // der Server rechnet (zweifaktor.js)
  const ERKLAERUNG = {
    geraet: 'Auf diesen Geräten wird kein Code mehr verlangt.',
    taeglich: 'Auf diesen Geräten wird höchstens einmal am Tag ein Code verlangt.',
    woechentlich: 'Auf diesen Geräten wird höchstens einmal pro Woche ein Code verlangt.',
    monatlich: 'Auf diesen Geräten wird höchstens einmal im Monat ein Code verlangt.',
    immer: 'Weil bei jeder Anmeldung ein Code verlangt wird, hilft ein gemerktes Gerät hier nicht.',
  };
  k.innerHTML = `
    <h3>&#128241; Gemerkte Geräte</h3>
    <p style="margin:0 0 .7rem; font-size:.88rem; color:var(--text-light)">
      ${esc(ERKLAERUNG[wirksam] || 'Auf diesen Geräten wird seltener ein Code verlangt.')}
    </p>
    <div class="tool-list">
      ${geraete.map(g => `
        <div class="tool-item">
          <div>
            <strong>${esc(g.bezeichnung)}</strong>${g.dieses_geraet ? ' <span style="color:var(--success)">(dieses Gerät)</span>' : ''}
            <div style="font-size:.8rem; color:var(--text-light)">zuletzt ${datum(g.zuletzt_benutzt)}</div>
          </div>
          <button class="del-btn" data-geraet="${g.id}" title="Vertrauen entziehen">&times;</button>
        </div>`).join('')}
    </div>
    <button class="btn" id="geraete-alle" style="margin-top:.5rem">Allen Geräten das Vertrauen entziehen</button>`;
  k.querySelectorAll('[data-geraet]').forEach(b => b.addEventListener('click', async () => {
    try { await api('DELETE', '/api/auth/2fa/geraete/' + b.dataset.geraet); toast('Gerät entzogen', 'success'); await kontoGeraeteKarte(); }
    catch (err) { toast(err.message, 'error'); }
  }));
  document.getElementById('geraete-alle').addEventListener('click', async () => {
    try { await api('POST', '/api/auth/2fa/geraete/alle-entziehen'); toast('Alle Geräte entzogen', 'success'); await kontoGeraeteKarte(); }
    catch (err) { toast(err.message, 'error'); }
  });
}
