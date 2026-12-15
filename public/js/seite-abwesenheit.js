// --- Krank / Urlaub ---
// Eltern melden, das Team nimmt zur Kenntnis — eine Mitteilung, kein Antrag (routes/abwesenheit.js).
// Das Team sieht zusätzlich die Monatsübersicht „wer fehlt wann": eine Zeile je Kind, eine Spalte je Tag.
// Eine MATRIX und kein Kalenderblatt: Wenn in einer Woche die halbe Gruppe krank ist, stünden in einer
// Kalenderzelle fünf Namen übereinander — ausgerechnet die Tage, um die es geht, wären unlesbar.

let _abwMonat = null;   // 'JJJJ-MM' der Monatsübersicht

/**
 * Formular zum Melden oder Ändern. `alt` = bestehender Eintrag (oder null), `vorgabe` = { kind_id, art }.
 * Liefert true, wenn etwas gespeichert oder zurückgenommen wurde.
 */
async function abwesenheitFormular(alt, vorgabe = {}) {
  let kinder;
  try { kinder = kinderMitRecht(((await api('GET', '/api/kinder')) || {}).kinder, 'melden'); } catch (e) { toast(e.message, 'error'); return false; }
  kinder = kinder.filter(k => k.in_betreuung || (alt && alt.kind_id === k.id));
  if (!kinder.length) { toast('Es ist kein Kind hinterlegt, für das sich etwas melden ließe.', 'error'); return false; }
  const heute = heuteIso();
  const art = alt ? alt.art : (vorgabe.art || 'krank');
  const kindId = alt ? alt.kind_id : (vorgabe.kind_id || (kinder.length === 1 ? kinder[0].id : ''));
  const eltern = istEltern();
  return !!(await formDialog({
    titel: alt ? 'Meldung ändern' : (eltern ? 'Krank oder Urlaub melden' : 'Abwesenheit eintragen'),
    okLabel: alt ? 'Speichern' : (eltern ? 'Melden' : 'Eintragen'),
    inhalt: `
      ${alt ? `<p class="push-hint">${esc(alt.kind)}</p>` : `<div class="form-group"><label for="aw-kind">Kind</label>
        <select class="form-control" id="aw-kind">${kinder.length > 1 ? '<option value="">— bitte wählen —</option>' : ''}${kinderOptionen(kinder, kindId)}</select></div>`}
      <div class="form-group"><span class="form-label">Was?</span>
        <div class="wahl-reihe" role="radiogroup" aria-label="Art">
          ${['krank', 'urlaub', 'sonstiges'].map(a => `<label class="wahl"><input type="radio" name="aw-art" value="${a}"${art === a ? ' checked' : ''}> ${ABW_SYMBOL[a]} ${ABW_TITEL[a]}</label>`).join('')}
        </div></div>
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="aw-von">Von</label><input type="date" class="form-control" id="aw-von" value="${alt ? alt.von : heute}"></div>
        <div class="form-group"><label for="aw-bis">Bis (einschließlich)</label><input type="date" class="form-control" id="aw-bis" value="${alt ? alt.bis : heute}"></div>
      </div>
      <div class="chips" id="aw-schnell">
        <button type="button" class="chip" data-tage="0">nur heute</button>
        <button type="button" class="chip" data-tage="1">bis morgen</button>
        <button type="button" class="chip" data-woche="1">bis Freitag</button>
      </div>
      <div class="form-group"><label for="aw-kommentar">Hinweis (freiwillig)</label>
        <textarea class="form-control" id="aw-kommentar" rows="2" maxlength="500" placeholder="${eltern ? 'z. B. Fieber seit gestern Abend' : 'z. B. Anruf der Mutter um 7:10 Uhr'}">${esc(alt ? alt.kommentar : '')}</textarea></div>
      ${eltern ? '<p class="push-hint">Die Betreuung bekommt sofort eine Meldung. Ist dein Kind früher wieder gesund, ändere hier einfach das Ende.</p>' : '<p class="push-hint">Die Eltern des Kindes werden benachrichtigt.</p>'}`,
    zusatz: alt ? [{ text: 'Zurücknehmen', klasse: 'btn-danger', beiKlick: async () => {
      if (!(await confirmModal(`Diese Meldung zurücknehmen?\n\n${alt.kind}: ${ABW_TITEL[alt.art]} ${zeitraumKurz(alt.von, alt.bis)}`, { okLabel: 'Zurücknehmen' }))) return false;
      await api('DELETE', `/api/abwesenheiten/${alt.id}`);
      toast('Zurückgenommen', 'success');
      return true;
    } }] : [],
    nachAufbau: (box) => {
      const von = box.querySelector('#aw-von'), bis = box.querySelector('#aw-bis');
      // Das Ende folgt dem Beginn, solange es davor läge — niemand will „bis" von Hand nachziehen
      von.addEventListener('change', () => { if (bis.value < von.value) bis.value = von.value; });
      box.querySelectorAll('#aw-schnell .chip').forEach(c => c.addEventListener('click', () => {
        const start = von.value || heute;
        if (c.dataset.woche) { const wt = wochentagVon(start); bis.value = tagPlus(start, wt <= 5 ? 5 - wt : 0); }
        else bis.value = tagPlus(start, Number(c.dataset.tage));
      }));
    },
    beiOk: async (box) => {
      const kind = alt ? alt.kind_id : Number(feld(box, 'aw-kind'));
      if (!kind) { box.fehler('Bitte wähle das Kind.'); return false; }
      const body = { kind_id: kind, art: (box.querySelector('input[name="aw-art"]:checked') || {}).value, von: feld(box, 'aw-von'), bis: feld(box, 'aw-bis') || feld(box, 'aw-von'), kommentar: feld(box, 'aw-kommentar') };
      if (alt) await api('PUT', `/api/abwesenheiten/${alt.id}`, body); else await api('POST', '/api/abwesenheiten', body);
      toast(alt ? 'Gespeichert' : (eltern ? 'Gemeldet — die Betreuung weiß Bescheid.' : 'Eingetragen'), 'success');
      return true;
    },
  }));
}

