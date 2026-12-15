// --- Nachrichten ---
// Ein Faden je Familie, zwischen den Eltern dieser Familie und dem Team (routes/nachrichten.js).
// Eltern landen direkt in ihrem Faden; das Team sieht erst die Übersicht aller Familien.
// Ein offener Faden wird bei neuen Nachrichten nur ERGÄNZT (fadenAuffrischen) — die halb getippte Antwort bleibt.

let _faden = null;   // { familieId, nachrichten, mehr } des offenen Fadens

async function renderNachrichten() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'nachrichten');
  bindLayout();
  const d = await seiteLaden(() => api('GET', '/api/nachrichten'), () => renderNachrichten());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  // Die Familienseite hat meist genau einen Faden — die Übersicht wäre nur ein Umweg. Wer mit mehreren Familien
  // verbunden ist (Eltern der einen, Bezugsperson einer anderen, mit dem Recht zu schreiben), wählt hier.
  S._faedenZahl = d.faeden.length;
  if (istEltern() && d.faeden.length <= 1) {
    // replace statt navigate: Die Übersicht soll nicht im Verlauf stehen — sonst führte „Zurück" hierher und
    // gleich wieder nach vorn. Der Adresswechsel ruft den Faden über die Seitenwahl auf.
    if (d.faeden.length) { window.location.replace('#/nachrichten/' + d.faeden[0].familie_id); return; }
    main.innerHTML = `<div class="seite"><div class="card">${leerHtml('Deinem Konto ist noch keine Familie zugeordnet. Bitte sprich die Betreuung an.')}</div></div>`;
    return;
  }
  main.innerHTML = `<div class="seite">
    ${seitenKopf('&#128172; Nachrichten')}
    ${istEltern() ? '<p class="hinweis-box">Du bist mit mehreren Familien verbunden — je Familie ein Faden mit der Betreuung.</p>'
      : '<p class="hinweis-box">Je Familie ein Faden — die Eltern schreiben „der Betreuung", und im Team liest jeder mit. Wer allen Familien etwas sagen will, schreibt einen <a href="#/bulletin">Aushang</a>.</p>'}
    <div class="card faeden">
      ${d.faeden.map(f => `<a class="faden-zeile${f.ungelesen ? ' faden-zeile--neu' : ''}" href="#/nachrichten/${f.familie_id}">
        <span class="faden-kopf"><strong>${esc(f.familie)}</strong>${f.kinder.length ? ` <span class="faden-kinder">${f.kinder.map(esc).join(', ')}</span>` : ''}
          ${f.ungelesen ? `<span class="nav-badge faden-zahl">${f.ungelesen}</span>` : ''}</span>
        <span class="faden-vorschau">${f.letzte ? `${f.letzte.vom_team ? 'Team' : esc(f.letzte.von)}: ${esc(f.letzte.text)}` : '<em>noch keine Nachricht</em>'}</span>
        ${f.letzte ? `<span class="faden-zeit">${tagNah(datumAusZeitstempel(f.letzte.am))}, ${uhrVonStempel(f.letzte.am)}</span>` : ''}
      </a>`).join('') || leerHtml('Noch keine Familie angelegt.')}
    </div></div>`;
}

function nachrichtHtml(n) {
  const tag = datumAusZeitstempel(n.am);
  return `<div class="nachricht${n.meine ? ' nachricht--meine' : ''}${n.vom_team ? ' nachricht--team' : ''}${n.neu ? ' nachricht--neu' : ''}${n.entfernt ? ' nachricht--entfernt' : ''}" data-id="${n.id}" data-tag="${tag}">
    <div class="nachricht-blase">
      ${n.meine ? '' : `<div class="nachricht-von">${esc(n.von)}${n.vom_team && istEltern() ? ' · Betreuung' : ''}</div>`}
      <div class="nachricht-text">${n.entfernt ? '<em>Nachricht entfernt</em>' : textHtml(n.text)}</div>
      <div class="nachricht-fuss">${uhrVonStempel(n.am)}${n.meine && !n.entfernt ? (n.gelesen ? ' · <span title="gelesen">&#10003;&#10003; gelesen</span>' : ' · <span title="zugestellt">&#10003;</span>') : ''}
        ${!n.entfernt && ((n.meine && !n.gelesen) || istLeitung()) ? `<button type="button" class="nachricht-weg" data-weg="${n.id}" aria-label="Nachricht ${n.meine ? 'zurücknehmen' : 'entfernen'}">${n.meine ? 'zurücknehmen' : 'entfernen'}</button>` : ''}</div>
    </div></div>`;
}
/** Die Nachrichten mit Tages-Trennern („heute", „gestern", „Mo 14.12."). */
function fadenHtml(nachrichten) {
  let letzterTag = '';
  return nachrichten.map(n => {
    const tag = datumAusZeitstempel(n.am);
    const trenner = tag !== letzterTag ? `<div class="faden-tag">${tagNah(tag)}</div>` : '';
    letzterTag = tag;
    return trenner + nachrichtHtml(n);
  }).join('');
}

