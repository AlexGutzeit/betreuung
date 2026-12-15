// --- Stundennachweis, Kontaktliste, Papierkorb ---
// Drei kleine Seiten in einer Datei: Jede ist eine Liste mit wenigen Knöpfen.

// ── Stundennachweis ───────────────────────────────────────────────────────────────────────────
// Bring- und Abholzeiten eines Kindes für einen Monat, mit Summen — und als PDF zum Unterschreiben
// (routes/nachweis.js). Das Team für jedes Kind, Eltern für ihre.
let _nachweisMonat = null;

async function renderNachweis() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'nachweis');
  bindLayout();
  const heute = heuteIso();
  if (!_nachweisMonat) _nachweisMonat = heute.slice(0, 7);
  const d = await seiteLaden(async () => {
    const alle = ((await api('GET', '/api/kinder')) || {}).kinder;
    if (!alle) return null;
    const kinder = kinderMitRecht(alle, 'tagesnotiz');   // der Nachweis gehört zum Haken „Tagesnotiz"; Eltern haben ihn immer
    if (!kinder.some(k => k.id === S._nachweisKind)) S._nachweisKind = kinder.length ? kinder[0].id : null;
    const n = S._nachweisKind ? await api('GET', `/api/nachweis?kind_id=${S._nachweisKind}&monat=${_nachweisMonat}`) : null;
    return { kinder, n };
  }, () => renderNachweis());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const dauer = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
  const [j, m] = _nachweisMonat.split('-').map(Number);
  const n = d.n;
  const zeile = (t) => `<tr class="${t.vermerk === 'Abholzeit fehlt' ? 'nw-fehlt' : ''}${t.datum === heute ? ' nw-heute' : ''}">
      <td>${t.wt} ${t.datum.slice(8, 10)}.${t.datum.slice(5, 7)}.</td><td>${t.gebucht ? t.gebucht[0] + '–' + t.gebucht[1] : ''}</td>
      <td>${t.gebracht || ''}</td><td>${t.abgeholt || ''}</td><td class="nw-zahl">${t.minuten ? dauer(t.minuten) : ''}</td><td>${esc(t.vermerk)}</td></tr>`;
  main.innerHTML = `<div class="seite">
    ${seitenKopf('&#9201;&#65039; Stundennachweis', n ? '<button class="btn btn-primary" id="nw-pdf">&#128196; Als PDF</button>' : '')}
    <div class="card">
      <div class="nw-wahl">
        ${d.kinder.length > 1 ? `<select class="form-control" id="nw-kind" aria-label="Kind">${kinderOptionen(d.kinder, S._nachweisKind)}</select>` : ''}
        <div class="monat-wahl"><button class="btn btn-sm btn-outline" id="nw-zurueck" aria-label="Monat zurück">&lsaquo;</button>
          <strong>${MONATE[m - 1]} ${j}</strong>
          <button class="btn btn-sm btn-outline" id="nw-vor" aria-label="Monat vor"${_nachweisMonat >= heute.slice(0, 7) ? ' disabled' : ''}>&rsaquo;</button></div>
      </div>
      ${!n ? leerHtml(istEltern() ? 'Deinem Konto ist noch kein Kind zugeordnet.' : 'Noch kein Kind angelegt.') : `
        <div class="nw-summen">
          <div><strong>${dauer(n.summe.minuten)}</strong><span>Stunden betreut</span></div>
          <div><strong>${n.summe.anwesend}</strong><span>Tage anwesend</span></div>
          ${n.summe.gebucht_minuten ? `<div><strong>${dauer(n.summe.gebucht_minuten)}</strong><span>Stunden gebucht</span></div>` : ''}
          ${n.summe.krank ? `<div><strong>${n.summe.krank}</strong><span>Tage krank</span></div>` : ''}
          ${n.summe.urlaub ? `<div><strong>${n.summe.urlaub}</strong><span>Tage Urlaub</span></div>` : ''}
        </div>
        ${n.summe.unvollstaendig ? `<p class="warning-box">${n.summe.unvollstaendig} ${n.summe.unvollstaendig === 1 ? 'Tag hat' : 'Tage haben'} keine Abholzeit und ${n.summe.unvollstaendig === 1 ? 'zählt' : 'zählen'} in der Summe nicht mit.${istTeam() ? ' Nachtragen kannst du sie unter <a href="#/heute">Heute</a> (auf den Tag zurückblättern).' : ' Bitte sprich die Betreuung an.'}</p>` : ''}
        <div class="table-scroll"><table class="nw-tabelle">
          <thead><tr><th>Tag</th><th>gebucht</th><th>gebracht</th><th>abgeholt</th><th class="nw-zahl">Stunden</th><th>Vermerk</th></tr></thead>
          <tbody>${n.tage.map(zeile).join('') || '<tr><td colspan="6">In diesem Monat gibt es keine Betreuungstage.</td></tr>'}</tbody>
        </table></div>`}
    </div></div>`;
  document.getElementById('nw-kind')?.addEventListener('change', (e) => { S._nachweisKind = Number(e.target.value); renderNachweis(); });
  const schieben = (x) => { _nachweisMonat = new Date(Date.UTC(j, m - 1 + x, 1)).toISOString().slice(0, 7); renderNachweis(); };
  document.getElementById('nw-zurueck').addEventListener('click', () => schieben(-1));
  document.getElementById('nw-vor').addEventListener('click', () => schieben(1));
  document.getElementById('nw-pdf')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      // Mit Anmelde-Token holen — ein einfacher Link könnte ihn nicht mitschicken
      const antwort = await fetch(`/api/nachweis/pdf?kind_id=${S._nachweisKind}&monat=${_nachweisMonat}`, { headers: { Authorization: 'Bearer ' + S.token } });
      if (!antwort.ok) throw new Error('Das PDF konnte nicht erstellt werden.');
      dateiHerunterladen(await antwort.blob(), dateinameAus(antwort, `Stundennachweis_${_nachweisMonat}.pdf`));
    } catch (err) { toast(err.message, 'error'); }
    e.target.disabled = false;
  });
}

