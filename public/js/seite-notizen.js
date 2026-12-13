// --- Notizen (nur Team) ---
// Eigene Notizen, einzeln ans Team freigebbar, gemeinsam live bearbeitbar; Gäste von außerhalb per Link.
// Die geöffnete Notiz selbst (Schreibfeld, Live-Betrieb) steht in notiz-sitzung.js.
let _notizen = [];
let _notizenFilter = { search: '', owner: '' };
let _expandedNoteId = null;
// Bis wann waren die Notizen beim Betreten der Seite gesehen? Daran hängt die Marke „🔔 Erinnerung" (02.10.2026).
// Bleibt für den ganzen Besuch stehen — die Liste frischt sich bei Live-Notizen alle paar Sekunden still auf,
// und die Marke soll dabei nicht verschwinden. Erst ein neues Betreten der Seite setzt sie neu.
let _notizenSeit = null;

// Ist seit dem Besuch eine eigene Erinnerung an diese Notiz gekommen?
function _notizErinnert(n) {
  return !!_notizenSeit && (n.erinnerungen || []).some(e => e.stand === 'ausgeloest' && e.stand_am && e.stand_am > _notizenSeit);
}
// An der Karte: die nächste eigene Erinnerung („🔔 Mo 27.10.2026, 07:00 +1")
function _notizErinnerungZeile(n) {
  const wartend = (n.erinnerungen || []).filter(e => e.stand === 'wartet');
  if (!wartend.length) return '';
  return `<div class="note-erinnerung" title="Deine nächste Erinnerung">🔔 ${esc(erinnerungZeit(wartend[0].um))}${
    wartend.length > 1 ? ` <span class="note-erinnerung-mehr">+${wartend.length - 1}</span>` : ''}</div>`;
}

let _kollabGeladen = null;

/**
 * Schreibfeld für die gemeinsamen Notizen (Yjs + Quill, `window.Kollab`) erst laden, wenn eine
 * Notiz geöffnet wird — 360 KB gehören nicht in den Start jeder Sitzung. Wie beim Scanner legt der
 * Service-Worker die Dateien nach dem ersten Mal ab. Gebaut wird das Bündel mit
 * `scripts/kollab-buendeln.js`; Stile und Skript kommen zusammen, sonst blitzt das Feld ungestaltet auf.
 */
function notizEditorLaden() {
  if (window.Kollab) return Promise.resolve(true);
  if (_kollabGeladen) return _kollabGeladen;
  const laden = (el) => new Promise((fertig) => {
    el.onload = () => fertig(true);
    el.onerror = () => { el.remove(); fertig(false); };
    document.head.appendChild(el);
  });
  const stil = document.createElement('link');
  stil.rel = 'stylesheet'; stil.href = '/vendor/kollab.css';
  const skript = document.createElement('script');
  skript.src = '/vendor/kollab.min.js';
  _kollabGeladen = Promise.all([laden(stil), laden(skript)]).then(([a, b]) => {
    const ok = a && b && !!window.Kollab;
    if (!ok) _kollabGeladen = null;   // beim nächsten Öffnen erneut versuchen (Funkloch)
    return ok;
  });
  return _kollabGeladen;
}

