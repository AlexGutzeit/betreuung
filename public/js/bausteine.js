// Bausteine für die Seiten der Betreuung: Kalendertage, Kinder-Kreise, der Formular-Dialog.
// Steht nach app-1-core.js (braucht esc, colorFor, dialogBarrierefrei …) und vor allen Seiten-Dateien.

// ── Kalendertage ──────────────────────────────────────────────────────────────────────────────
// Ein Kalendertag ist überall der Text 'JJJJ-MM-TT' in deutscher Ortszeit — so schickt ihn auch der Server.
// Gerechnet wird in UTC (Date.UTC), damit die Zeitumstellung keinen Tag verschiebt: „+ 24 Stunden" ist
// am letzten Sonntag im Oktober nicht „morgen". Spiegel von betreuung.js auf dem Server.
const WT_KURZ = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WT_LANG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** Heute als 'JJJJ-MM-TT' — in deutscher Ortszeit, egal wo das Gerät gerade steht. */
function heuteIso() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }
/** Jetzt als 'HH:MM' in deutscher Ortszeit. */
function jetztUhr() { return new Date().toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }); }
const _tagZuDatum = (iso) => new Date(iso + 'T00:00:00Z');
function tagPlus(iso, n) { return new Date(_tagZuDatum(iso).getTime() + n * 86400000).toISOString().slice(0, 10); }
/** 1 = Montag … 7 = Sonntag */
function wochentagVon(iso) { const t = _tagZuDatum(iso).getUTCDay(); return t === 0 ? 7 : t; }
function istDatumIso(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(_tagZuDatum(s)) && _tagZuDatum(s).toISOString().slice(0, 10) === s; }
/** „Mi 16.12." */
function tagKurz(iso) { return istDatumIso(iso) ? `${WT_KURZ[wochentagVon(iso) - 1]} ${iso.slice(8, 10)}.${iso.slice(5, 7)}.` : String(iso || ''); }
/** „Mittwoch, 16. Dezember" (mit Jahr, wenn es nicht das laufende ist) */
function tagLang(iso) {
  if (!istDatumIso(iso)) return String(iso || '');
  const jahr = iso.slice(0, 4) !== heuteIso().slice(0, 4) ? ' ' + iso.slice(0, 4) : '';
  return `${WT_LANG[wochentagVon(iso) - 1]}, ${Number(iso.slice(8, 10))}. ${MONATE[Number(iso.slice(5, 7)) - 1]}${jahr}`;
}
/** „heute", „morgen", „gestern" — sonst „Mi 16.12." */
function tagNah(iso) {
  const h = heuteIso();
  return iso === h ? 'heute' : iso === tagPlus(h, 1) ? 'morgen' : iso === tagPlus(h, -1) ? 'gestern' : tagKurz(iso);
}
/** „16.12." oder „16.12.–18.12." */
function zeitraumKurz(von, bis) {
  const k = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
  return (!bis || bis === von) ? k(von) : `${k(von)}–${k(bis)}`;
}
/** Uhrzeit eines Zeitstempels aus der Datenbank (UTC) in deutscher Ortszeit: „14:05" */
function uhrVonStempel(dt) {
  const d = new Date(String(dt || '').replace(' ', 'T') + 'Z');
  return isNaN(d) ? '' : d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
}

// ── Kinder ────────────────────────────────────────────────────────────────────────────────────
/** Farbiger Kreis mit dem Anfangsbuchstaben — jedes Kind behält seine Farbe auf allen Seiten. */
function kindKreis(kind, groesse = 36) {
  const name = kind.vorname || kind.name || '?';
  return `<span class="kind-kreis" style="width:${groesse}px;height:${groesse}px;font-size:${Math.round(groesse * 0.45)}px;background-color:${colorFor(kind.id || kind.kind_id)}" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase())}</span>`;
}

const ABW_TEXT = { krank: 'krank', urlaub: 'im Urlaub', sonstiges: 'abwesend' };
const ABW_TITEL = { krank: 'Krank', urlaub: 'Urlaub', sonstiges: 'Abwesend' };
const ABW_SYMBOL = { krank: '&#129298;', urlaub: '&#127958;&#65039;', sonstiges: '&#128164;' };

