// --- Vorrat („Bitte mitbringen") und Tagesnotizen ---
// Vorrat: Das Team bittet („Windeln gehen zur Neige"), die Eltern haken „gebracht" ab, das Team bestätigt.
// Tagesnotiz: kurzer Bericht je Kind und Tag — das Team schreibt, die Eltern lesen. (routes/tag.js)

/** Um etwas bitten (Team): ein Text, ein oder mehrere Kinder. Liefert true, wenn angelegt wurde. */
async function vorratFormular(vorgabeKindId) {
  let kinder, betrieb;
  try { [kinder, betrieb] = await Promise.all([api('GET', '/api/kinder'), ladeBetrieb()]); } catch (e) { toast(e.message, 'error'); return false; }
  kinder = ((kinder && kinder.kinder) || []).filter(k => k.in_betreuung);
  if (!kinder.length) { toast('Es ist noch kein Kind angelegt.', 'error'); return false; }
  return !!(await formDialog({
    titel: 'Bitte mitbringen',
    okLabel: 'Bitten',
    inhalt: `
      <div class="form-group"><label for="vr-text">Was wird gebraucht?</label>
        <input type="text" class="form-control" id="vr-text" maxlength="120" placeholder="z. B. Windeln" autocomplete="off">
        <div class="chips">${(betrieb.vorrat_vorschlaege || []).map(v => `<button type="button" class="chip" data-text="${esc(v)}">${esc(v)}</button>`).join('')}</div></div>
      <div class="form-group"><span class="form-label">Für wen?</span>
        <div class="kind-wahl">
          <label class="wahl wahl--alle"><input type="checkbox" id="vr-alle"> <strong>alle Kinder</strong></label>
          ${kinder.map(k => `<label class="wahl"><input type="checkbox" class="vr-kind" value="${k.id}"${Number(vorgabeKindId) === k.id ? ' checked' : ''}> ${kindKreis(k, 22)} ${esc(k.name)}</label>`).join('')}
        </div></div>
      <p class="push-hint">Die Eltern bekommen eine Meldung und sehen die Bitte auf ihrer Startseite, bis sie „gebracht" abhaken.</p>`,
    nachAufbau: (box) => {
      box.querySelectorAll('[data-text]').forEach(c => c.addEventListener('click', () => { box.querySelector('#vr-text').value = c.dataset.text; }));
      const alle = box.querySelector('#vr-alle'), einzeln = [...box.querySelectorAll('.vr-kind')];
      alle.addEventListener('change', () => einzeln.forEach(e => { e.checked = alle.checked; }));
      einzeln.forEach(e => e.addEventListener('change', () => { alle.checked = einzeln.every(x => x.checked); }));
    },
    beiOk: async (box) => {
      const ids = [...box.querySelectorAll('.vr-kind:checked')].map(e => Number(e.value));
      if (!feld(box, 'vr-text')) { box.fehler('Bitte gib an, was gebraucht wird.'); return false; }
      if (!ids.length) { box.fehler('Bitte wähle mindestens ein Kind.'); return false; }
      const r = await api('POST', '/api/vorrat', { text: feld(box, 'vr-text'), kind_ids: ids });
      toast(r.angelegt ? `Bitte an ${r.angelegt} ${r.angelegt === 1 ? 'Familie' : 'Kinder'} verschickt${r.schon_offen ? ` (${r.schon_offen} war schon offen)` : ''}` : 'Das ist schon offen — nichts Neues angelegt.', r.angelegt ? 'success' : 'info');
      return true;
    },
  }));
}