async function renderNotizen() {
  const neuerBesuch = _imRouter || _notizenSeit === null;   // vor dem ersten await lesen (R23)
  // Bis die Seite geladen ist, kein stilles Auffrischen (notizenAuffrischen): Es liefe noch mit dem Stand des
  // VORIGEN Besuchs, käme nach dem Laden an und überschriebe die Marken — gefunden 02.10.2026, als ein Gast
  // genau beim Betreten speicherte und plötzlich jede Notiz „neu" war.
  if (neuerBesuch) _notizenSeit = null;
  S.badges.notes = 0;
  refreshBadges();
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'notes');
  bindLayout();

  // Innerhalb desselben Besuchs (Neuzeichnen nach einer Aktion) gegen den Stand beim Betreten rechnen lassen —
  // sonst gingen „neu"/„bearbeitet" beim ersten Neuzeichnen verloren (wie bei den Meldungen)
  const seit = (!neuerBesuch && _notizenSeit) ? '?seit=' + encodeURIComponent(_notizenSeit) : '';
  const geladen = await seiteLaden(() => Promise.all([
    api('GET', '/api/notes' + seit),
    api('GET', '/api/notes/offers')
  ]).then(([nData, oData]) => nData ? { nData, oData } : null), () => renderNotizen());
  if (!geladen) return;
  if (neuerBesuch) _notizenSeit = geladen.nData.gesehen_bis || '2000-01-01 00:00:00';
  markSeen('notes');   // erst wenn man die Notizen wirklich zu sehen bekommt
  const notes = geladen.nData.notes || [];
  const offers = (geladen.oData && geladen.oData.offers) || [];

  _notizen = notes;
  const mainEl = document.querySelector('.main');
  if (!mainEl) return;

  // Eingehende Angebote
  let offersHtml = '';
  if (offers.length) {
    offersHtml = `<div class="note-offers-section">
      <h3>Eingehende Notizen</h3>
      ${offers.map(o => `
        <div class="note-offer-item" data-offer-id="${o.id}" data-note-id="${o.note_id}">
          <div>
            <strong>${esc(o.title)}</strong>
            <span class="note-meta">von ${esc(o.from_user_name)}</span>
          </div>
          <div class="note-actions">
            <button class="btn btn-sm btn-primary offer-accept-btn" data-id="${o.id}">Annehmen</button>
            <button class="btn btn-sm btn-outline offer-decline-btn" data-id="${o.id}">Ablehnen</button>
          </div>
        </div>
      `).join('')}
    </div>`;
  }

  // Nutzer, die MIR etwas freigegeben haben (aus den geteilten Notizen), alphabetisch — je eigene Filteroption.
  const _seenOwners = new Set();
  const sharers = [];
  for (const n of notes) {
    if (n.user_id !== S.user.id && !_seenOwners.has(n.user_id)) {
      _seenOwners.add(n.user_id);
      sharers.push({ id: n.user_id, name: n.owner_name || ('#' + n.user_id) });
    }
  }
  sharers.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  // Steht der Filter auf einem Freigeber, der jetzt keine Notiz mehr hat (z. B. letzte entfernt),
  // auf „Alle" zurücksetzen — sonst zeigt der Select einen nicht mehr existierenden Eintrag.
  if (_notizenFilter.owner && _notizenFilter.owner.startsWith('u:') && !_seenOwners.has(Number(_notizenFilter.owner.slice(2)))) {
    _notizenFilter.owner = '';
  }
  const sharerOpts = sharers.map(s =>
    `<option value="u:${s.id}" ${_notizenFilter.owner === 'u:' + s.id ? 'selected' : ''}>${esc(s.name)}</option>`
  ).join('');

  mainEl.innerHTML = `
    <div class="card" style="max-width:900px;margin:0 auto">
      <h2 style="margin-bottom:1rem">Notizen</h2>
      ${offersHtml}
      <div class="note-filters">
        <select id="note-filter-owner" class="form-control">
          <option value="">Alle Notizen</option>
          <option value="own" ${_notizenFilter.owner === 'own' ? 'selected' : ''}>Eigene</option>
          <option value="shared" ${_notizenFilter.owner === 'shared' ? 'selected' : ''}>Freigegeben (von anderen)</option>
          ${sharerOpts}
        </select>
        <input type="text" id="note-filter-search" class="form-control" placeholder="Suche..." value="${esc(_notizenFilter.search)}">
      </div>
      <div id="note-form-area"></div>
      <div id="note-list">${renderNoteList(filterNotizen())}</div>
    </div>
  `;

  // Filter-Events
  document.getElementById('note-filter-owner').addEventListener('change', (e) => {
    _notizenFilter.owner = e.target.value;
    document.getElementById('note-list').innerHTML = renderNoteList(filterNotizen());
    bindNoteEvents();
  });
  document.getElementById('note-filter-search').addEventListener('input', (e) => {
    _notizenFilter.search = e.target.value;
    document.getElementById('note-list').innerHTML = renderNoteList(filterNotizen());
    bindNoteEvents();
  });

  // Offer-Events
  document.querySelectorAll('.offer-accept-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await api('POST', '/api/notes/offers/' + btn.dataset.id + '/accept');
        toast('Notiz angenommen', 'success');
        renderNotizen();
      } catch (err) { toast(err.message, 'error'); }
    });
  });
  document.querySelectorAll('.offer-decline-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await api('POST', '/api/notes/offers/' + btn.dataset.id + '/decline');
        toast('Abgelehnt', 'success');
        renderNotizen();
      } catch (err) { toast(err.message, 'error'); }
    });
  });

  bindNoteEvents();

  // Zurück aus einer geöffneten Notiz („← Fertig"): an die Stelle, an der man war — nicht nach oben.
  if (_notizListeZurueck) {
    const z = _notizListeZurueck; _notizListeZurueck = null;
    window.scrollTo(0, z.scroll || 0);
    _viewState.frisch = false;   // der Sprung nach oben eines Seitenwechsels ist damit erledigt
    viewStateSave();
  }
  // Aus einer Meldung gekommen: zu dieser Notiz (oder dem Angebot dazu) und hervorheben (29.09.2026)
  const notizZiel = zielNehmen('notiz');
  if (notizZiel && notizZiel.id) {
    const id = notizZiel.id;
    hervorheben(mainEl.querySelector(`.note-card[data-id="${id}"]`) || mainEl.querySelector(`.note-offer-item[data-note-id="${id}"]`));
  }
}

