// --- Familien, Elternkonten und das Team ---
// „Familien": je Familie ihre Kinder und ihre Elternkonten — die Stelle, an der die Leitung ein neues Kind
// aufnimmt und den Eltern einen Zugang gibt. „Team": die Konten von Leitung und Betreuern mit ihren Rechten.
// Wer was darf, entscheidet der Server (routes/familien.js, routes/users.js); hier wird nur ein- und ausgeblendet.

const KONTO_RECHTE = [['can_bulletin', 'Aushänge verfassen'], ['can_termine', 'Kalender bearbeiten'], ['can_upload', 'Dokumente ablegen'], ['can_kinder', 'Familien und Kinder pflegen']];

/** Ein Passwort, das die Regeln erfüllt und sich am Telefon durchgeben lässt: Wort-Zahl-Wort mit Sonderzeichen. */
function passwortVorschlag() {
  const woerter = ['Sonne', 'Wolke', 'Apfel', 'Birne', 'Igel', 'Hase', 'Wiese', 'Stern', 'Mond', 'Biene', 'Ente', 'Fuchs', 'Blume', 'Regen', 'Garten', 'Tiger'];
  const zufall = (n) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
  return `${woerter[zufall(woerter.length)]}-${10 + zufall(90)}-${woerter[zufall(woerter.length)].toLowerCase()}!`;
}

/** Aus „Maria Sommer" wird der Vorschlag „maria.sommer" (ohne Umlaute und Sonderzeichen). */
function benutzernameVorschlag(name) {
  return String(name || '').trim().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 40);
}

/** Nach dem Anlegen oder Zurücksetzen: die Zugangsdaten EINMAL zeigen, zum Abschreiben oder Kopieren. */
async function zugangsdatenZeigen(name, username, passwort, anlass) {
  const text = `Zugang zu ${APP_NAME}\nAdresse: ${location.origin}\nBenutzername: ${username}\nPasswort: ${passwort}`;
  await formDialog({
    titel: anlass, okLabel: null, ohneFokus: true,
    inhalt: `<p>Gib <strong>${esc(name)}</strong> diese Zugangsdaten — sie werden <strong>nur jetzt</strong> angezeigt.</p>
      <div class="zugang-kasten"><div><span>Adresse</span><strong>${esc(location.origin)}</strong></div>
        <div><span>Benutzername</span><strong>${esc(username)}</strong></div><div><span>Passwort</span><strong class="zugang-passwort">${esc(passwort)}</strong></div></div>
      <button type="button" class="btn btn-outline btn-sm" id="zugang-kopieren">In die Zwischenablage kopieren</button>
      <p class="push-hint">Nach der ersten Anmeldung bittet die App, das Passwort zu ändern — danach kennt es nur noch ${esc(name)}.</p>`,
    nachAufbau: (box) => box.querySelector('#zugang-kopieren').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(text); toast('Kopiert', 'success'); } catch (_) { toast('Kopieren geht hier nicht — bitte abschreiben.', 'error'); }
    }),
  });
}

/**
 * Konto anlegen oder ändern. opts.team = ein Teamkonto (sonst Eltern), opts.familieId = Vorbelegung,
 * opts.familien = Auswahl. Liefert true, wenn gespeichert wurde.
 */
