// --- Aushänge (Schwarzes Brett) ---
// Der Weg der Betreuung zu ALLEN Eltern auf einmal (routes/bulletin.js).
//   * Das Team sieht an jedem Aushang den Lesestand je Familie — und wer noch fehlt.
//   * Eltern bestätigen mit einem Tipp, wenn der Aushang das verlangt; für die Familie genügt EINE Bestätigung.
//   * Krankheitshinweis: eine Vorlage OHNE Namen — das Formular bietet nur die Krankheit zur Auswahl an.

const KRANKHEITEN = ['Magen-Darm-Infekt', 'Hand-Fuß-Mund-Krankheit', 'Scharlach', 'Windpocken', 'Bindehautentzündung', 'Läuse', 'Grippe', 'Corona', 'Drei-Tage-Fieber', 'Ringelröteln'];

async function renderBulletin() {
  S.badges.bulletin = 0;
  refreshBadges();
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'bulletin');
  bindLayout();
  const data = await seiteLaden(() => api('GET', '/api/bulletin'), () => renderBulletin());
  if (!data) return;
  // Erst wenn man die Aushänge wirklich zu sehen bekommt: Zähler zurück, und (bei Eltern) „gesehen" vermerken
  api('POST', '/api/bulletin/gelesen').then(() => loadBadges()).catch(() => {});
  const entries = data.entries || [];
  const schreiben = darfAushang(), team = istTeam();
  const mainEl = document.querySelector('.main');
  if (!mainEl) return;
  const datum = (iso) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '';

  const lesestand = (b) => {
    const l = b.lesestand;
    if (!l) return '';
    if (!l.familien) return '<div class="aushang-stand aushang-stand--leer">Noch keine Familie hat ein Konto — niemand kann den Aushang in der App lesen.</div>';
    const erledigt = b.bestaetigen ? l.bestaetigt : l.gelesen;
    return `<div class="aushang-stand${erledigt === l.familien ? ' aushang-stand--alle' : ''}">
      <div class="aushang-balken" role="img" aria-label="${erledigt} von ${l.familien} Familien"><span style="width:${Math.round(erledigt / l.familien * 100)}%"></span></div>
      <span>${b.bestaetigen ? `<strong>${l.bestaetigt} von ${l.familien}</strong> Familien haben bestätigt · gesehen: ${l.gelesen}` : `<strong>${l.gelesen} von ${l.familien}</strong> Familien haben es gesehen`}</span>
      ${l.offen.length ? `<details class="aushang-offen"><summary>Es ${l.offen.length === 1 ? 'fehlt' : 'fehlen'} noch ${l.offen.length}</summary>${l.offen.map(esc).join(', ')}</details>` : ''}</div>`;
  };
  const bestaetigung = (b) => {
    if (!b.bestaetigen || team || b.darf_bestaetigen === false) return '';
    return b.bestaetigt
      ? `<div class="aushang-bestaetigt">&#10003; Zur Kenntnis genommen${b.bestaetigt.von ? ' von ' + esc(b.bestaetigt.von) : ''}</div>`
      : `<div class="aushang-bitte"><span>Bitte bestätige, dass du diesen Aushang gelesen hast.</span>
          <button class="btn btn-primary" data-bestaetigen="${b.id}">Zur Kenntnis genommen &#10003;</button></div>`;
  };
  const karten = entries.map(b => `<div class="bulletin-card${b.is_unread ? ' bulletin-card--unread' : ''}${b.art === 'krankheit' ? ' bulletin-card--krankheit' : ''}" data-id="${b.id}">
      <div class="bulletin-header">
        <h3 class="bulletin-title">${b.art === 'krankheit' ? '&#129298; ' : ''}${esc(b.title)}
          ${b.nur_team ? '<span class="marke">nur Team</span>' : ''}${b.bestaetigen && team ? '<span class="marke marke--info">mit Bestätigung</span>' : ''}${b.is_unread ? '<span class="marke marke--offen">neu</span>' : ''}</h3>
        ${schreiben ? `<div class="bulletin-actions">
          <button class="btn btn-sm edit-bulletin" data-id="${b.id}" title="Bearbeiten" aria-label="Aushang ${esc(b.title)} bearbeiten">&#9998;</button>
          <button class="btn btn-sm del-btn del-bulletin" data-id="${b.id}" title="Löschen" aria-label="Aushang ${esc(b.title)} löschen">&times;</button>
        </div>` : ''}
      </div>
      ${b.text ? `<div class="bulletin-text">${esc(b.text)}</div>` : ''}
      ${bestaetigung(b)}
      <div class="bulletin-meta">
        <span>${b.author_id ? `<span class="person-mit-bild">${avatarHtml({ id: b.author_id, name: b.author_name }, 18, 'initialen')}</span>` : ''}${esc(b.author_name)}</span>
        <span>${datum(datumAusZeitstempel(b.created_at))}</span>
        ${b.event_date ? `<span>&#128197; betrifft den ${datum(b.event_date)}</span>` : ''}
        ${b.auto_delete_date && team ? `<span>&#128465; hängt bis ${datum(b.auto_delete_date)}</span>` : ''}
      </div>
      ${lesestand(b)}
    </div>`).join('');

  mainEl.innerHTML = `<div class="seite">
    ${seitenKopf('&#128204; Aushänge', schreiben ? '<a class="btn btn-primary" href="#/bulletin/new">Neuer Aushang</a>' : '')}
    <div class="bulletin-list">${karten || `<div class="card">${leerHtml('Zurzeit hängt nichts aus.')}</div>`}</div>
  </div>`;
  avatareLaden(mainEl);

  const ziel = zielNehmen('aushang');
  if (ziel) hervorheben(mainEl.querySelector(`.bulletin-card[data-id="${ziel.id}"]`));

  mainEl.querySelectorAll('[data-bestaetigen]').forEach(btn => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try { await api('POST', `/api/bulletin/${btn.dataset.bestaetigen}/bestaetigen`); toast('Danke — bestätigt.', 'success'); renderBulletin(); }
    catch (e) { toast(e.message, 'error'); btn.disabled = false; }
  }));
  mainEl.querySelectorAll('.edit-bulletin').forEach(btn => btn.addEventListener('click', () => navigate('/bulletin/edit/' + btn.dataset.id)));
  mainEl.querySelectorAll('.del-bulletin').forEach(btn => btn.addEventListener('click', async () => {
    if (!(await confirmModal('Diesen Aushang wirklich löschen? Er verschwindet für alle — auch die Lesebestätigungen.', { title: 'Aushang löschen', okLabel: 'Löschen' }))) return;
    try { await api('DELETE', '/api/bulletin/' + btn.dataset.id); toast('Aushang gelöscht', 'success'); renderBulletin(); }
    catch (e) { toast(e.message, 'error'); }
  }));
}

async function renderBulletinForm(editId) {
  if (!darfAushang()) { navigate('/bulletin'); return; }
  let entry = null;
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'bulletin');
  bindLayout();
  document.getElementById('fab-new')?.remove();   // „+" gehört zur Übersicht
  if (editId) {
    const data = await seiteLaden(() => api('GET', '/api/bulletin'), () => renderBulletinForm(editId));
    if (!data) return;
    entry = (data.entries || []).find(e => e.id === Number(editId));
    // Ist der Aushang inzwischen weg (abgelaufen oder gelöscht), darf das Formular NICHT stillschweigend in den
    // Anlege-Modus kippen — sonst tippt man in ein scheinbares „Bearbeiten" und erzeugt einen zweiten Aushang.
    if (!entry) { toast('Diesen Aushang gibt es nicht mehr.', 'error'); navigate('/bulletin'); return; }
  }
  const mainEl = document.querySelector('.main');
  if (!mainEl) return;
  const e = entry || { art: 'info' };
  const heute = heuteIso();
  mainEl.innerHTML = `<div class="seite">
    <div class="card">
      <h2 style="margin-bottom:1rem">${entry ? 'Aushang bearbeiten' : 'Neuer Aushang'}</h2>
      <form id="bulletin-form">
        ${entry ? '' : `<div class="form-group"><span class="form-label">Worum geht es?</span>
          <div class="wahl-reihe"><label class="wahl"><input type="radio" name="bf-art" value="info"${e.art !== 'krankheit' ? ' checked' : ''}> &#128204; Mitteilung</label>
            <label class="wahl"><input type="radio" name="bf-art" value="krankheit"${e.art === 'krankheit' ? ' checked' : ''}> &#129298; Krankheit in der Gruppe</label></div></div>
          <div class="form-group" id="bf-krankheit-gruppe" hidden><label for="bf-krankheit">Welche Krankheit?</label>
            <select class="form-control" id="bf-krankheit"><option value="">— bitte wählen —</option>${KRANKHEITEN.map(k => `<option>${k}</option>`).join('')}<option value="andere">andere …</option></select>
            <div class="push-hint">Daraus entsteht ein Text <strong>ohne Namen</strong> — wer erkrankt ist, gehört nicht ans Brett. Du kannst ihn danach anpassen.</div></div>`}
        <div class="form-group"><label for="bf-title">Überschrift *</label>
          <input type="text" class="form-control" id="bf-title" maxlength="200" required value="${esc(e.title || '')}"></div>
        <div class="form-group"><label for="bf-text">Text</label>
          <textarea class="form-control" id="bf-text" rows="6" maxlength="20000">${esc(e.text || '')}</textarea></div>
        <div class="form-row" style="grid-template-columns:1fr 1fr">
          <div class="form-group"><label for="bf-event">Betrifft den (freiwillig)</label><input type="date" class="form-control" id="bf-event" value="${esc(e.event_date || '')}"></div>
          <div class="form-group"><label for="bf-auto">Hängt bis (danach verschwindet er von selbst)</label><input type="date" class="form-control" id="bf-auto" min="${heute}" value="${esc(e.auto_delete_date || '')}"></div>
        </div>
        <label class="wahl wahl--zeile" id="bf-bestaetigen-zeile"><input type="checkbox" id="bf-bestaetigen"${e.bestaetigen ? ' checked' : ''}> Die Eltern sollen bestätigen, dass sie es gelesen haben</label>
        <label class="wahl wahl--zeile"><input type="checkbox" id="bf-team"${e.nur_team ? ' checked' : ''}> Nur fürs Team (Eltern sehen den Aushang nicht)</label>
        <p class="push-hint" id="bf-wer"></p>
        <div class="error-msg" id="bf-fehler" role="alert"></div>
        <div class="form-knoepfe">
          <button type="submit" class="btn btn-primary">${entry ? 'Speichern' : 'Aushängen'}</button>
          <button type="button" class="btn btn-outline" id="bf-abbrechen">Abbrechen</button>
        </div>
      </form>
    </div></div>`;

  const $ = (id) => document.getElementById(id);
  const entwurf = 'aushang:' + (editId || 'neu');
  const abgleich = () => {
    const team = $('bf-team').checked;
    $('bf-bestaetigen-zeile').hidden = team;
    $('bf-wer').textContent = team ? 'Geht nur ans Team.' : 'Alle Eltern und das Team bekommen eine Meldung und sehen den Aushang, bis er abläuft oder gelöscht wird.';
  };
  $('bf-team').addEventListener('change', abgleich); abgleich();
  // Krankheitshinweis: Überschrift, Text und Ablauf vorbelegen — aber nur in Felder, die noch leer sind
  const vorlage = () => {
    const krank = (document.querySelector('input[name="bf-art"]:checked') || {}).value === 'krankheit';
    $('bf-krankheit-gruppe').hidden = !krank;
    const was = $('bf-krankheit').value;
    if (!krank || !was) return;
    const name = was === 'andere' ? 'einer ansteckenden Krankheit' : was;
    $('bf-title').value = was === 'andere' ? 'Hinweis: Erkrankung in der Gruppe' : `${was} in der Gruppe`;
    $('bf-text').value = `In unserer Gruppe ist ein Fall von ${name} aufgetreten.\n\nBitte achtet in den nächsten Tagen auf Anzeichen bei eurem Kind und lasst es im Zweifel zu Hause. Wenn ihr unsicher seid, sprecht uns gern an.`;
    if (!$('bf-auto').value) $('bf-auto').value = tagPlus(heute, 14);
  };
  document.querySelectorAll('input[name="bf-art"]').forEach(r => r.addEventListener('change', vorlage));
  $('bf-krankheit')?.addEventListener('change', vorlage);

  initDraftKeeper($('bulletin-form'), entwurf);
  $('bf-abbrechen').addEventListener('click', () => { entwurfLoeschen(entwurf); navigate('/bulletin'); });
  $('bulletin-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fehler = $('bf-fehler'); fehler.style.display = 'none';
    const body = { title: $('bf-title').value.trim(), text: $('bf-text').value, event_date: $('bf-event').value || null, auto_delete_date: $('bf-auto').value || null,
      bestaetigen: $('bf-bestaetigen').checked, nur_team: $('bf-team').checked,
      art: entry ? entry.art : ((document.querySelector('input[name="bf-art"]:checked') || {}).value || 'info') };
    try {
      if (entry) await api('PUT', '/api/bulletin/' + entry.id, body); else await api('POST', '/api/bulletin', body);
      entwurfLoeschen(entwurf);
      toast(entry ? 'Gespeichert' : 'Aushang hängt', 'success');
      navigate('/bulletin');
    } catch (err) { fehler.textContent = err.message; fehler.style.display = 'block'; }
  });
}