// ── Kontaktliste ──────────────────────────────────────────────────────────────────────────────
// Das Team — und die Familien, die darin stehen wollen (routes/kontakte.js). Was jemand nicht freigegeben
// hat, kommt gar nicht erst vom Server.
async function renderKontakte() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'kontakte');
  bindLayout();
  const d = await seiteLaden(() => api('GET', '/api/kontakte'), () => renderKontakte());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const tel = (nr) => `<a href="tel:${esc(nr.replace(/[^+0-9]/g, ''))}">&#128222; ${esc(nr)}</a>`;
  const karte = (k) => `<div class="kontakt-karte${k.selbst ? ' kontakt-karte--selbst' : ''}" data-suchtext="${esc([k.name, k.familie, ...(k.kinder || [])].filter(Boolean).join(' '))}">
      ${avatarHtml(k, 48, 'initialen')}
      <div class="kontakt-text">
        <strong>${esc(k.name)}</strong>${k.selbst ? ' <span class="marke">das bist du</span>' : ''}
        <div class="kontakt-rolle">${k.team ? roleName(k.role) : `${[k.bezugsperson ? 'Bezugsperson' : '', esc(k.familie)].filter(Boolean).join(' · ')}${k.kinder && k.kinder.length ? ' · ' + (k.kinder.length === 1 ? 'Kind: ' : 'Kinder: ') + k.kinder.map(esc).join(', ') : ''}`}
          ${istTeam() && !k.team && !k.in_liste ? ' <span class="marke marke--aus" title="Andere Familien sehen diesen Eintrag nicht">nur fürs Team sichtbar</span>' : ''}</div>
        ${k.info ? `<div class="kontakt-info">${textHtml(k.info)}</div>` : ''}
        <div class="kontakt-wege">${k.telefon ? tel(k.telefon) : ''}${k.email ? `<a href="mailto:${esc(k.email)}">&#9993;&#65039; ${esc(k.email)}</a>` : ''}
          ${k.vcard ? `<button type="button" class="btn btn-xs btn-outline" data-vcard="${k.id}" data-name="${esc(k.name)}">Ins Telefonbuch</button>` : ''}</div>
      </div></div>`;
  const ichStehe = d.eltern.some(k => k.selbst && k.in_liste);
  main.innerHTML = `<div class="seite">
    ${seitenKopf('&#129309; Kontakte', '<a class="btn btn-outline" href="#/konto" id="kontakt-eigene">Meine Angaben</a>')}
    ${(d.team.length + d.eltern.length) > 8 ? `<div class="card">${listenSucheHtml('kontakte', 'Name, Familie oder Kind suchen …')}</div>` : ''}
    <div class="kontakt-liste">
      <div class="card"><h3>Das Team</h3>${d.team.map(karte).join('') || leerHtml('Noch niemand.')}</div>
      <div class="card"><h3>Familien</h3>
        ${istEltern() && !ichStehe ? '<p class="hinweis-box">Hier stehen die Familien, die sich eingetragen haben. Du selbst stehst für andere Familien <strong>nicht</strong> in der Liste — ändern kannst du das unter „Meine Angaben".</p>' : ''}
        ${d.eltern.map(karte).join('') || leerHtml(istEltern() ? 'Noch hat sich keine andere Familie eingetragen.' : 'Noch kein Elternkonto angelegt.')}</div>
    </div></div>`;
  avatareLaden(main);
  if ((d.team.length + d.eltern.length) > 8) bindListenSuche('kontakte', '.kontakt-liste');
  document.getElementById('kontakt-eigene').addEventListener('click', () => { S._kontoZiel = 'konto-kontakt'; });
  main.querySelectorAll('[data-vcard]').forEach(b => b.addEventListener('click', async () => {
    try {
      const antwort = await fetch(`/api/kontakte/${b.dataset.vcard}/vcard`, { headers: { Authorization: 'Bearer ' + S.token } });
      if (!antwort.ok) throw new Error('Die Karte konnte nicht erstellt werden.');
      dateiHerunterladen(await antwort.blob(), dateinameAus(antwort, b.dataset.name + '.vcf'));
    } catch (e) { toast(e.message, 'error'); }
  }));
}

// ── Papierkorb ────────────────────────────────────────────────────────────────────────────────
// Familien, Kinder, Termine und Abwesenheiten, die gelöscht wurden — wiederherstellbar (routes/papierkorb.js).
// Endgültig löschen kann nur ein Admin, und der Dialog zählt vorher auf, was mitgeht.
async function renderPapierkorb() {
  if (!istLeitung()) { navigate('/start'); return; }
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'papierkorb');
  bindLayout();
  const d = await seiteLaden(() => api('GET', '/api/papierkorb'), () => renderPapierkorb());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const wann = (z) => `${tagNah(datumAusZeitstempel(z.deleted_at))}${z.von || z.von_name ? ' von ' + esc(z.von || z.von_name) : ''}`;
  const zeile = (art, z, titel, zusatz, loeschbar) => `<div class="pk-zeile" data-art="${art}" data-id="${z.id}" data-titel="${esc(titel)}">
      <div class="pk-text"><strong>${esc(titel)}</strong>${zusatz ? ` <span class="pk-zusatz">${zusatz}</span>` : ''}<div class="pk-meta">gelöscht ${wann(z)}</div></div>
      <span class="pk-knoepfe"><button class="btn btn-sm btn-primary" data-akt="zurueck">Wiederherstellen</button>
        ${loeschbar && isAdmin() ? '<button class="btn btn-sm btn-danger" data-akt="weg">Endgültig löschen</button>' : ''}</span></div>`;
  const abschnitt = (titel, html, leer) => `<div class="card"><h3>${titel}</h3>${html || leerHtml(leer)}</div>`;
  const leer = !d.familien.length && !d.kinder.length && !d.termine.length && !d.abwesenheiten.length;
  main.innerHTML = `<div class="seite">
    ${seitenKopf('&#128465;&#65039; Papierkorb')}
    <p class="hinweis-box">Was hier liegt, ist aus allen Listen verschwunden, aber noch da. Familien und Kinder bleiben, bis ein Administrator sie endgültig löscht; Termine und Abwesenheiten räumt die App nach einem Jahr von selbst ab.</p>
    ${leer ? `<div class="card">${leerHtml('Der Papierkorb ist leer.')}</div>` : `
      ${d.familien.length ? abschnitt('Familien', d.familien.map(f => zeile('familie', f, f.name, `${f.kinder.length ? esc(f.kinder.join(', ')) : 'ohne Kinder'} · ${f.konten} ${f.konten === 1 ? 'Zugang wartet' : 'Zugänge warten'}`, true)).join('')) : ''}
      ${d.kinder.length ? abschnitt('Kinder', d.kinder.map(k => zeile('kind', k, k.name, esc(k.familie), true)).join('')) : ''}
      ${d.termine.length ? abschnitt('Termine', d.termine.map(t => zeile('termin', t, t.titel, esc(t.wann) + (t.serie ? ' · Serie' : ''), false)).join('')) : ''}
      ${d.abwesenheiten.length ? abschnitt('Krank / Urlaub', d.abwesenheiten.map(a => zeile('abwesenheit', a, `${a.kind}: ${ABW_TITEL[a.art]}`, zeitraumKurz(a.von, a.bis), false)).join('')) : ''}`}
  </div>`;
  main.querySelectorAll('[data-akt]').forEach(b => b.addEventListener('click', async () => {
    const z = b.closest('.pk-zeile'), art = z.dataset.art, id = z.dataset.id, titel = z.dataset.titel;
    try {
      if (b.dataset.akt === 'zurueck') { await api('POST', `/api/papierkorb/${art}/${id}/wiederherstellen`); toast('Wiederhergestellt', 'success'); renderPapierkorb(); return; }
      const v = await api('GET', `/api/papierkorb/${art}/${id}/vorschau`);
      const NAMEN = { kinder: 'Kinder', bezugspersonen: 'Bezugspersonen (Einträge)', nachrichten: 'Nachrichten', abwesenheiten: 'Abwesenheiten', anwesenheit: 'Tage Anwesenheit', tagesnotizen: 'Tagesnotizen', abholungen: 'Abholmeldungen', vorrat: 'Vorrats-Bitten' };
      // Die Zugänge der Familie bleiben erhalten — sie gehören danach zu keiner Familie und warten unter „Familien" auf eine neue Zuordnung
      const bleibt = v.zugaenge_bleiben ? `\n\n${v.zugaenge_bleiben === 1 ? 'Ein Zugang bleibt' : v.zugaenge_bleiben + ' Zugänge bleiben'} bestehen, gehört danach aber zu keiner Familie mehr (unter „Familien" neu zuordnen oder löschen).` : '';
      const mit = Object.entries(v.geht || {}).filter(([, n]) => n).map(([k, n]) => `${n} ${NAMEN[k] || k}`).join(', ');
      if (!(await confirmModal(`„${titel}" ENDGÜLTIG löschen?\n\nDas lässt sich nicht rückgängig machen.${mit ? `\n\nEs gehen mit: ${mit}.` : ''}${bleibt}${art === 'kind' || art === 'familie' ? '\n\nAuch der Stundennachweis ist danach nicht mehr zu erzeugen — wenn du ihn noch brauchst, lade ihn vorher als PDF herunter (dafür erst wiederherstellen).' : ''}`, { okLabel: 'Endgültig löschen' }))) return;
      await api('DELETE', `/api/papierkorb/${art}/${id}`); toast('Endgültig gelöscht', 'success'); renderPapierkorb();
    } catch (e) { toast(e.message, 'error'); }
  }));
}