async function kontoFormular(alt, opts = {}) {
  const team = alt ? alt.role !== 'eltern' : !!opts.team;
  let familien = opts.familien;
  if (!team && !familien) { try { familien = ((await api('GET', '/api/familien')) || {}).familien || []; } catch (e) { toast(e.message, 'error'); return false; } }
  const vorschlag = passwortVorschlag();
  return !!(await formDialog({
    titel: alt ? `${alt.name} — Konto` : (team ? 'Neues Teamkonto' : 'Neues Elternkonto'),
    okLabel: alt ? 'Speichern' : 'Anlegen',
    inhalt: `
      <div class="form-group"><label for="ko-name">Name</label><input type="text" class="form-control" id="ko-name" maxlength="80" value="${esc(alt ? alt.name : '')}" placeholder="${team ? 'Vor- und Nachname' : 'z. B. Maria Sommer'}" autocomplete="off"></div>
      <div class="form-group"><label for="ko-user">Benutzername (damit meldet man sich an)</label><input type="text" class="form-control" id="ko-user" maxlength="40" value="${esc(alt ? alt.username : '')}" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
      ${team ? `<div class="form-group"><label for="ko-rolle">Rolle</label>
        <select class="form-control" id="ko-rolle"${alt && alt.id === S.user.id ? ' disabled' : ''}>
          <option value="betreuer"${alt && alt.role === 'betreuer' ? ' selected' : ''}>Betreuer/in — macht den Betreuungstag, mit einzelnen Rechten</option>
          <option value="leitung"${alt && alt.role === 'leitung' ? ' selected' : ''}>Leitung — verwaltet alles</option>
          ${isAdmin() ? `<option value="admin"${alt && alt.role === 'admin' ? ' selected' : ''}>Administrator — Technik, Protokoll</option>` : ''}
        </select></div>
        <div class="form-group" id="ko-rechte"><span class="form-label">Zusätzliche Rechte</span>
          ${KONTO_RECHTE.map(([k, n]) => `<label class="wahl wahl--zeile"><input type="checkbox" class="ko-recht" value="${k}"${alt && alt[k] ? ' checked' : ''}> ${n}</label>`).join('')}
          <div class="push-hint">Ohne Haken: Anwesenheit, Tagesnotizen, Vorrat, Nachrichten und Krankmeldungen — der Betreuungstag eben.</div></div>`
      : `<div class="form-group"><label for="ko-familie">Familie</label>
        <select class="form-control" id="ko-familie">${(familien || []).map(f => `<option value="${f.id}"${Number(alt ? alt.familie_id : opts.familieId) === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
        <div class="push-hint">Das Konto sieht die Kinder dieser Familie — und nur diese.</div></div>`}
      ${alt ? '' : `<div class="form-group"><label for="ko-pw">Startpasswort</label>
        <div class="feld-mit-knopf"><input type="text" class="form-control" id="ko-pw" maxlength="72" value="${esc(vorschlag)}" autocomplete="off" autocapitalize="none" spellcheck="false">
          <button type="button" class="btn btn-outline" id="ko-pw-neu" aria-label="Anderes Passwort vorschlagen">&#8635;</button></div>
        <ul class="pw-reqs" id="ko-pw-reqs"></ul></div>`}`,
    nachAufbau: (box) => {
      const $ = (id) => box.querySelector('#' + id);
      if (!alt) {
        // Der Benutzername folgt dem Namen, bis jemand ihn selbst anfasst
        let selbst = false;
        $('ko-user').addEventListener('input', () => { selbst = true; });
        $('ko-name').addEventListener('input', () => { if (!selbst) $('ko-user').value = benutzernameVorschlag($('ko-name').value); });
        wirePwField($('ko-pw'), $('ko-pw-reqs'));
        $('ko-pw').dispatchEvent(new Event('input'));
        $('ko-pw-neu').addEventListener('click', () => { $('ko-pw').value = passwortVorschlag(); $('ko-pw').dispatchEvent(new Event('input')); });
      }
      if (team) {
        const abgleich = () => { $('ko-rechte').hidden = $('ko-rolle').value !== 'betreuer'; };
        $('ko-rolle').addEventListener('change', abgleich); abgleich();
      }
    },
    beiOk: async (box) => {
      const body = { name: feld(box, 'ko-name'), username: feld(box, 'ko-user') };
      if (!body.name || !body.username) { box.fehler('Bitte Name und Benutzername angeben.'); return false; }
      if (team) { body.role = feld(box, 'ko-rolle'); for (const [k] of KONTO_RECHTE) body[k] = !!box.querySelector(`.ko-recht[value="${k}"]`).checked; }
      else { body.role = 'eltern'; body.familie_id = Number(feld(box, 'ko-familie')); if (!body.familie_id) { box.fehler('Bitte wähle die Familie.'); return false; } }
      if (alt) { await api('PUT', `/api/users/${alt.id}`, body); toast('Gespeichert', 'success'); return true; }
      body.password = feld(box, 'ko-pw');
      await api('POST', '/api/users', body);
      box.hidden = true;
      await zugangsdatenZeigen(body.name, body.username, body.password, 'Konto angelegt');
      return true;
    },
  }));
}

/** Was man mit einem bestehenden Konto tun kann — ein Menü. Liefert true, wenn sich etwas geändert hat. */
async function kontoAktionen(u, opts = {}) {
  const selbst = u.id === S.user.id;
  const wahl = await choiceModal(`${u.username} · ${roleName(u.role)}${u.active ? '' : ' · gesperrt'}${u.active && !u.passwort_selbst ? '\nHat das Startpasswort noch nicht geändert.' : ''}`, [
    { value: 'aendern', label: '✏️  Name, Benutzername' + (u.role === 'eltern' ? ', Familie' : ', Rolle und Rechte') + ' ändern' },
    ...(u.active ? [{ value: 'passwort', label: '🔑  Neues Passwort vergeben' }] : []),
    ...(u.active && u.zwei_faktor ? [{ value: '2fa', label: '📱  Zwei-Faktor zurücksetzen (Handy verloren)' }] : []),
    ...(u.active && !selbst ? [{ value: 'aus', label: '🚫  Sperren (vorübergehend kein Zugang)' }] : []),
    ...(!u.active ? [{ value: 'an', label: '✅  Sperre aufheben', primary: true }] : []),
    ...(!selbst && istLeitung() ? [{ value: 'loeschen', label: '🗑️  Konto löschen', danger: true }] : []),
  ], { title: u.name });
  try {
    if (wahl === 'aendern') return await kontoFormular(u, opts);
    if (wahl === 'passwort') {
      const pw = passwortVorschlag();
      const frage = selbst
        ? 'Für dich selbst ein neues Passwort vergeben?\n\nDas bisherige gilt dann nicht mehr. Deine anderen Geräte werden abgemeldet — hier bleibst du angemeldet.'
        : `Für ${u.name} ein neues Passwort vergeben?\n\nDas bisherige gilt dann nicht mehr, und ${u.name} wird auf allen Geräten abgemeldet.`;
      if (!(await confirmModal(frage, { okLabel: 'Neues Passwort', danger: false }))) return false;
      const r = await api('POST', `/api/users/${u.id}/reset-password`, { password: pw });
      // Beim EIGENEN Konto beendet der Server alle Anmeldungen und legt für dieses Gerät ein frisches Token bei.
      // Ohne es zu übernehmen, flöge man mit dem eigenen Klick aus der App.
      if (r && r.token) { S.token = r.token; try { localStorage.setItem('token', r.token); } catch (_) {} }
      await zugangsdatenZeigen(u.name, u.username, pw, 'Neues Passwort');
      return true;
    }
    if (wahl === '2fa') {
      if (!(await confirmModal(`Die Zwei-Faktor-Anmeldung von ${u.name} zurücksetzen?\n\nDanach genügt wieder das Passwort — bis ein neuer Authenticator eingerichtet ist.`, { okLabel: 'Zurücksetzen' }))) return false;
      await api('POST', `/api/users/${u.id}/twofa-reset`); toast('Zurückgesetzt', 'success'); return true;
    }
    if (wahl === 'aus') {
      if (!(await confirmModal(`Den Zugang von ${u.name} sperren?\n\nDas Konto kommt sofort nicht mehr in die App. Nichts wird gelöscht; du kannst die Sperre jederzeit aufheben.`, { okLabel: 'Sperren' }))) return false;
      await api('POST', `/api/users/${u.id}/deactivate`); toast('Gesperrt', 'success'); return true;
    }
    if (wahl === 'an') { await api('POST', `/api/users/${u.id}/reactivate`); toast('Sperre aufgehoben', 'success'); return true; }
    if (wahl === 'loeschen') {
      const v = await api('GET', `/api/users/${u.id}/loeschen-vorschau`);
      const bleibt = [[v.bleibt.aushaenge, 'Aushänge'], [v.bleibt.nachrichten, 'Nachrichten'], [v.bleibt.termine, 'Termine']].filter(([n]) => n).map(([n, t]) => `${n} ${t}`).join(', ');
      // Was an einem Konto hängt, ist wenig — das sagt die Rückfrage, damit niemand aus Sorge um die Daten des Kindes zögert
      const wasBleibt = u.role === 'eltern'
        ? '\n\nDie Kinder und alles, was über sie geführt wird (Anwesenheit, Stundennachweis, Krankmeldungen), bleiben — das gehört zur Familie, nicht zu diesem Zugang.'
        : '';
      if (!(await confirmModal(`Das Konto von ${u.name} löschen?\n\n${u.name} kommt danach nicht mehr in die App; das lässt sich nicht rückgängig machen.${wasBleibt}${v.geht.notizen ? `\n\nMit gelöscht: ${v.geht.notizen === 1 ? 'eine eigene Notiz' : v.geht.notizen + ' eigene Notizen'}.` : ''}${bleibt ? `\n\nEs bleiben stehen: ${bleibt}.` : ''}`, { okLabel: 'Konto löschen' }))) return false;
      await api('DELETE', `/api/users/${u.id}`); toast('Gelöscht', 'success'); return true;
    }
  } catch (e) { toast(e.message, 'error'); }
  return false;
}

/** Familie anlegen oder umbenennen. */
async function familieFormular(alt) {
  const ok = await formDialog({
    titel: alt ? 'Familie ändern' : 'Neue Familie',
    okLabel: alt ? 'Speichern' : 'Anlegen',
    inhalt: `<div class="form-group"><label for="fa-name">Name</label><input type="text" class="form-control" id="fa-name" maxlength="80" value="${esc(alt ? alt.name : '')}" placeholder="z. B. Familie Sommer" autocomplete="off"></div>
      <div class="form-group"><label for="fa-notiz">Notiz (nur fürs Team)</label><textarea class="form-control" id="fa-notiz" rows="2" maxlength="2000">${esc(alt ? alt.notiz : '')}</textarea></div>
      ${alt ? '' : '<p class="push-hint">Danach fügst du der Familie ihre Kinder und die Zugänge der Eltern hinzu.</p>'}`,
    beiOk: async (box) => {
      if (!feld(box, 'fa-name')) { box.fehler('Bitte gib der Familie einen Namen.'); return false; }
      const body = { name: feld(box, 'fa-name'), notiz: feld(box, 'fa-notiz') };
      if (alt) await api('PUT', `/api/familien/${alt.id}`, body); else await api('POST', '/api/familien', body);
      toast(alt ? 'Gespeichert' : 'Familie angelegt', 'success');
      return true;
    },
  });
  if (ok && getRoute() === '/familien') renderFamilien();
  return !!ok;
}

async function renderFamilien() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'familien');
  bindLayout();
  const d = await seiteLaden(() => api('GET', '/api/familien'), () => renderFamilien());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const pflegen = darfKinder();
  const karte = (f) => `<div class="card familie" data-familie="${f.id}" data-suchtext="${esc([f.name, ...f.kinder.map(k => k.vorname), ...f.eltern.map(e => e.name)].join(' '))}">
      <div class="karten-kopf"><h3>${esc(f.name)}</h3>
        ${pflegen ? `<span><button class="btn btn-sm btn-outline" data-akt="familie-aendern">Ändern</button> <button class="btn btn-sm btn-outline" data-akt="familie-weg" aria-label="Familie in den Papierkorb">&#128465;</button></span>` : ''}</div>
      ${f.notiz ? `<p class="familie-notiz">${textHtml(f.notiz)}</p>` : ''}
      <div class="familie-spalten">
        <div><h4>Kinder</h4>
          ${f.kinder.map(k => `<a class="familie-kind" href="#/kinder/${k.id}">${kindKreis(k, 30)} <span>${esc(k.vorname)}${k.nachname ? ' ' + esc(k.nachname) : ''}</span></a>`).join('') || leerHtml('noch kein Kind')}
          ${pflegen ? '<button class="btn btn-sm btn-outline" data-akt="kind-neu">+ Kind</button>' : ''}</div>
        <div><h4>Eltern</h4>
          ${f.eltern.map(e => `<button type="button" class="familie-konto${e.active ? '' : ' familie-konto--aus'}" data-konto="${e.id}"${pflegen ? '' : ' disabled'}>
            <span>${esc(e.name)}<small>${esc(e.username)}</small></span>
            ${!e.active ? '<span class="marke marke--aus">gesperrt</span>' : !e.passwort_selbst ? '<span class="marke marke--offen" title="Hat sich noch nicht angemeldet oder das Startpasswort noch nicht geändert">Startpasswort</span>' : ''}</button>`).join('') || leerHtml('noch kein Zugang')}
          ${pflegen ? '<button class="btn btn-sm btn-outline" data-akt="konto-neu">+ Zugang für Eltern</button>' : ''}</div>
      </div></div>`;
  main.innerHTML = `<div class="seite">
    ${seitenKopf('&#128106; Familien', pflegen ? '<button class="btn btn-primary" id="familie-neu">Neue Familie</button>' : '')}
    ${pflegen ? '' : '<p class="hinweis-box">Hier siehst du, welche Kinder und Eltern zu welcher Familie gehören. Anlegen und ändern kann die Leitung.</p>'}
    ${d.familien.length > 5 ? `<div class="card">${listenSucheHtml('familien', 'Familie, Kind oder Elternteil suchen …')}</div>` : ''}
    <div class="familien-liste">${d.familien.map(karte).join('') || `<div class="card">${leerHtml('Noch keine Familie angelegt. Beginne mit „Neue Familie" — danach kommen die Kinder und die Zugänge der Eltern dazu.')}</div>`}</div>
  </div>`;
  if (d.familien.length > 5) bindListenSuche('familien', '.familien-liste');
  document.getElementById('familie-neu')?.addEventListener('click', () => familieFormular(null));
  const neu = () => renderFamilien();
  main.querySelectorAll('[data-akt]').forEach(b => b.addEventListener('click', async () => {
    const f = d.familien.find(x => x.id === Number(b.closest('[data-familie]').dataset.familie));
    if (b.dataset.akt === 'familie-aendern') familieFormular(f);
    else if (b.dataset.akt === 'kind-neu') { if (await kindFormular(null, f.id, null)) neu(); }
    else if (b.dataset.akt === 'konto-neu') { if (await kontoFormular(null, { familieId: f.id, familien: d.familien })) neu(); }
    else if (b.dataset.akt === 'familie-weg') {
      const ok = await confirmModal(`${f.name} in den Papierkorb legen?\n\n${f.kinder.length ? `${f.kinder.map(k => k.vorname).join(', ')} ${f.kinder.length === 1 ? 'verschwindet' : 'verschwinden'} aus allen Listen. ` : ''}${f.eltern.length ? 'Die Zugänge der Eltern ruhen. ' : ''}Nichts wird gelöscht — die Leitung kann die Familie aus dem Papierkorb wiederherstellen.`, { okLabel: 'In den Papierkorb' });
      if (!ok) return;
      try { await api('DELETE', `/api/familien/${f.id}`); toast('Im Papierkorb', 'success'); neu(); } catch (e) { toast(e.message, 'error'); }
    }
  }));
  main.querySelectorAll('[data-konto]').forEach(b => b.addEventListener('click', async () => {
    let konten;
    try { konten = (await api('GET', '/api/users')).users; } catch (e) { toast(e.message, 'error'); return; }
    const u = konten.find(x => x.id === Number(b.dataset.konto));
    if (u && await kontoAktionen(u, { familien: d.familien })) neu();
  }));
}

// ── Team ──────────────────────────────────────────────────────────────────────────────────────
async function renderTeam() {
  if (!istLeitung()) { navigate('/start'); return; }
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'team');
  bindLayout();
  const d = await seiteLaden(() => api('GET', '/api/users'), () => renderTeam());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const team = d.users.filter(u => u.role !== 'eltern').sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'de'));
  const rechte = (u) => u.role !== 'betreuer' ? 'alle Rechte über die Rolle' : (KONTO_RECHTE.filter(([k]) => u[k]).map(([, n]) => n).join(', ') || 'keine zusätzlichen Rechte');
  main.innerHTML = `<div class="seite">
    ${seitenKopf('&#128101; Team', '<button class="btn btn-primary" id="team-neu">Neues Konto</button>')}
    <p class="hinweis-box">Die Zugänge der <strong>Eltern</strong> stehen bei ihrer Familie unter <a href="#/familien">Familien</a>.</p>
    <div class="card">
      ${team.map(u => `<button type="button" class="team-zeile${u.active ? '' : ' team-zeile--aus'}" data-konto="${u.id}">
        ${avatarHtml(u, 40, 'initialen')}
        <span class="team-text"><strong>${esc(u.name)}</strong> <span class="badge badge-${esc(u.role)}">${roleName(u.role)}</span>${u.id === S.user.id ? ' <span class="marke">das bist du</span>' : ''}
          ${!u.active ? '<span class="marke marke--aus">gesperrt</span>' : !u.passwort_selbst ? '<span class="marke marke--offen">Startpasswort</span>' : ''}${u.zwei_faktor ? ' <span class="marke marke--gut" title="Zwei-Faktor eingerichtet">2FA</span>' : ''}
          <small>${esc(u.username)} · ${esc(rechte(u))}</small></span>
      </button>`).join('')}
    </div></div>`;
  avatareLaden(main);
  document.getElementById('team-neu').addEventListener('click', async () => { if (await kontoFormular(null, { team: true })) renderTeam(); });
  main.querySelectorAll('[data-konto]').forEach(b => b.addEventListener('click', async () => {
    const u = d.users.find(x => x.id === Number(b.dataset.konto));
    if (u && await kontoAktionen(u, { team: true })) renderTeam();
  }));
}