/**
 * Liste leise auffrischen, ohne Ladekreisel und Neuaufbau der Seite. Seit den Live-Notizen kommen
 * Aktualisierungen oft (jemand tippt → alle paar Sekunden gespeichert, jemand öffnet eine Notiz →
 * „gerade drin"); der volle Neuaufbau flackerte dann im Sekundentakt. Neue Angebote brauchen den
 * Abschnitt oben — dann doch der volle Weg.
 */
async function notizenAuffrischen() {
  if (_notizenSeit === null) return;   // die Seite lädt gerade erst — das Laden bringt den neuesten Stand
  // Keine neue Marke ziehen (das würde die Seite für veraltet erklären) — nur nachsehen, ob
  // inzwischen eine andere Seite gezeichnet wurde.
  const seq = _renderSeq;
  let nData, oData;
  const seit = _notizenSeit ? '?seit=' + encodeURIComponent(_notizenSeit) : '';   // Marken bleiben für den Besuch
  try { [nData, oData] = await Promise.all([api('GET', '/api/notes' + seit), api('GET', '/api/notes/offers')]); } catch (_) { return; }
  if (!nData || getRoute() !== '/notes' || _renderSeq !== seq) return;
  const angebote = (oData && oData.offers) || [];
  if (angebote.length !== document.querySelectorAll('.note-offer-item').length) { renderNotizen(); return; }
  _notizen = nData.notes || [];
  const listEl = document.getElementById('note-list');
  if (!listEl) return;
  listEl.innerHTML = renderNoteList(filterNotizen());
  bindNoteEvents();
  markSeen('notes');   // wer auf die Liste schaut, hat es gesehen
}

function filterNotizen() {
  let list = _notizen;
  const of = _notizenFilter.owner;
  if (of === 'own') list = list.filter(n => n.user_id === S.user.id);
  else if (of === 'shared') list = list.filter(n => n.user_id !== S.user.id);
  else if (of && of.startsWith('u:')) { const uid = Number(of.slice(2)); list = list.filter(n => n.user_id === uid); }
  const sf = _notizenFilter.search.toLowerCase().trim();
  if (sf) {
    list = list.filter(n =>
      (n.title || '').toLowerCase().includes(sf) ||
      (n.body || '').toLowerCase().includes(sf)
    );
  }
  return list;
}