async function renderVorrat() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'vorrat');
  bindLayout();
  const d = await seiteLaden(() => api('GET', '/api/vorrat'), () => renderVorrat());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const team = istTeam();
  const je = (status) => d.vorrat.filter(v => v.status === status);
  const zeile = (v) => `<div class="vorrat-zeile vorrat-zeile--${v.status}" data-id="${v.id}" data-kind="${v.kind_id}">
      ${kindKreis({ id: v.kind_id, vorname: v.vorname }, 30)}
      <div class="vorrat-text"><strong>${esc(v.text)}</strong> <span class="vorrat-kind">für ${esc(v.kind)}</span>
        <div class="vorrat-meta">${v.status === 'offen' ? `gebeten von ${esc(v.von || 'der Betreuung')}`
          : v.status === 'gebracht' ? `gebracht von ${esc(v.gebracht_von || '')} um ${uhrVonStempel(v.gebracht_am)} Uhr`
          : 'erledigt'}</div></div>
      <span class="vorrat-knoepfe">
        ${v.status === 'offen' ? `<button class="btn btn-sm btn-primary" data-akt="gebracht">${team ? 'Ist da &#10003;' : 'Gebracht &#10003;'}</button>` : ''}
        ${v.status === 'gebracht' && team ? '<button class="btn btn-sm btn-primary" data-akt="erledigt">Angekommen &#10003;</button><button class="btn btn-sm btn-outline" data-akt="offen">Fehlt noch</button>' : ''}
        ${v.status === 'gebracht' && !team ? '<button class="btn btn-sm btn-outline" data-akt="offen">Doch nicht</button>' : ''}
        ${team && v.status !== 'erledigt' ? '<button class="btn btn-sm btn-outline" data-akt="loeschen" aria-label="Bitte löschen">&#128465;</button>' : ''}
      </span></div>`;
  const offen = je('offen'), gebracht = je('gebracht'), erledigt = je('erledigt');
  main.innerHTML = `<div class="seite">
    ${seitenKopf(`&#129530; ${team ? 'Vorrat' : 'Bitte mitbringen'}`, team ? '<button class="btn btn-primary" id="vorrat-neu">Um etwas bitten</button>' : '')}
    ${team && gebracht.length ? `<div class="card card--aufgabe"><h3>Mitgebracht — bitte abhaken</h3>${gebracht.map(zeile).join('')}</div>` : ''}
    <div class="card"><h3>${team ? 'Offene Bitten' : 'Das fehlt noch'}</h3>
      ${offen.map(zeile).join('') || leerHtml(team ? 'Zurzeit ist nichts offen.' : 'Zurzeit fehlt nichts — danke!')}</div>
    ${!team && gebracht.length ? `<div class="card"><h3>Gebracht</h3>${gebracht.map(zeile).join('')}<p class="push-hint">Die Betreuung hakt das ab, sobald es angekommen ist.</p></div>` : ''}
    ${erledigt.length ? `<details class="card"><summary>Erledigt in den letzten Wochen (${erledigt.length})</summary>${erledigt.map(zeile).join('')}</details>` : ''}
  </div>`;
  document.getElementById('vorrat-neu')?.addEventListener('click', async () => { if (await vorratFormular()) renderVorrat(); });
  main.querySelectorAll('[data-akt]').forEach(b => b.addEventListener('click', async () => {
    const id = b.closest('[data-id]').dataset.id;
    b.disabled = true;
    try {
      if (b.dataset.akt === 'loeschen') {
        if (!(await confirmModal('Diese Bitte löschen? Die Eltern sehen sie dann nicht mehr.', { okLabel: 'Löschen' }))) { b.disabled = false; return; }
        await api('DELETE', `/api/vorrat/${id}`);
      } else await api('POST', `/api/vorrat/${id}/${b.dataset.akt}`);
      if (b.dataset.akt === 'gebracht' && !team) toast('Danke — die Betreuung weiß Bescheid.', 'success');
      renderVorrat();
    } catch (e) { toast(e.message, 'error'); renderVorrat(); }
  }));
  const ziel = zielNehmen('vorrat');
  if (ziel) hervorheben(main.querySelector(`.vorrat-zeile[data-kind="${ziel.id}"]`));
}

// ── Tagesnotizen ──────────────────────────────────────────────────────────────────────────────
let _tnTag = null;   // Team: der Tag, der gerade geschrieben wird

/** Tagesnotiz eines Kindes schreiben (Team). Liefert true, wenn gespeichert wurde. */
async function tagesnotizFormular(kind, datum, vorhandene) {
  const n = vorhandene || {};
  return !!(await formDialog({
    titel: `Tagesnotiz für ${kind.vorname || kind.name} — ${tagNah(datum)}`,
    inhalt: `
      <div class="form-group"><span class="form-label">Gegessen</span>
        <div class="wahl-reihe">${[['', 'keine Angabe'], ['gut', 'gut'], ['mittel', 'mittel'], ['wenig', 'wenig'], ['nichts', 'nichts']].map(([w, t]) => `<label class="wahl"><input type="radio" name="tn-essen" value="${w}"${(n.essen || '') === w ? ' checked' : ''}> ${t}</label>`).join('')}</div></div>
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="tn-von">Geschlafen von</label><input type="time" class="form-control" id="tn-von" value="${esc(n.schlaf_von || '')}"></div>
        <div class="form-group"><label for="tn-bis">bis</label><input type="time" class="form-control" id="tn-bis" value="${esc(n.schlaf_bis || '')}"></div>
      </div>
      <div class="form-group"><span class="form-label">Stimmung</span>
        <div class="wahl-reihe">${[['', 'keine Angabe'], ...Object.entries(STIMMUNG_TEXT)].map(([w, t]) => `<label class="wahl"><input type="radio" name="tn-stimmung" value="${w}"${(n.stimmung || '') === w ? ' checked' : ''}> ${t}</label>`).join('')}</div></div>
      <div class="form-group"><label for="tn-text">Ein paar Zeilen (freiwillig)</label>
        <textarea class="form-control" id="tn-text" rows="3" maxlength="2000" placeholder="z. B. Hat heute zum ersten Mal allein die Schuhe angezogen.">${esc(n.text || '')}</textarea></div>
      <p class="push-hint">Die Eltern bekommen beim ersten Speichern eine Meldung — späteres Ergänzen stört nicht noch einmal. Alles leer lassen entfernt die Notiz.</p>`,
    beiOk: async (box) => {
      await api('PUT', `/api/tagesnotizen/${kind.id}/${datum}`, {
        essen: (box.querySelector('input[name="tn-essen"]:checked') || {}).value || '', stimmung: (box.querySelector('input[name="tn-stimmung"]:checked') || {}).value || '',
        schlaf_von: feld(box, 'tn-von') || null, schlaf_bis: feld(box, 'tn-bis') || null, text: feld(box, 'tn-text') });
      toast('Gespeichert', 'success');
      return true;
    },
  }));
}

function tagesnotizHtml(n, mitName) {
  const kurz = tagesnotizKurz(n);
  return `<div class="tn-karte" data-kind="${n.kind_id}" data-datum="${n.datum}">
    ${mitName ? `<div class="tn-kopf">${kindKreis({ id: n.kind_id, vorname: n.kind }, 28)} <strong>${esc(n.kind)}</strong></div>` : ''}
    ${kurz ? `<div class="tn-kurz">${esc(kurz)}</div>` : ''}
    ${n.text ? `<div class="tn-text">${textHtml(n.text)}</div>` : ''}
  </div>`;
}

async function renderTagesnotizen() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'tagesnotizen');
  bindLayout();
  const heute = heuteIso();
  const team = istTeam();
  if (!_tnTag || _tnTag > heute) _tnTag = heute;
  const d = await seiteLaden(async () => {
    if (!team) { const n = await api('GET', `/api/tagesnotizen?von=${tagPlus(heute, -30)}&bis=${heute}`); return n ? { notizen: n.notizen } : null; }
    const [n, t] = await Promise.all([api('GET', `/api/tagesnotizen?von=${_tnTag}&bis=${_tnTag}`), api('GET', `/api/tag?datum=${_tnTag}`)]);
    return n ? { notizen: n.notizen, tag: t } : null;
  }, () => renderTagesnotizen());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;

  if (!team) {
    // Eltern: neueste zuerst, nach Tagen gegliedert. Der Besuch zählt als „gesehen".
    S.badges.tagesnotiz = 0; refreshBadges(); markSeen('tagesnotiz');
    const mehrere = new Set(d.notizen.map(n => n.kind_id)).size > 1;
    const tage = [...new Set(d.notizen.map(n => n.datum))];
    main.innerHTML = `<div class="seite">${seitenKopf('&#128211; Tagesnotizen')}
      ${tage.map(t => `<div class="card"><h3>${tagNah(t) === tagKurz(t) ? tagLang(t) : tagNah(t).charAt(0).toUpperCase() + tagNah(t).slice(1) + ', ' + tagKurz(t)}</h3>
        ${d.notizen.filter(n => n.datum === t).map(n => tagesnotizHtml(n, mehrere)).join('')}</div>`).join('')
        || `<div class="card">${leerHtml('In den letzten Wochen hat die Betreuung keine Tagesnotiz geschrieben.')}</div>`}
    </div>`;
    const ziel = zielNehmen('tagesnotiz');
    if (ziel) hervorheben(main.querySelector(`.tn-karte[data-kind="${ziel.id}"]${ziel.datum ? `[data-datum="${ziel.datum}"]` : ''}`));
    return;
  }

  // Team: ein Tag, eine Zeile je Kind in Betreuung — antippen zum Schreiben
  const je = new Map(d.notizen.map(n => [n.kind_id, n]));
  const kinder = (d.tag && d.tag.kinder) || [];
  main.innerHTML = `<div class="seite">${seitenKopf('&#128211; Tagesnotizen')}
    <div class="card">
      <div class="monat-wahl"><button class="btn btn-sm btn-outline" id="tn-zurueck" aria-label="Tag zurück">&lsaquo;</button>
        <strong>${tagLang(_tnTag)}</strong>
        <button class="btn btn-sm btn-outline" id="tn-vor" aria-label="Tag vor"${_tnTag >= heute ? ' disabled' : ''}>&rsaquo;</button>
        ${_tnTag !== heute ? '<button class="btn btn-sm btn-outline" id="tn-heute">heute</button>' : ''}</div>
      ${kinder.map(k => { const n = je.get(k.id); return `<div class="tn-zeile${k.abwesend ? ' tn-zeile--fehlt' : ''}" data-kind="${k.id}">
        ${kindKreis(k, 34)}
        <div class="tn-zeile-text"><strong>${esc(k.name)}</strong>${k.abwesend ? ` <span class="marke marke--${k.abwesend.art}">${ABW_TEXT[k.abwesend.art]}</span>` : ''}
          ${n ? `<div class="tn-kurz">${esc(tagesnotizKurz(n))}</div>${n.text ? `<div class="tn-text">${textHtml(n.text)}</div>` : ''}` : '<div class="tn-leer">noch keine Notiz</div>'}</div>
        <button class="btn btn-sm ${n ? 'btn-outline' : 'btn-primary'}" data-schreiben="${k.id}">${n ? 'Ändern' : 'Schreiben'}</button>
      </div>`; }).join('') || leerHtml('An diesem Tag ist kein Kind in Betreuung.')}
    </div></div>`;
  main.querySelectorAll('[data-schreiben]').forEach(b => b.addEventListener('click', async () => {
    const k = kinder.find(x => x.id === Number(b.dataset.schreiben));
    if (k && await tagesnotizFormular(k, _tnTag, je.get(k.id))) renderTagesnotizen();
  }));
  document.getElementById('tn-zurueck').addEventListener('click', () => { _tnTag = tagPlus(_tnTag, -1); renderTagesnotizen(); });
  document.getElementById('tn-vor').addEventListener('click', () => { _tnTag = tagPlus(_tnTag, 1); renderTagesnotizen(); });
  document.getElementById('tn-heute')?.addEventListener('click', () => { _tnTag = heute; renderTagesnotizen(); });
}