// ── Formular-Dialog ───────────────────────────────────────────────────────────────────────────
// EIN Dialog für alle Formulare der neuen Seiten: Titel, Inhalt, „Abbrechen"/„Speichern", Fehlerzeile.
//   opts.titel        Überschrift
//   opts.inhalt       HTML des Formulars (ohne <form>, ohne Knöpfe)
//   opts.okLabel      Beschriftung des Hauptknopfs (Vorgabe „Speichern"); null = kein Hauptknopf
//   opts.beiOk        async (box) → Ergebnis. Wirft sie, bleibt der Dialog offen und zeigt die Meldung.
//                     Ein Ergebnis `false` heißt: Eingabe unvollständig, offen bleiben (Meldung hat sie selbst gesetzt).
//   opts.nachAufbau   (box, schliessen) → nach dem Einhängen: Felder verdrahten
//   opts.zusatz       [{ text, klasse, beiKlick: async (box) → Ergebnis }] weitere Knöpfe links (z. B. „Löschen")
//   opts.breite       Höchstbreite in px (Vorgabe 520)
// Liefert das Ergebnis von beiOk/beiKlick — oder null bei Abbrechen/Zurück/Esc.
function formDialog(opts) {
  return new Promise((fertig) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay dialog-modal form-dialog';
    overlay.innerHTML = `
      <div class="modal" style="max-width:${opts.breite || 520}px">
        <div class="modal-header"><h3>${esc(opts.titel)}</h3></div>
        <form class="form-dialog-form" novalidate>
          <div class="modal-body">
            ${opts.inhalt}
            <div class="error-msg form-dialog-fehler" role="alert"></div>
          </div>
          <div class="modal-footer form-dialog-fuss">
            <span class="form-dialog-zusatz">${(opts.zusatz || []).map((z, i) => `<button type="button" class="btn ${z.klasse || 'btn-outline'}" data-zusatz="${i}">${esc(z.text)}</button>`).join('')}</span>
            <span class="form-dialog-haupt">
              <button type="button" class="btn btn-outline" data-act="cancel">${opts.okLabel === null ? 'Schließen' : 'Abbrechen'}</button>
              ${opts.okLabel === null ? '' : `<button type="submit" class="btn btn-primary" data-act="ok">${esc(opts.okLabel || 'Speichern')}</button>`}
            </span>
          </div>
        </form>
      </div>`;
    document.body.appendChild(overlay);
    const box = overlay.querySelector('.modal');
    const fehler = overlay.querySelector('.form-dialog-fehler');
    let zu = false;
    const schliessen = (ergebnis) => {
      if (zu) return; zu = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove(); aufraeumen(); fertig(ergebnis === undefined ? null : ergebnis);
    };
    const aufraeumen = dialogBarrierefrei(overlay, () => schliessen(null));
    // Esc schließt nur den OBERSTEN Dialog (Dialog auf Dialog kommt vor: Termin ansehen → ändern)
    const onKey = (e) => { if (e.key === 'Escape' && [...document.querySelectorAll('.modal-overlay')].pop() === overlay) { e.stopPropagation(); schliessen(null); } };
    document.addEventListener('keydown', onKey);
    klickDanebenSchliesst(overlay, () => schliessen(null));
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => schliessen(null));

    const zeigeFehler = (text) => { fehler.textContent = text || ''; fehler.style.display = text ? 'block' : 'none'; if (text) fehler.scrollIntoView({ block: 'nearest' }); };
    box.fehler = zeigeFehler;   // für beiOk: `box.fehler('…'); return false;`
    const ausfuehren = async (fn, knopf) => {
      if (knopf && knopf.disabled) return;
      zeigeFehler('');
      const knoepfe = [...overlay.querySelectorAll('.modal-footer button')];
      knoepfe.forEach(k => { k.disabled = true; });
      try {
        const ergebnis = await fn(box);
        if (ergebnis === false) { knoepfe.forEach(k => { k.disabled = false; }); return; }
        schliessen(ergebnis === undefined ? true : ergebnis);
      } catch (err) {
        knoepfe.forEach(k => { k.disabled = false; });
        if (err && err.sitzung) { schliessen(null); return; }   // abgemeldet: Die Anmeldeseite erklärt es
        zeigeFehler(meldungFuerMenschen(err && err.message) || 'Das hat nicht geklappt.');
      }
    };
    overlay.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); if (opts.beiOk) ausfuehren(opts.beiOk, overlay.querySelector('[data-act="ok"]')); });
    overlay.querySelectorAll('[data-zusatz]').forEach(k => k.addEventListener('click', () => ausfuehren(opts.zusatz[Number(k.dataset.zusatz)].beiKlick, k)));
    if (opts.nachAufbau) opts.nachAufbau(box, schliessen);
    const erstes = box.querySelector('.modal-body input:not([type=hidden]):not([disabled]), .modal-body select, .modal-body textarea') || overlay.querySelector('[data-act="cancel"]');
    if (erstes && !opts.ohneFokus) erstes.focus(); else overlay.querySelector('[data-act="cancel"]').focus();
  });
}

/** Wert eines Feldes im Dialog (getrimmt); Kästchen → true/false. */
function feld(box, id) {
  const el = box.querySelector('#' + id);
  if (!el) return undefined;
  return el.type === 'checkbox' ? el.checked : String(el.value).trim();
}

// ── Kleinigkeiten ─────────────────────────────────────────────────────────────────────────────
/** Mehrzeiliger Freitext als HTML: maskiert, Zeilenumbrüche bleiben. */
function textHtml(text) { return esc(text || '').replace(/\n/g, '<br>'); }
/** Leere Liste: freundlicher Hinweis statt nichts. */
function leerHtml(text) { return `<p class="leer-hinweis">${esc(text)}</p>`; }
/** Seitenkopf mit Titel und (optional) Knöpfen rechts. */
function seitenKopf(titel, knoepfeHtml) {
  return `<div class="seiten-kopf"><h2>${titel}</h2>${knoepfeHtml ? `<div class="seiten-kopf-knoepfe">${knoepfeHtml}</div>` : ''}</div>`;
}
/** Eine Auswahl von Kindern als <option>-Liste. */
function kinderOptionen(kinder, gewaehlt) {
  return kinder.map(k => `<option value="${k.id}"${Number(gewaehlt) === k.id ? ' selected' : ''}>${esc(k.name || k.vorname)}</option>`).join('');
}