function renderNoteList(notes) {
  if (!notes.length) return '<p style="color:var(--text-lighter);margin-top:1rem">Keine Notizen</p>';
  const uid = S.user.id;
  return notes.map(n => {
    const isOwner = n.user_id === uid;
    const canWrite = isOwner || n.access_level === 'write';
    const preview = (n.body || '').length > 120 ? esc(n.body.substring(0, 120)) + '...' : esc(n.body || '');
    const ownerInfo = !isOwner ? `<span>von ${esc(n.owner_name)}</span>` : '';
    const sharesInfo = (n.shares && n.shares.length)
      ? `<span>Geteilt mit: ${n.shares.map(s => esc(s.user_name)).join(', ')}</span>` : '';
    const accessBadge = !isOwner ? `<span class="badge badge-${n.access_level === 'write' ? 'leitung' : 'betreuer'}">${n.access_level === 'write' ? 'Schreibzugriff' : 'Lesezugriff'}</span>` : '';
    // Gäste von außerhalb (Etappe C) — nur die Eigentümerin bekommt die Zahl
    const gaesteBadge = isOwner && n.gaeste ? `<span class="badge notiz-gaeste-badge" title="Gäste von außerhalb">&#128279; ${n.gaeste} ${n.gaeste === 1 ? 'Gast' : 'Gäste'}</span>` : '';
    const isExpanded = _expandedNoteId === n.id;
    // Wer gerade in der Notiz ist (ersetzt das frühere „🔒 gesperrt"). Man selbst zählt hier nicht —
    // in der Übersicht ist man ja gerade NICHT drin.
    const drin = (n.live || []).filter(name => name !== S.user.name);
    const drinBadge = drin.length
      ? `<span class="badge notiz-drin" title="Gerade in der Notiz">&#9998; ${drin.map(esc).join(', ')}</span>` : '';
    const oeffnenBtn = `<button class="btn btn-sm note-open-btn" data-id="${n.id}" title="${canWrite ? 'Öffnen und mitschreiben' : 'Öffnen und live mitlesen'}" aria-label="${canWrite ? 'Öffnen und mitschreiben' : 'Öffnen und live mitlesen'}">${canWrite ? '&#9998;' : '&#128065;'}</button>`;

    // Marke wie bei den Meldungen (Alex, 02.10.2026): eine gekommene Erinnerung geht vor, sonst „neu" (mir neu
    // freigegeben) oder „bearbeitet" (von jemand anderem geändert) — beides seit dem Betreten der Seite
    const erinnert = _notizErinnert(n);
    const marke = erinnert ? '🔔 Erinnerung' : n.ungelesen === 'neu' ? 'neu' : n.ungelesen === 'bearbeitet' ? 'bearbeitet' : '';
    return `<div class="note-card${n.is_unread || erinnert ? ' note-card--unread' : ''}${isExpanded ? ' note-card-expanded' : ''}" data-id="${n.id}">
      ${marke ? `<span class="note-marke">${marke}</span>` : ''}
      <div class="note-card-row">
        <div class="note-content" style="flex:1;min-width:0">
          <div class="note-title">${esc(n.title)} ${accessBadge} ${gaesteBadge} ${drinBadge}</div>
          
          ${_notizErinnerungZeile(n)}
          ${isExpanded
            ? `<div class="note-body-full">${notizHtml(n.body_delta, n.body)}</div>
               <button class="btn btn-primary btn-sm note-open-btn notiz-oeffnen-gross" data-id="${n.id}">${canWrite ? '&#9998; Öffnen und mitschreiben' : '&#128065; Öffnen und live mitlesen'}</button>`
            : `<div class="note-preview">${preview}</div>`}
          <div class="note-meta">
            ${ownerInfo}
            ${sharesInfo}
            <span>Bearbeitet ${formatDateTimeDE(n.updated_at)}${n.updated_by_name ? ' von ' + esc(n.updated_by_name) : ''}</span>
          </div>
        </div>
        <div class="note-actions">
          <button class="btn btn-sm note-erinnern-btn${(n.erinnerungen || []).some(e => e.stand === 'wartet') ? ' note-erinnern-aktiv' : ''}" data-id="${n.id}" title="Meine Erinnerungen" aria-label="Meine Erinnerungen an „${esc(n.title)}“">&#128276;</button>
          ${oeffnenBtn}
          ${isOwner ? `<button class="btn btn-sm note-share-btn" data-id="${n.id}" title="Freigabe">&#128101;</button>` : ''}
          ${isOwner ? `<button class="btn btn-sm note-gaeste-btn" data-id="${n.id}" title="Gäste von außerhalb" aria-label="Gäste von außerhalb">&#128279;</button>` : ''}
          ${isOwner ? `<button class="btn btn-sm note-offer-btn" data-id="${n.id}" title="Weitergeben">&#10145;</button>` : ''}
          ${isOwner ? `<button class="btn btn-sm btn-danger note-del-btn" data-id="${n.id}" title="L\u00f6schen">&times;</button>` : ''}
          ${!isOwner ? `<button class="btn btn-sm note-leave-btn" data-id="${n.id}" title="Freigabe verlassen (aus meiner Liste entfernen)">&#128682;</button>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}

/** Notiz zur gemeinsamen Bearbeitung öffnen — und merken, wohin „← Fertig" zurückführt. */
function notizOeffnen(id) {
  _notizListeZurueck = { scroll: window.scrollY || 0, ausListe: getRoute() === '/notes' };
  navigate('/notes/' + id);
}

function bindNoteEvents() {
  // Expand/Collapse auf Kachel-Klick
  document.querySelectorAll('.note-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.note-actions')) return;
      const noteId = Number(card.dataset.id);
      _expandedNoteId = (_expandedNoteId === noteId) ? null : noteId;
      const listEl = document.getElementById('note-list');
      if (listEl) {
        listEl.innerHTML = renderNoteList(filterNotizen());
        bindNoteEvents();
      }
    });
  });
  // 🔔 an der Karte: „Meine Erinnerungen" direkt aus der Übersicht (Alex, 02.10.2026) — ohne die Notiz zu öffnen
  // und ohne die Karte aufzuklappen. Danach still auffrischen, damit die Karte die nächste Erinnerung zeigt.
  document.querySelectorAll('.note-erinnern-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const n = _notizen.find(x => x.id === Number(btn.dataset.id));
      await ladeBetrieb();
      notizErinnerungenDialog(Number(btn.dataset.id), { titel: n ? n.title : '', nachAenderung: () => notizenAuffrischen() });
    });
  });
  document.querySelectorAll('.note-open-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      notizOeffnen(Number(btn.dataset.id));
    });
  });
  document.querySelectorAll('.note-del-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!(await confirmModal('Notiz wirklich l\u00f6schen?', { title: 'Notiz l\u00f6schen', okLabel: 'L\u00f6schen' }))) return;
      try {
        await api('DELETE', '/api/notes/' + btn.dataset.id);
        toast('Gel\u00f6scht', 'success');
        renderNotizen();
      } catch (err) { toast(err.message, 'error'); }
    });
  });
  document.querySelectorAll('.note-share-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const n = _notizen.find(x => x.id === Number(btn.dataset.id));
      if (n) showShareDialog(n);
    });
  });
  document.querySelectorAll('.note-gaeste-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const n = _notizen.find(x => x.id === Number(btn.dataset.id));
      if (n) notizGaesteDialog(n);
    });
  });
  document.querySelectorAll('.note-offer-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const n = _notizen.find(x => x.id === Number(btn.dataset.id));
      if (n) showOfferDialog(n);
    });
  });
  document.querySelectorAll('.note-leave-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!(await confirmModal('Diese geteilte Notiz aus deiner Liste entfernen? Der Eigentümer kann dich später wieder hinzufügen.', { title: 'Freigabe verlassen', okLabel: 'Entfernen' }))) return;
      try {
        await api('DELETE', '/api/notes/' + btn.dataset.id + '/share/self');
        toast('Aus deiner Liste entfernt', 'success');
        renderNotizen();
      } catch (err) { toast(err.message, 'error'); }
    });
  });
}

// Neue Notiz: nur der Titel — geschrieben wird danach in der gemeinsamen Bearbeitung, die sich gleich
// öffnet. Bestehende Notizen werden über „Öffnen" bearbeitet.
function showNoteForm() {
  const area = document.getElementById('note-form-area');
  if (!area) return;

  area.innerHTML = `
    <form id="note-form" class="note-form" style="margin-bottom:1rem;padding:1rem;border:1px solid var(--border);border-radius:8px;background:#f8fafc">
      <div class="form-group">
        <label for="nf-title">Titel *</label>
        <input type="text" id="nf-title" class="form-control" required>
      </div>
      <p class="form-hint" style="margin:0 0 .5rem">Danach öffnet sich die Notiz, und du schreibst direkt los — gespeichert wird von selbst.</p>
      <div style="display:flex;gap:0.5rem;margin-top:0.5rem">
        <button type="submit" class="btn btn-primary">Erstellen und öffnen</button>
        <button type="button" class="btn btn-outline" id="nf-cancel">Abbrechen</button>
      </div>
    </form>
  `;

  const nfEntwurf = 'notiz:neu';
  document.getElementById('nf-cancel').addEventListener('click', () => { entwurfLoeschen(nfEntwurf); renderNotizen(); });   // Abbrechen verwirft
  initDraftKeeper(document.getElementById('note-form'), nfEntwurf);

  document.getElementById('note-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', '/api/notes', { title: document.getElementById('nf-title').value.trim() });
      entwurfLoeschen(nfEntwurf);
      if (r && r.note) notizOeffnen(r.note.id);
      else renderNotizen();
    } catch (err) { toast(err.message, 'error'); }
  });

  document.getElementById('nf-title').focus();
}

async function showShareDialog(note) {
  let users = [], shares = [];
  try {
    const [uData, sData] = await Promise.all([
      api('GET', '/api/users/list'),
      api('GET', '/api/notes/' + note.id + '/shares')
    ]);
    users = (uData && uData.users) || [];
    shares = (sData && sData.shares) || [];
  } catch (e) { toast(e.message, 'error'); return; }

  // Owner aus Liste entfernen
  users = users.filter(u => u.id !== note.user_id);
  if (!users.length) { toast('Keine anderen Benutzer vorhanden', 'info'); return; }

  const shareMap = {};
  for (const s of shares) shareMap[s.user_id] = s.permission;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" style="max-width:500px">
      <div class="modal-header">
        <h3>Freigabe: ${esc(note.title)}</h3>
      </div>
      <div class="modal-body">
        <table class="share-matrix">
          <thead><tr><th>Benutzer</th><th style="text-align:center">Lesen</th><th style="text-align:center">Schreiben</th></tr></thead>
          <tbody>
            ${users.map(u => {
              const perm = shareMap[u.id] || '';
              return `<tr data-uid="${u.id}">
                <td>${esc(u.name)}</td>
                <td style="text-align:center"><input type="checkbox" class="share-read" data-uid="${u.id}" ${perm === 'read' || perm === 'write' ? 'checked' : ''}></td>
                <td style="text-align:center"><input type="checkbox" class="share-write" data-uid="${u.id}" ${perm === 'write' ? 'checked' : ''}></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      <div class="modal-footer" style="display:flex;gap:0.5rem;justify-content:flex-end;padding:1rem">
        <button class="btn btn-outline" id="share-cancel">Abbrechen</button>
        <button class="btn btn-primary" id="share-save">Speichern</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  // Write angehakt → Read automatisch mit
  overlay.querySelectorAll('.share-write').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) {
        overlay.querySelector(`.share-read[data-uid="${cb.dataset.uid}"]`).checked = true;
      }
    });
  });
  // Read abgehakt → Write automatisch aus
  overlay.querySelectorAll('.share-read').forEach(cb => {
    cb.addEventListener('change', () => {
      if (!cb.checked) {
        overlay.querySelector(`.share-write[data-uid="${cb.dataset.uid}"]`).checked = false;
      }
    });
  });

  const aufraeumen = dialogBarrierefrei(overlay, () => close());
  const close = () => { overlay.remove(); aufraeumen(); };
  klickDanebenSchliesst(overlay, () => close());
  overlay.querySelector('#share-cancel').addEventListener('click', close);
  overlay.querySelector('#share-save').addEventListener('click', async () => {
    const newShares = [];
    overlay.querySelectorAll('.share-read').forEach(cb => {
      if (cb.checked) {
        const uid = Number(cb.dataset.uid);
        const isWrite = overlay.querySelector(`.share-write[data-uid="${uid}"]`).checked;
        newShares.push({ user_id: uid, permission: isWrite ? 'write' : 'read' });
      }
    });
    try {
      await api('PUT', '/api/notes/' + note.id + '/shares', { shares: newShares });
      toast('Freigaben gespeichert', 'success');
      close();
      renderNotizen();
    } catch (err) { toast(err.message, 'error'); }
  });
}

