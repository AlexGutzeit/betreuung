// --- Familien, ihre Zugänge und das Team ---
// „Familien": je Familie ihre Kinder, ihre Eltern und ihre Bezugspersonen (Oma, Onkel, Freundin — mit oder ohne
// Zugang) — die Stelle, an der die Leitung ein neues Kind aufnimmt und Zugänge vergibt. Ein Zugang kann zu mehreren
// Familien gehören: Eltern in der einen, Bezugsperson in anderen. „Team": die Konten von Leitung und Betreuern.
// Wer was darf, entscheidet der Server (routes/familien.js, routes/users.js); hier wird nur ein- und ausgeblendet.

// Was eine Bezugsperson MIT Zugang in der Familie darf — dieselbe Liste wie rechte.js (BEZUG_RECHTE), ohne „abholen"
// (das ist ein Haken an der Person, auch ohne Zugang) und ohne „sieht Allergien und Hinweise": Das vergibt nicht das
// Team, das geben die Eltern in ihrem Steckbrief frei (rechte.js, BEZUG_FREIGABEN).
const BEZUG_RECHTE_TEXT = [['kalender', 'sieht den Kalender und was mitzubringen ist'], ['aushang', 'sieht Aushänge und die Dokumente für Eltern'],
  ['melden', 'darf krank und Urlaub melden'],
  ['nachrichten', 'schreibt Nachrichten mit der Betreuung'], ['tagesnotiz', 'sieht Tagesnotizen und den Stundennachweis']];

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
  const bezug = !alt && opts.bezug ? opts.bezug : null;   // neuer Zugang für diese Bezugsperson (statt für Eltern)
  let familien = opts.familien;
  if (!team && !bezug && !familien) { try { familien = ((await api('GET', '/api/familien')) || {}).familien || []; } catch (e) { toast(e.message, 'error'); return false; } }
  const vorschlag = passwortVorschlag();
  return !!(await formDialog({
    titel: alt ? `${alt.name} — Konto` : (team ? 'Neues Teamkonto' : (bezug ? `Zugang für ${bezug.name}` : 'Neues Elternkonto')),
    okLabel: alt ? 'Speichern' : 'Anlegen',
    inhalt: `
      <div class="form-group"><label for="ko-name">Name</label><input type="text" class="form-control" id="ko-name" maxlength="80" value="${esc(alt ? alt.name : (bezug ? bezug.name : ''))}" placeholder="${team ? 'Vor- und Nachname' : 'z. B. Maria Sommer'}" autocomplete="off"></div>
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
      : (bezug ? `<p class="hinweis-box">Bezugsperson von <strong>${esc(bezug.familie)}</strong>. Was ${esc(bezug.name)} in der App sieht, legst du danach bei der Person fest (Haken) — voreingestellt: abholen, Kalender, Aushänge, Allergien.</p>`
      : `<div class="form-group"><label for="ko-familie">Eltern in der Familie</label>
        <select class="form-control" id="ko-familie">${alt ? `<option value=""${alt.familie_id ? '' : ' selected'}>— in keiner Familie Eltern —</option>` : ''}${(familien || []).map(f => `<option value="${f.id}"${Number(alt ? alt.familie_id : opts.familieId) === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
        <div class="push-hint">Als Eltern sieht das Konto die Kinder dieser Familie vollständig. Verbindungen als <strong>Bezugsperson</strong> weiterer Familien legst du dort bei den Bezugspersonen an („Vorhandenen Zugang verbinden").</div></div>`)}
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
        // Ist der Name schon vorbelegt (Zugang für eine eingetragene Bezugsperson), gleich einen Benutzernamen vorschlagen
        if ($('ko-name').value && !$('ko-user').value) $('ko-user').value = benutzernameVorschlag($('ko-name').value);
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
      else if (bezug) { body.role = 'eltern'; body.bezug_id = bezug.id; }
      else { body.role = 'eltern'; body.familie_id = Number(feld(box, 'ko-familie')) || null; if (!body.familie_id && !alt) { box.fehler('Bitte wähle die Familie.'); return false; } }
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

/**
 * Angaben und Rechte einer Bezugsperson. `alt` = bestehende Person (sonst neu). Liefert true, wenn gespeichert wurde.
 * Die Rechte gelten nur, wenn die Person einen Zugang hat — sie lassen sich aber schon vorher festlegen.
 */
async function bezugFormular(familie, alt) {
  const b = alt || { abholen: true, rechte: { kalender: true, aushang: true } };
  return !!(await formDialog({
    titel: alt ? `${alt.name} — Bezugsperson` : `Neue Bezugsperson — ${familie.name}`,
    okLabel: alt ? 'Speichern' : 'Anlegen',
    breite: 560,
    inhalt: `
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="bz-name">Name</label><input type="text" class="form-control" id="bz-name" maxlength="80" value="${esc(b.name || '')}" placeholder="z. B. Helga Sommer" autocomplete="off"${b.konto ? ' readonly title="Der Name kommt vom Zugang dieser Person"' : ''}></div>
        <div class="form-group"><label for="bz-beziehung">Wer ist das für das Kind?</label><input type="text" class="form-control" id="bz-beziehung" maxlength="60" value="${esc(b.beziehung || '')}" placeholder="z. B. Oma, Onkel, Nachbarin" autocomplete="off"></div>
      </div>
      <div class="form-group"><label for="bz-telefon">Telefon</label><input type="tel" class="form-control" id="bz-telefon" maxlength="40" value="${esc(b.telefon || '')}">${b.telefon_profil ? `<div class="push-hint">Selbst im Profil eingetragen: <strong>${esc(b.telefon_profil)}</strong> — diese Nummer zeigt die App im Steckbrief an.</div>` : ''}</div>
      <div class="form-group"><label for="bz-notiz">Notiz (freiwillig)</label><input type="text" class="form-control" id="bz-notiz" maxlength="300" value="${esc(b.notiz || '')}" placeholder="z. B. nur dienstags"></div>
      <label class="wahl wahl--zeile"><input type="checkbox" id="bz-abholen"${b.abholen ? ' checked' : ''}> <strong>darf abholen</strong></label>
      <label class="wahl wahl--zeile"><input type="checkbox" id="bz-notfall"${b.notfall ? ' checked' : ''}> im Notfall anrufen</label>
      <div class="form-group bz-rechte"><span class="form-label">In der App ${b.konto ? `(Zugang „${esc(b.konto.username)}")` : '— gilt, sobald die Person einen Zugang hat'}</span>
        ${BEZUG_RECHTE_TEXT.map(([recht, text]) => `<label class="wahl wahl--zeile"><input type="checkbox" class="bz-recht" value="${recht}"${(b.rechte || {})[recht] ? ' checked' : ''}> ${text}</label>`).join('')}
        <div class="push-hint">Mit „darf abholen" bekommt die Person die Frage „Wer kann abholen?" und kann übernehmen. Alles Weitere nur mit Haken.</div>
        <div class="push-hint" id="bz-gesundheit-stand"><strong>Allergien, Hinweise und Kinderarzt:</strong> ${alt ? (b.gesundheit ? 'von den Eltern freigegeben. ' : 'von den Eltern nicht freigegeben. ') : ''}Das entscheiden die Eltern selbst — in ihrem Steckbrief unter „Gesundheit und Hinweise". Die Betreuung kann es nicht für sie anhaken.</div></div>`,
    beiOk: async (box) => {
      if (!feld(box, 'bz-name')) { box.fehler('Bitte gib an, wie die Person heißt.'); return false; }
      const body = { name: feld(box, 'bz-name'), beziehung: feld(box, 'bz-beziehung'), telefon: feld(box, 'bz-telefon'), notiz: feld(box, 'bz-notiz'),
        abholen: box.querySelector('#bz-abholen').checked, notfall: box.querySelector('#bz-notfall').checked,
        rechte: Object.fromEntries([...box.querySelectorAll('.bz-recht')].map(h => [h.value, h.checked])) };
      if (alt) await api('PUT', `/api/familien/bezugspersonen/${alt.id}`, body); else await api('POST', `/api/familien/${familie.id}/bezugspersonen`, body);
      toast(alt ? 'Gespeichert' : 'Bezugsperson angelegt', 'success');
      return true;
    },
  }));
}

/** Was man mit einer Bezugsperson tun kann — ein Menü. Liefert true, wenn sich etwas geändert hat. */
async function bezugAktionen(familie, b, opts = {}) {
  const wahl = await choiceModal(`${b.beziehung ? b.beziehung + ' · ' : ''}${familie.name}${b.konto ? `\nZugang: ${b.konto.username}${b.konto.active ? '' : ' (gesperrt)'}` : '\nNoch ohne Zugang zur App.'}`, [
    { value: 'aendern', label: '✏️  Angaben und Rechte ändern' },
    ...(b.konto ? [{ value: 'konto', label: '👤  Zugang verwalten (Passwort, sperren, löschen)' }, { value: 'loesen', label: '✂️  Zugang von dieser Familie lösen (Eintrag bleibt)' }]
      : [{ value: 'neu', label: '🔑  Zugang anlegen', primary: true }, { value: 'verbinden', label: '🔗  Vorhandenen Zugang verbinden' }]),
    { value: 'weg', label: '🗑️  Bezugsperson entfernen', danger: true },
  ], { title: b.name });
  try {
    if (wahl === 'aendern') return await bezugFormular(familie, b);
    if (wahl === 'neu') return await kontoFormular(null, { bezug: { id: b.id, name: b.name, familie: familie.name } });
    if (wahl === 'verbinden') {
      // Jeder Zugang der Familienseite, der mit dieser Familie noch nicht verbunden ist — etwa die Eltern eines anderen Kindes
      const konten = ((await api('GET', '/api/users')).users || []).filter(u => u.role === 'eltern' && u.familie_id !== familie.id && !(u.verbindungen || []).some(v => v.familie_id === familie.id));
      if (!konten.length) { toast('Es gibt keinen Zugang, der sich verbinden ließe. Lege einen neuen an.', 'info'); return false; }
      const kontoId = await choiceModal(`Welcher Zugang gehört zu ${b.name}?\n\nDas Konto sieht danach zusätzlich die Kinder von ${familie.name} — so weit die Haken reichen.`,
        konten.map(u => ({ value: String(u.id), label: `${u.name} (${u.username})${(u.verbindungen || []).length ? ' — ' + u.verbindungen.map(v => (v.art === 'eltern' ? 'Eltern: ' : 'Bezugsperson: ') + v.familie).join(', ') : ' — ohne Familie'}` })),
        { title: 'Zugang verbinden' });
      if (!kontoId) return false;
      await api('PUT', `/api/familien/bezugspersonen/${b.id}`, { konto_id: Number(kontoId) });
      toast('Verbunden', 'success');
      return true;
    }
    if (wahl === 'konto') {
      const u = ((await api('GET', '/api/users')).users || []).find(x => x.id === b.konto.id);
      return u ? await kontoAktionen(u, opts) : false;
    }
    if (wahl === 'loesen') {
      if (!(await confirmModal(`Den Zugang „${b.konto.username}" von ${familie.name} lösen?\n\n${b.name} bleibt als Bezugsperson eingetragen (darf also weiter abholen), sieht die Kinder dieser Familie aber nicht mehr in der App. Der Zugang selbst bleibt bestehen.`, { okLabel: 'Lösen', danger: false }))) return false;
      await api('PUT', `/api/familien/bezugspersonen/${b.id}`, { konto_id: null });
      toast('Gelöst', 'success');
      return true;
    }
    if (wahl === 'weg') {
      if (!(await confirmModal(`${b.name} als Bezugsperson von ${familie.name} entfernen?\n\n${b.abholen ? 'Die Person darf dann nicht mehr abholen. ' : ''}${b.konto ? 'Ihr Zugang bleibt bestehen, sieht diese Familie aber nicht mehr.' : ''}`, { okLabel: 'Entfernen' }))) return false;
      await api('DELETE', `/api/familien/bezugspersonen/${b.id}`);
      toast('Entfernt', 'success');
      return true;
    }
  } catch (e) { toast(e.message, 'error'); }
  return false;
}

async function renderFamilien() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'familien');
  bindLayout();
  const pflegen = darfKinder();
  // Dazu die Zugänge der Familienseite, die zu KEINER laufenden Familie gehören (Familie gelöscht oder nie zugeordnet):
  // Sie ruhen, bis die Leitung sie neu zuordnet oder löscht.
  const d = await seiteLaden(async () => {
    const [f, konten] = await Promise.all([api('GET', '/api/familien'), pflegen ? api('GET', '/api/users') : null]);
    return f ? { familien: f.familien, ohne: ((konten && konten.users) || []).filter(u => u.role === 'eltern' && u.ohne_familie) } : null;
  }, () => renderFamilien());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const karte = (f) => `<div class="card familie" data-familie="${f.id}" data-suchtext="${esc([f.name, ...f.kinder.map(k => k.vorname), ...f.eltern.map(e => e.name), ...f.bezugspersonen.map(b => b.name)].join(' '))}">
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
        <div><h4>Bezugspersonen</h4>
          ${f.bezugspersonen.map(b => `<button type="button" class="familie-konto familie-bezug${b.konto && !b.konto.active ? ' familie-konto--aus' : ''}" data-bezug="${b.id}"${pflegen ? '' : ' disabled'}>
            <span>${esc(b.name)}<small>${esc([b.beziehung, b.konto ? b.konto.username : 'ohne Zugang'].filter(Boolean).join(' · '))}</small></span>
            <span class="familie-bezug-marken">${b.abholen ? '<span class="marke marke--gut" title="Darf abholen">&#128663;</span>' : ''}${b.notfall ? '<span class="marke marke--info" title="Im Notfall anrufen">&#128222;</span>' : ''}${b.konto && !b.konto.active ? '<span class="marke marke--aus">gesperrt</span>' : ''}</span></button>`).join('') || leerHtml('niemand eingetragen')}
          ${pflegen ? '<button class="btn btn-sm btn-outline" data-akt="bezug-neu">+ Bezugsperson</button>' : ''}</div>
      </div></div>`;
  const ohneFamilie = d.ohne.length ? `<div class="card familien-ohne" id="familien-ohne">
      <h3>Zugänge ohne Familie</h3>
      <p class="push-hint">Diese Zugänge gehören zu keiner laufenden Familie und kommen deshalb nicht in die App. Ordne sie wieder zu — oder lösche sie, wenn sie nicht mehr gebraucht werden.</p>
      ${d.ohne.map(u => `<button type="button" class="familie-konto${u.active ? '' : ' familie-konto--aus'}" data-ohne="${u.id}">
        <span>${esc(u.name)}<small>${esc(u.username)}${u.familie ? ' · Familie im Papierkorb: ' + esc(u.familie) : ''}</small></span>
        <span class="marke marke--aus">ohne Familie</span></button>`).join('')}
    </div>` : '';
  main.innerHTML = `<div class="seite">
    ${seitenKopf('&#128106; Familien', pflegen ? '<button class="btn btn-primary" id="familie-neu">Neue Familie</button>' : '')}
    ${pflegen ? '' : '<p class="hinweis-box">Hier siehst du, welche Kinder und Eltern zu welcher Familie gehören. Anlegen und ändern kann die Leitung.</p>'}
    ${d.familien.length > 5 ? `<div class="card">${listenSucheHtml('familien', 'Familie, Kind oder Elternteil suchen …')}</div>` : ''}
    <div class="familien-liste">${d.familien.map(karte).join('') || `<div class="card">${leerHtml('Noch keine Familie angelegt. Beginne mit „Neue Familie" — danach kommen die Kinder und die Zugänge der Eltern dazu.')}</div>`}</div>
    ${ohneFamilie}
  </div>`;
  if (d.familien.length > 5) bindListenSuche('familien', '.familien-liste');
  document.getElementById('familie-neu')?.addEventListener('click', () => familieFormular(null));
  const neu = () => renderFamilien();
  main.querySelectorAll('[data-akt]').forEach(b => b.addEventListener('click', async () => {
    const f = d.familien.find(x => x.id === Number(b.closest('[data-familie]').dataset.familie));
    if (b.dataset.akt === 'familie-aendern') familieFormular(f);
    else if (b.dataset.akt === 'kind-neu') { if (await kindFormular(null, f.id, null)) neu(); }
    else if (b.dataset.akt === 'konto-neu') { if (await kontoFormular(null, { familieId: f.id, familien: d.familien })) neu(); }
    else if (b.dataset.akt === 'bezug-neu') { if (await bezugFormular(f, null)) neu(); }
    else if (b.dataset.akt === 'familie-weg') {
      const ok = await confirmModal(`${f.name} in den Papierkorb legen?\n\n${f.kinder.length ? `${f.kinder.map(k => k.vorname).join(', ')} ${f.kinder.length === 1 ? 'verschwindet' : 'verschwinden'} aus allen Listen. ` : ''}${f.eltern.length ? 'Die Zugänge der Eltern ruhen. ' : ''}Nichts wird gelöscht — die Leitung kann die Familie aus dem Papierkorb wiederherstellen.`, { okLabel: 'In den Papierkorb' });
      if (!ok) return;
      try { await api('DELETE', `/api/familien/${f.id}`); toast('Im Papierkorb', 'success'); neu(); } catch (e) { toast(e.message, 'error'); }
    }
  }));
  main.querySelectorAll('[data-bezug]').forEach(b => b.addEventListener('click', async () => {
    const f = d.familien.find(x => x.id === Number(b.closest('[data-familie]').dataset.familie));
    const person = f.bezugspersonen.find(x => x.id === Number(b.dataset.bezug));
    if (person && await bezugAktionen(f, person, { familien: d.familien })) neu();
  }));
  main.querySelectorAll('[data-ohne]').forEach(b => b.addEventListener('click', async () => {
    const u = d.ohne.find(x => x.id === Number(b.dataset.ohne));
    if (u && await kontoAktionen(u, { familien: d.familien })) neu();
  }));
  const ziel = zielNehmen('familie');
  if (ziel && ziel.id) hervorheben(main.querySelector(`[data-familie="${ziel.id}"]`));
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