function abwKarteHtml(a, heute) {
  const laeuft = a.von <= heute && a.bis >= heute;
  const vorbei = a.bis < heute;
  // Eltern ändern nichts, was ganz vorbei ist (der Server weist es ohnehin ab)
  const aendern = istTeam() || !vorbei;
  return `<div class="abw-karte abw-karte--${a.art}${vorbei ? ' abw-karte--vorbei' : ''}" data-id="${a.id}">
    <span class="abw-symbol">${ABW_SYMBOL[a.art]}</span>
    <div class="abw-text">
      <strong>${esc(a.kind)}</strong> — ${ABW_TITEL[a.art]} ${a.von === a.bis ? tagKurz(a.von) : `${tagKurz(a.von)} bis ${tagKurz(a.bis)}`}
      ${laeuft ? '<span class="marke marke--' + a.art + '">läuft</span>' : ''}${istTeam() && !a.gesehen ? '<span class="marke marke--offen">neu</span>' : ''}
      ${a.kommentar ? `<div class="abw-kommentar">${textHtml(a.kommentar)}</div>` : ''}
      <div class="abw-meta">gemeldet von ${esc(a.von_name)}${a.vom_team ? ' (Betreuung)' : ''}</div>
    </div>
    <span class="abw-knoepfe">
      ${istTeam() && !a.gesehen ? `<button class="btn btn-sm btn-primary" data-gesehen="${a.id}">Gesehen &#10003;</button>` : ''}
      ${aendern ? `<button class="btn btn-sm btn-outline" data-aendern="${a.id}">Ändern</button>` : ''}
    </span>
  </div>`;
}

/** Monatsübersicht: eine Zeile je Kind, eine Spalte je Tag. */
function abwMatrixHtml(kinder, abw, monat, frei) {
  const [jahr, mon] = monat.split('-').map(Number);
  const tage = new Date(Date.UTC(jahr, mon, 0)).getUTCDate();
  const heute = heuteIso();
  const liste = Array.from({ length: tage }, (_, i) => `${monat}-${String(i + 1).padStart(2, '0')}`);
  const kopf = liste.map(d => {
    const wt = wochentagVon(d);
    return `<th class="${wt > 5 ? 'abwm-we' : ''}${frei[d] ? ' abwm-frei' : ''}${d === heute ? ' abwm-heute' : ''}" title="${esc(frei[d] || tagLang(d))}"><span>${WT_KURZ[wt - 1][0]}</span>${Number(d.slice(8))}</th>`;
  }).join('');
  const zeilen = kinder.map(k => {
    const eigene = abw.filter(a => a.kind_id === k.id);
    const zellen = liste.map(d => {
      const a = eigene.find(x => x.von <= d && x.bis >= d);
      const wt = wochentagVon(d);
      const klasse = a ? `abwm-${a.art}` : (wt > 5 ? 'abwm-we' : (frei[d] ? 'abwm-frei' : ''));
      return `<td class="${klasse}${d === heute ? ' abwm-heute' : ''}"${a ? ` data-aendern="${a.id}" title="${esc(k.vorname)}: ${ABW_TITEL[a.art]} ${zeitraumKurz(a.von, a.bis)}"` : ''}></td>`;
    }).join('');
    return `<tr><th class="abwm-name">${kindKreis(k, 22)} ${esc(k.vorname)}</th>${zellen}</tr>`;
  }).join('');
  return `<div class="table-scroll abwm-rahmen"><table class="abwm"><thead><tr><th class="abwm-name"></th>${kopf}</tr></thead><tbody>${zeilen}</tbody></table></div>
    <p class="abwm-legende"><span class="abwm-probe abwm-krank"></span> krank <span class="abwm-probe abwm-urlaub"></span> Urlaub
      <span class="abwm-probe abwm-sonstiges"></span> sonst abwesend <span class="abwm-probe abwm-frei"></span> Feiertag / geschlossen</p>`;
}

async function renderAbwesenheit() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'abwesenheit');
  bindLayout();
  const heute = heuteIso();
  if (!_abwMonat) _abwMonat = heute.slice(0, 7);
  const team = istTeam();
  const [j, m] = _abwMonat.split('-').map(Number);
  const monatVon = `${_abwMonat}-01`, monatBis = `${_abwMonat}-${String(new Date(Date.UTC(j, m, 0)).getUTCDate()).padStart(2, '0')}`;
  // Liste: alles, was heute läuft oder noch kommt, dazu die letzten 60 Tage. Matrix (Team): der gewählte Monat.
  const von = tagPlus(heute, -60) < monatVon ? tagPlus(heute, -60) : monatVon;
  const bis = tagPlus(heute, 365) > monatBis ? tagPlus(heute, 365) : monatBis;
  const d = await seiteLaden(async () => {
    const [abw, kinder, kal] = await Promise.all([
      api('GET', `/api/abwesenheiten?von=${von}&bis=${bis}`),
      api('GET', '/api/kinder'),
      team ? api('GET', `/api/termine?von=${monatVon}&bis=${monatBis}`) : null]);
    return abw ? { abw: abw.abwesenheiten, kinder: kinderMitRecht(kinder && kinder.kinder, 'melden'), kal } : null;
  }, () => renderAbwesenheit());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;

  const kommend = d.abw.filter(a => a.bis >= heute).sort((x, y) => x.von.localeCompare(y.von));
  const vergangen = d.abw.filter(a => a.bis < heute).sort((x, y) => y.von.localeCompare(x.von));
  const ungesehen = team ? kommend.filter(a => !a.gesehen) : [];
  let matrix = '';
  if (team) {
    const frei = {};
    for (const f of (d.kal && d.kal.feiertage) || []) frei[f.datum] = f.name;
    for (const t of (d.kal && d.kal.termine) || []) {
      if (t.art !== 'geschlossen' || t.von_zeit) continue;
      for (let x = t.datum; x <= (t.bis_datum || t.datum); x = tagPlus(x, 1)) frei[x] = frei[x] || t.titel;
    }
    const imMonat = d.kinder.filter(k => (!k.betreuung_von || k.betreuung_von <= monatBis) && (!k.betreuung_bis || k.betreuung_bis >= monatVon));
    matrix = `<div class="card">
      <div class="monat-wahl"><button class="btn btn-sm btn-outline" id="abw-zurueck" aria-label="Monat zurück">&lsaquo;</button>
        <strong>${MONATE[m - 1]} ${j}</strong>
        <button class="btn btn-sm btn-outline" id="abw-vor" aria-label="Monat vor">&rsaquo;</button>
        ${_abwMonat !== heute.slice(0, 7) ? '<button class="btn btn-sm btn-outline" id="abw-heute">heute</button>' : ''}</div>
      ${imMonat.length ? abwMatrixHtml(imMonat, d.abw, _abwMonat, frei) : leerHtml('In diesem Monat ist kein Kind in Betreuung.')}
    </div>`;
  }

  main.innerHTML = `<div class="seite">
    ${seitenKopf(`${ABW_SYMBOL.krank} Krank / Urlaub`, `<button class="btn btn-primary" id="abw-neu">${team ? 'Eintragen' : 'Melden'}</button>`)}
    ${ungesehen.length ? `<div class="card card--aufgabe">
      <div class="karten-kopf"><h3>Neu gemeldet</h3>${ungesehen.length > 1 ? '<button class="btn btn-sm btn-outline" id="abw-alle-gesehen">Alle gesehen &#10003;</button>' : ''}</div>
      ${ungesehen.map(a => abwKarteHtml(a, heute)).join('')}</div>` : ''}
    ${matrix}
    <div class="card">
      <h3>Aktuell und geplant</h3>
      ${kommend.filter(a => !ungesehen.includes(a)).map(a => abwKarteHtml(a, heute)).join('') || (ungesehen.length ? '' : leerHtml(team ? 'Zurzeit fehlt niemand, und es ist nichts gemeldet.' : 'Zurzeit ist nichts gemeldet.'))}
    </div>
    ${vergangen.length ? `<details class="card abw-vergangen"><summary>Vergangene (${vergangen.length})</summary>${vergangen.map(a => abwKarteHtml(a, heute)).join('')}</details>` : ''}
  </div>`;

  const neu = async (alt) => { if (await abwesenheitFormular(alt)) renderAbwesenheit(); };
  document.getElementById('abw-neu').addEventListener('click', () => neu(null));
  main.querySelectorAll('[data-aendern]').forEach(el => el.addEventListener('click', () => {
    const a = d.abw.find(x => x.id === Number(el.dataset.aendern));
    if (a) neu(a);
  }));
  main.querySelectorAll('[data-gesehen]').forEach(b => b.addEventListener('click', async () => {
    try { await api('POST', `/api/abwesenheiten/${b.dataset.gesehen}/gesehen`); renderAbwesenheit(); } catch (e) { toast(e.message, 'error'); }
  }));
  document.getElementById('abw-alle-gesehen')?.addEventListener('click', async () => {
    try { await api('POST', '/api/abwesenheiten/gesehen'); renderAbwesenheit(); } catch (e) { toast(e.message, 'error'); }
  });
  const monatSchieben = (n) => { const x = new Date(Date.UTC(j, m - 1 + n, 1)); _abwMonat = x.toISOString().slice(0, 7); renderAbwesenheit(); };
  document.getElementById('abw-zurueck')?.addEventListener('click', () => monatSchieben(-1));
  document.getElementById('abw-vor')?.addEventListener('click', () => monatSchieben(1));
  document.getElementById('abw-heute')?.addEventListener('click', () => { _abwMonat = heute.slice(0, 7); renderAbwesenheit(); });
  // Aus einer Meldung gekommen: die Einträge dieses Kindes hervorheben
  const ziel = zielNehmen('abwesenheit');
  if (ziel) { const k = d.abw.find(a => a.kind_id === ziel.id && a.bis >= heute); if (k) hervorheben(main.querySelector(`.abw-karte[data-id="${k.id}"]`)); }
}