// ─── Gäste von außerhalb (Etappe C, 27.09.2026) ─────────────────────────────────────────────
//
// Die Eigentümerin lädt Leute ohne Konto ein: Name, Lesen oder Schreiben, Passwort, freiwillig ein
// Ablaufdatum. Jeder Gast bekommt einen eigenen Link (/gast#<Kennung>). Das Passwort wird nur beim
// Setzen angezeigt — gespeichert ist es nur als Hash; später geht nur ein NEUES.
function gastLink(token) { return location.origin + '/gast#' + token; }

// Lesbares Zufallspasswort ohne verwechselbare Zeichen (0/O, 1/l/I)
function gastPasswortVorschlag() {
  const zeichen = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const z = new Uint32Array(12); crypto.getRandomValues(z);
  return Array.from(z, x => zeichen[x % zeichen.length]).join('').replace(/(.{4})(?=.)/g, '$1-');
}

async function kopieren(text, feld) {
  try { await navigator.clipboard.writeText(text); toast('Kopiert', 'success'); }
  catch (_) {
    if (feld) { feld.focus(); feld.select(); }
    toast('Bitte von Hand kopieren (der Browser erlaubt es hier nicht automatisch)', 'error');
  }
}

async function notizGaesteDialog(note) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal notiz-gaeste-dialog" style="max-width:560px">
      <div class="modal-header"><h3>Gäste: ${esc(note.title)}</h3></div>
      <div class="modal-body" id="gaeste-inhalt"><div class="loading"><div class="spinner"></div></div></div>
      <div class="modal-footer" style="display:flex;justify-content:flex-end;padding:1rem">
        <button class="btn btn-outline" id="gaeste-zu">Schließen</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const aufraeumen = dialogBarrierefrei(overlay, () => schliessen());
  const schliessen = () => { overlay.remove(); aufraeumen(); if (getRoute() === '/notes') notizenAuffrischen(); };   // 🔗-Zahl an der Karte
  klickDanebenSchliesst(overlay, schliessen);
  overlay.querySelector('#gaeste-zu').addEventListener('click', schliessen);
  const inhalt = overlay.querySelector('#gaeste-inhalt');
  const pfad = (x) => `/api/notes/${note.id}/gaeste${x || ''}`;

  // Link + Passwort EINMAL zeigen (nach dem Einladen oder einem neuen Passwort)
  let zugang = null;
  // Welche Gäste gerade zum Bearbeiten aufgeklappt sind — bleibt über das Neuzeichnen erhalten
  const offen = new Set();
  const zugangHtml = () => !zugang ? '' : `
    <div class="gast-zugang" role="status">
      <p><strong>Zugang für ${esc(zugang.name)}</strong></p>
      <label class="gast-zugang-zeile">Link <input class="form-control" id="gz-link" readonly value="${esc(gastLink(zugang.token))}">
        <button type="button" class="btn btn-outline btn-sm" data-kopie="gz-link">Kopieren</button>
        ${navigator.share ? '<button type="button" class="btn btn-outline btn-sm" id="gz-teilen">Teilen</button>' : ''}</label>
      <label class="gast-zugang-zeile">Passwort <input class="form-control" id="gz-pw" readonly value="${esc(zugang.passwort)}">
        <button type="button" class="btn btn-outline btn-sm" data-kopie="gz-pw">Kopieren</button></label>
      <p class="gast-hinweis">Schick Link und Passwort auf <strong>getrennten Wegen</strong> — z. B. den Link per E-Mail, das Passwort per SMS oder Anruf.
        Das Passwort wird nur jetzt angezeigt; später kannst du nur ein neues vergeben.</p>
    </div>`;

  async function zeichnen() {
    let d;
    try { d = await api('GET', pfad()); } catch (e) { inhalt.innerHTML = `<p class="text-danger">${esc(e.message)}</p>`; return; }
    if (!d) return;
    const heute = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).slice(0, 10);
    // Übersicht: je Gast EINE Zeile; Antippen klappt genau diesen Gast zum Bearbeiten auf
    // (Alex, 27.09.2026: „Wie und wo kann ich Gäste auswählen und dann bearbeiten?")
    const zeile = (g) => {
      const zustand = [g.gesperrt ? '<span class="badge badge-danger">gesperrt (falsche Passwörter)</span>' : '',
        g.abgelaufen ? '<span class="badge badge-danger">abgelaufen</span>' : '',
        g.zuletzt_da ? `<span>zuletzt da ${esc(formatDateTimeDE(g.zuletzt_da))}</span>` : '<span>noch nie da</span>',
        g.ablauf && !g.abgelaufen ? `<span>gültig bis ${esc(formatDateDE(g.ablauf))}</span>` : ''].filter(Boolean).join(' · ');
      return `<li class="gast-zeile" data-gid="${g.id}"><details${offen.has(g.id) ? ' open' : ''}>
        <summary class="gast-zeile-kopf">
          <span class="gast-zeile-name"><strong>${esc(g.name)}</strong> <span class="gast-zusatz">(Gast)</span>
            <span class="badge ${g.permission === 'write' ? 'badge-chef' : 'badge-mitarbeiter'}">${g.permission === 'write' ? 'Schreiben' : 'Lesen'}</span></span>
          <span class="gast-zeile-zustand">${zustand}</span>
        </summary>
        <div class="gast-zeile-bearbeiten">
        <div class="gast-zeile-felder">
          <label>Darf <select class="form-control gast-recht" aria-label="Recht für ${esc(g.name)}">
            <option value="read" ${g.permission === 'read' ? 'selected' : ''}>Lesen</option>
            <option value="write" ${g.permission === 'write' ? 'selected' : ''}>Schreiben</option></select></label>
          <label>Gültig bis <input type="date" class="form-control gast-ablauf" min="${heute}" value="${esc(g.ablauf || '')}" aria-label="Gültig bis für ${esc(g.name)}"></label>
        </div>
        <div class="gast-zeile-knoepfe">
          <button type="button" class="btn btn-outline btn-sm gast-link-kopieren">Link kopieren</button>
          <button type="button" class="btn btn-outline btn-sm gast-neues-pw">Neues Passwort</button>
          <button type="button" class="btn btn-danger btn-sm gast-entfernen">Entfernen</button>
        </div>
        </div>
      </details></li>`;
    };
    inhalt.innerHTML = `
      ${zugangHtml()}
      ${!d.erlaubt ? '<p class="gast-hinweis gast-hinweis--warnung">Gastzugänge sind in den Einstellungen der Firma abgeschaltet. Bestehende Zugänge gelten erst wieder, wenn sie eingeschaltet werden.</p>' : ''}
      ${d.gaeste.length ? `<div class="gast-liste-kopf"><h4>Gäste dieser Notiz (${d.gaeste.length})</h4><span class="gast-hinweis">Zum Bearbeiten auf einen Gast tippen.</span></div>
        <ul class="gast-liste">${d.gaeste.map(zeile).join('')}</ul>` : '<p class="gast-hinweis">Noch keine Gäste. Gäste brauchen kein Konto — sie bekommen einen Link und ein Passwort.</p>'}
      ${d.erlaubt ? `<details class="gast-neu-klappe"${d.gaeste.length ? '' : ' open'}>
        <summary class="btn btn-outline btn-sm">＋ ${d.gaeste.length ? 'Weiteren Gast einladen' : 'Gast einladen'}</summary>
        <form class="gast-neu" id="gast-neu" autocomplete="off">
        <h4>Gast einladen</h4>
        <label>Name <input class="form-control" id="gn-name" maxlength="40" placeholder="z. B. Herr Maier, Architekt" required></label>
        <fieldset class="gast-recht-wahl"><legend>Darf</legend>
          <label><input type="radio" name="gn-recht" value="read" checked> Lesen</label>
          <label><input type="radio" name="gn-recht" value="write"> Schreiben</label></fieldset>
        <label>Passwort <span class="gast-pw-zeile"><input class="form-control" id="gn-pw" minlength="${d.passwortMin}" required>
          <button type="button" class="btn btn-outline btn-sm" id="gn-vorschlag">Vorschlagen</button></span></label>
        <label>Gültig bis <small>(freiwillig)</small> <input type="date" class="form-control" id="gn-ablauf" min="${heute}"></label>
        <button type="submit" class="btn btn-primary">Gast einladen</button>
      </form></details>` : ''}`;
    inhalt.querySelectorAll('.gast-zeile details').forEach(det => det.addEventListener('toggle', () => {
      const id = Number(det.closest('.gast-zeile').dataset.gid);
      if (det.open) offen.add(id); else offen.delete(id);
    }));

    inhalt.querySelectorAll('[data-kopie]').forEach(b => b.addEventListener('click', () => {
      const f = document.getElementById(b.dataset.kopie); kopieren(f.value, f);
    }));
    const teilen = inhalt.querySelector('#gz-teilen');
    if (teilen) teilen.addEventListener('click', () => navigator.share({ title: note.title, url: gastLink(zugang.token) }).catch(() => {}));
    const vorschlag = inhalt.querySelector('#gn-vorschlag');
    if (vorschlag) vorschlag.addEventListener('click', () => { inhalt.querySelector('#gn-pw').value = gastPasswortVorschlag(); });
    const form = inhalt.querySelector('#gast-neu');
    if (form) form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const passwort = inhalt.querySelector('#gn-pw').value;
      try {
        const r = await api('POST', pfad(), { name: inhalt.querySelector('#gn-name').value.trim(),
          permission: (inhalt.querySelector('input[name="gn-recht"]:checked') || {}).value || 'read',
          passwort, ablauf: inhalt.querySelector('#gn-ablauf').value || null });
        zugang = { name: r.gast.name, token: r.gast.token, passwort };
        toast('Gast eingeladen', 'success');
        zeichnen();
      } catch (e) { toast(e.message, 'error'); }
    });
    for (const li of inhalt.querySelectorAll('.gast-zeile')) {
      const g = d.gaeste.find(x => x.id === Number(li.dataset.gid));
      const aendern = async (daten, meldung) => {
        try { await api('PUT', pfad('/' + g.id), daten); toast(meldung, 'success'); zeichnen(); } catch (e) { toast(e.message, 'error'); zeichnen(); }
      };
      li.querySelector('.gast-recht').addEventListener('change', (e) => aendern({ permission: e.target.value },
        e.target.value === 'write' ? `${g.name} darf jetzt schreiben` : `${g.name} darf jetzt nur noch lesen`));
      li.querySelector('.gast-ablauf').addEventListener('change', (e) => aendern({ ablauf: e.target.value || null },
        e.target.value ? `Gültig bis ${formatDateDE(e.target.value)}` : 'Ohne Ablaufdatum'));
      li.querySelector('.gast-link-kopieren').addEventListener('click', () => kopieren(gastLink(g.token)));
      li.querySelector('.gast-neues-pw').addEventListener('click', async () => {
        const pw = await promptModal(`Neues Passwort für ${g.name}. Wer gerade mit dem alten drin ist, fliegt sofort raus — nur dieser Gast.`,
          { title: 'Neues Passwort', defaultValue: gastPasswortVorschlag(), multiline: false, okLabel: 'Passwort setzen', required: true });
        if (!pw) return;
        try {
          await api('PUT', pfad('/' + g.id + '/passwort'), { passwort: pw });
          zugang = { name: g.name, token: g.token, passwort: pw };
          toast('Neues Passwort gesetzt', 'success');
          zeichnen();
        } catch (e) { toast(e.message, 'error'); }
      });
      li.querySelector('.gast-entfernen').addEventListener('click', async () => {
        if (!(await confirmModal(`${g.name} entfernen? Der Link gilt dann nicht mehr, und wer gerade drin ist, fliegt sofort raus.`, { title: 'Gast entfernen', okLabel: 'Entfernen' }))) return;
        try { await api('DELETE', pfad('/' + g.id)); toast(`${g.name} entfernt`, 'success'); offen.delete(g.id); if (zugang && zugang.token === g.token) zugang = null; zeichnen(); }
        catch (e) { toast(e.message, 'error'); }
      });
    }
  }
  zeichnen();
}