async function renderFaden(familieId) {
  familieId = Number(familieId) || 0;
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'nachrichten');
  bindLayout();
  const d = await seiteLaden(() => api('GET', `/api/nachrichten/${familieId}`), () => renderFaden(familieId));
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  _faden = { familieId, nachrichten: d.nachrichten, mehr: d.mehr };
  const eltern = istEltern();
  main.innerHTML = `<div class="seite faden-seite">
    ${eltern && (S._faedenZahl || 0) <= 1 ? '' : `<p class="zurueck"><a href="#/nachrichten">&larr; ${eltern ? 'Alle Fäden' : 'Alle Familien'}</a></p>`}
    <div class="card faden-karte">
      <div class="faden-titel"><h2>${eltern ? '&#128172; Nachrichten an die Betreuung' + ((S._faedenZahl || 0) > 1 ? ' — ' + esc(d.familie) : '') : esc(d.familie)}</h2>
        ${d.kinder.length && !eltern ? `<span class="faden-kinder">${d.kinder.map(esc).join(', ')}</span>` : ''}</div>
      ${eltern ? '<p class="push-hint">Was du hier schreibst, liest das ganze Betreuungsteam — und auch der andere Elternteil, wenn er ein eigenes Konto hat. Dringendes am Morgen (krank, wer holt ab) meldest du am schnellsten über die Startseite.</p>' : ''}
      ${d.mehr ? '<button type="button" class="btn btn-sm btn-outline faden-aeltere" id="faden-aeltere">Ältere Nachrichten laden</button>' : ''}
      <div class="faden-verlauf" id="faden-verlauf" aria-live="polite">${fadenHtml(d.nachrichten) || leerHtml(eltern ? 'Noch keine Nachricht. Schreib einfach los.' : 'Noch keine Nachricht mit dieser Familie.')}</div>
      <form class="faden-eingabe" id="faden-form">
        <label class="sr-only" for="faden-text">Nachricht</label>
        <textarea class="form-control" id="faden-text" rows="2" maxlength="4000" placeholder="Nachricht schreiben …"></textarea>
        <button type="submit" class="btn btn-primary" id="faden-senden">Senden</button>
      </form>
    </div></div>`;

  const verlauf = document.getElementById('faden-verlauf');
  const text = document.getElementById('faden-text');
  // Ans Ende — dort steht das Neueste. Bei ungelesenen: zur ersten ungelesenen, damit nichts überlesen wird.
  const ersteNeue = verlauf.querySelector('.nachricht--neu');
  if (ersteNeue) ersteNeue.scrollIntoView({ block: 'center' }); else verlauf.scrollTop = verlauf.scrollHeight;
  loadBadges();
  initDraftKeeper(document.getElementById('faden-form'), 'nachricht:' + familieId);

  document.getElementById('faden-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const inhalt = text.value.trim();
    if (!inhalt) return;
    const knopf = document.getElementById('faden-senden');
    knopf.disabled = true;
    try {
      await api('POST', `/api/nachrichten/${familieId}`, { text: inhalt });
      text.value = ''; entwurfLoeschen('nachricht:' + familieId);
      await fadenAuffrischen(true);
    } catch (err) { toast(err.message, 'error'); }
    knopf.disabled = false; text.focus();
  });
  // Enter sendet am Rechner; am Handy macht Enter eine neue Zeile (dort gibt es den Knopf)
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && istMauszeiger()) { e.preventDefault(); document.getElementById('faden-form').requestSubmit(); } });
  document.getElementById('faden-aeltere')?.addEventListener('click', async (e) => {
    const aelteste = _faden.nachrichten[0];
    if (!aelteste) return;
    e.target.disabled = true;
    try {
      const r = await api('GET', `/api/nachrichten/${familieId}?vor=${aelteste.id}`);
      _faden.nachrichten = [...r.nachrichten, ..._faden.nachrichten];
      const hoeheVorher = verlauf.scrollHeight;
      verlauf.innerHTML = fadenHtml(_faden.nachrichten);
      verlauf.scrollTop = verlauf.scrollHeight - hoeheVorher;   // an derselben Stelle bleiben
      fadenBinden();
      if (!r.mehr) e.target.remove(); else e.target.disabled = false;
    } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
  });
  fadenBinden();
}

function fadenBinden() {
  const verlauf = document.getElementById('faden-verlauf');
  if (!verlauf) return;
  verlauf.querySelectorAll('[data-weg]').forEach(b => b.addEventListener('click', async () => {
    if (!(await confirmModal('Diese Nachricht entfernen?\n\nIm Faden bleibt der Vermerk „Nachricht entfernt" stehen.', { okLabel: 'Entfernen' }))) return;
    try { await api('DELETE', `/api/nachrichten/nachricht/${b.dataset.weg}`); fadenAuffrischen(); } catch (e) { toast(e.message, 'error'); fadenAuffrischen(); }
  }));
}

/**
 * Den offenen Faden auf den Stand bringen, ohne die Seite neu aufzubauen (Live-Meldung oder nach dem Senden).
 * Das Eingabefeld und was darin steht, bleibt unberührt.
 */
async function fadenAuffrischen(ansEnde) {
  const verlauf = document.getElementById('faden-verlauf');
  if (!verlauf || !_faden || getRoute() !== '/nachrichten/' + _faden.familieId) return;
  let r;
  try { r = await api('GET', `/api/nachrichten/${_faden.familieId}`); } catch (_) { return; }
  if (!r || !document.getElementById('faden-verlauf')) return;
  // Früher nachgeladene, ältere Nachrichten behalten: vorn anhängen, was die frische Seite nicht mehr enthält
  const frisch = new Set(r.nachrichten.map(n => n.id));
  const aeltere = _faden.nachrichten.filter(n => !frisch.has(n.id) && r.nachrichten.length && n.id < r.nachrichten[0].id);
  // Nur wer unten steht, wird mitgenommen — wer gerade weiter oben nachliest, bleibt dort
  const warUnten = verlauf.scrollHeight - verlauf.scrollTop - verlauf.clientHeight < 80;
  _faden.nachrichten = [...aeltere, ...r.nachrichten];
  verlauf.innerHTML = fadenHtml(_faden.nachrichten) || leerHtml('Noch keine Nachricht.');
  fadenBinden();
  if (ansEnde || warUnten) verlauf.scrollTop = verlauf.scrollHeight;
  loadBadges();
}