async function showOfferDialog(note) {
  let users = [];
  try {
    const uData = await api('GET', '/api/users/list');
    users = (uData && uData.users) || [];
  } catch (e) { toast(e.message, 'error'); return; }

  users = users.filter(u => u.id !== note.user_id);
  if (!users.length) { toast('Keine anderen Benutzer vorhanden', 'info'); return; }

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" style="max-width:400px">
      <div class="modal-header">
        <h3>Notiz weitergeben</h3>
      </div>
      <div class="modal-body">
        <p style="margin-bottom:0.75rem;color:var(--text-light);font-size:0.85rem">W\u00e4hle Empf\u00e4nger f\u00fcr eine Kopie von "${esc(note.title)}":</p>
        ${users.map(u => `
          <label style="display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0;cursor:pointer">
            <input type="checkbox" class="offer-user-cb" value="${u.id}">
            <span>${esc(u.name)}</span>
          </label>
        `).join('')}
      </div>
      <div class="modal-footer" style="display:flex;gap:0.5rem;justify-content:flex-end;padding:1rem">
        <button class="btn btn-outline" id="offer-cancel">Abbrechen</button>
        <button class="btn btn-primary" id="offer-send">Senden</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const aufraeumen = dialogBarrierefrei(overlay, () => close());
  const close = () => { overlay.remove(); aufraeumen(); };
  klickDanebenSchliesst(overlay, () => close());
  overlay.querySelector('#offer-cancel').addEventListener('click', close);
  overlay.querySelector('#offer-send').addEventListener('click', async () => {
    const userIds = [];
    overlay.querySelectorAll('.offer-user-cb:checked').forEach(cb => userIds.push(Number(cb.value)));
    if (!userIds.length) { toast('Bitte mindestens einen Empf\u00e4nger w\u00e4hlen', 'error'); return; }
    try {
      await api('POST', '/api/notes/' + note.id + '/offer', { user_ids: userIds });
      toast('Notiz angeboten', 'success');
      close();
    } catch (err) { toast(err.message, 'error'); }
  });
}

