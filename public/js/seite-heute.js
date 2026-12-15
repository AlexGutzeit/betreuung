// --- Heute: die Tagesübersicht des Teams ---
// Eine Zeile je Kind: Ist es gebucht, da, abgeholt, krank? Wer holt ab? Der häufigste Griff — „ist da" und
// „abgeholt" — ist EIN Tipp mit der aktuellen Uhrzeit; alles andere steht im Menü der Zeile. (routes/tag.js)
// Vergangene Tage lassen sich nachtragen (das steht dann im Protokoll), künftige nur ansehen.

/** Bring- und Abholzeit von Hand setzen (Korrektur oder Nachtrag). Liefert true, wenn gespeichert wurde. */
async function anwesenheitFormular(kind, datum) {
  const a = kind.anwesenheit || {};
  const vorschlag = Array.isArray(kind.gebucht) ? kind.gebucht : [];
  return !!(await formDialog({
    titel: `${kind.vorname} — ${tagNah(datum)}`,
    inhalt: `
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="an-gebracht">Gebracht um</label><input type="time" class="form-control" id="an-gebracht" value="${esc(a.gebracht || '')}"></div>
        <div class="form-group"><label for="an-abgeholt">Abgeholt um</label><input type="time" class="form-control" id="an-abgeholt" value="${esc(a.abgeholt || '')}"></div>
      </div>
      ${vorschlag.length ? `<div class="chips"><button type="button" class="chip" id="an-gebucht">gebuchte Zeit eintragen (${vorschlag[0]}–${vorschlag[1]})</button></div>` : ''}
      <div class="form-group"><label for="an-von">Abgeholt von (freiwillig)</label>
        <input type="text" class="form-control" id="an-von" maxlength="80" value="${esc(a.abgeholt_von || '')}" autocomplete="off">
        ${kind.abholberechtigte.length ? `<div class="chips">${kind.abholberechtigte.map(p => `<button type="button" class="chip" data-wer="${esc(p.text)}">${esc(p.text)}</button>`).join('')}</div>` : ''}</div>
      <div class="form-group"><label for="an-notiz">Notiz zum Tag (nur fürs Team)</label>
        <input type="text" class="form-control" id="an-notiz" maxlength="300" value="${esc(a.notiz || '')}"></div>
      ${datum !== heuteIso() ? '<p class="push-hint">Nachtrag: Die Änderung steht im Protokoll, weil sie den Stundennachweis verändert.</p>' : ''}`,
    nachAufbau: (box) => {
      box.querySelector('#an-gebucht')?.addEventListener('click', () => { box.querySelector('#an-gebracht').value = vorschlag[0]; box.querySelector('#an-abgeholt').value = vorschlag[1]; });
      box.querySelectorAll('[data-wer]').forEach(c => c.addEventListener('click', () => { box.querySelector('#an-von').value = c.dataset.wer; }));
    },
    beiOk: async (box) => {
      await api('PUT', `/api/tag/${kind.id}`, { datum, gebracht: feld(box, 'an-gebracht') || null, abgeholt: feld(box, 'an-abgeholt') || null, abgeholt_von: feld(box, 'an-von'), notiz: feld(box, 'an-notiz') });
      return true;
    },
  }));
}

function heuteZeileHtml(k, datum, istHeute, zukunft) {
  const a = k.anwesenheit;
  let stand, klasse = '';
  if (k.abwesend) { stand = `<span class="marke marke--${k.abwesend.art}">${ABW_SYMBOL[k.abwesend.art]} ${ABW_TEXT[k.abwesend.art]}${k.abwesend.bis > datum ? ' bis ' + tagKurz(k.abwesend.bis) : ''}</span>${k.abwesend.kommentar ? ` <span class="heute-klein">${esc(k.abwesend.kommentar)}</span>` : ''}`; klasse = 'heute-zeile--fehlt'; }
  else if (a && a.abgeholt) { stand = `<span class="marke marke--aus">${a.gebracht}–${a.abgeholt}${a.abgeholt_von ? ' · abgeholt von ' + esc(a.abgeholt_von) : ''}</span>`; klasse = 'heute-zeile--weg'; }
  else if (a && a.gebracht) { stand = `<span class="marke marke--gut">da seit ${a.gebracht}</span>`; klasse = 'heute-zeile--da'; }
  else if (k.gebucht) stand = `<span class="marke">${Array.isArray(k.gebucht) ? 'gebucht ' + k.gebucht[0] + '–' + k.gebucht[1] : 'wird erwartet'}</span>`;
  else stand = '<span class="marke marke--aus">heute nicht gebucht</span>'.replace('heute', istHeute ? 'heute' : 'an diesem Tag');

  // Der eine Knopf, der gerade dran ist. An einem vergangenen Tag gibt es keine „jetzt"-Knöpfe — dort trägt man Zeiten ein.
  let knopf = '';
  if (!zukunft && !k.abwesend) {
    if (istHeute && !(a && a.gebracht)) knopf = `<button class="btn btn-primary heute-knopf" data-jetzt="gebracht">Ist da</button>`;
    else if (istHeute && !(a && a.abgeholt)) knopf = `<button class="btn btn-outline heute-knopf" data-jetzt="abgeholt">Abgeholt</button>`;
    else if (!istHeute && !(a && a.gebracht)) knopf = `<button class="btn btn-outline heute-knopf" data-akt="zeiten">Zeiten</button>`;
  }
  return `<div class="heute-zeile ${klasse}" data-kind="${k.id}">
    <a class="heute-kind" href="#/kinder/${k.id}" title="Steckbrief öffnen">${kindKreis(k, 42)}</a>
    <div class="heute-mitte">
      <div class="heute-name"><strong>${esc(k.name)}</strong>${k.alter_text ? ` <span class="heute-klein">${esc(k.alter_text)}</span>` : ''}${k.geburtstag ? ' <span class="marke marke--info">&#127874; Geburtstag!</span>' : ''}</div>
      <div class="heute-stand">${stand}</div>
      ${k.allergien ? `<div class="heute-allergie" title="Allergien">&#9888;&#65039; ${esc(k.allergien)}</div>` : ''}
      ${heuteAbholungHtml(k)}
      ${a && a.notiz ? `<div class="heute-klein">&#128221; ${esc(a.notiz)}</div>` : ''}
      <div class="heute-zeichen">${k.tagesnotiz ? '<span title="Tagesnotiz geschrieben">&#128211;</span>' : ''}${k.vorrat_offen ? `<span title="${k.vorrat_offen} offene Bitte(n) an die Eltern">&#129530; ${k.vorrat_offen}</span>` : ''}</div>
    </div>
    <div class="heute-rechts">${knopf}<button class="btn btn-outline heute-mehr" data-akt="mehr" aria-label="Weitere Aktionen für ${esc(k.vorname)}">&#8943;</button></div>
  </div>`;
}

// Wer holt ab? Drei Fälle: eine offene Anfrage (rot — noch niemand), eine feste Meldung (mit Bild, wenn die Person
// einen Zugang hat: die Vertretung kennt die Oma vielleicht nicht) — oder nichts.
function heuteAbholungHtml(k) {
  const h = k.abholung;
  if (!h) return '';
  if (h.offen) {
    return `<div class="heute-abholung heute-abholung--offen">&#128663; <strong>Abholung angefragt — noch niemand</strong>${h.uhrzeit ? ' (um ' + h.uhrzeit + ')' : ''}
      <span class="heute-klein">${h.vom_team ? 'von der Betreuung' : 'von den Eltern'}${h.kommentar ? ' · ' + esc(h.kommentar) : ''}</span>
      <button class="btn btn-xs btn-outline" data-abholung-weg="${h.id}">erledigt</button></div>`;
  }
  return `<div class="heute-abholung${h.gesehen ? '' : ' heute-abholung--neu'}">&#128663; ${h.konto ? avatarHtml({ id: h.konto, name: h.wer }, 26, 'initialen') + ' ' : ''}<strong>${esc(h.wer)}</strong> holt ab${h.uhrzeit ? ' um ' + h.uhrzeit : ''}${h.kommentar ? ' — ' + esc(h.kommentar) : ''}
    ${h.gesehen ? '' : `<button class="btn btn-xs btn-primary" data-abholung-gesehen="${h.id}">gesehen &#10003;</button>`}</div>`;
}

/**
 * „Abholen lassen": Die Betreuung bittet die Familie, das Kind abzuholen (krank geworden, früher Schluss).
 * Die Frage geht an alle, die abholen dürfen und einen Zugang haben — und kommt immer an. Liefert true, wenn gefragt wurde.
 */
async function abholenLassenFormular(kind, datum) {
  const mitZugang = (kind.abholberechtigte || []).filter(p => p.konto);
  return !!(await formDialog({
    titel: `${kind.vorname} abholen lassen`,
    okLabel: 'Familie benachrichtigen',
    inhalt: `
      <p class="hinweis-box">Alle aus der Familie, die abholen dürfen und einen Zugang haben, bekommen <strong>sofort</strong> eine Meldung — wer zuerst „Ich hole ab" tippt, steht danach hier in der Zeile.</p>
      <div class="form-group"><label for="al-grund">Warum? (das liest die Familie)</label>
        <input type="text" class="form-control" id="al-grund" maxlength="300" placeholder="z. B. hat Fieber" autocomplete="off">
        <div class="chips">${['hat Fieber', 'fühlt sich nicht wohl', 'hat sich wehgetan', 'wir schließen heute früher'].map(g => `<button type="button" class="chip" data-grund="${g}">${g}</button>`).join('')}</div></div>
      <div class="form-group"><label for="al-uhr">Bis wann? (freiwillig)</label><input type="time" class="form-control" id="al-uhr"></div>
      <p class="push-hint">${mitZugang.length
        ? 'Die Meldung geht an: ' + mitZugang.map(p => esc(p.text)).join(', ') + '.'
        : '<strong>Achtung:</strong> In dieser Familie hat niemand einen Zugang mit „darf abholen" — die Anfrage steht dann nur hier. Bitte ruf an.'}</p>`,
    nachAufbau: (box) => box.querySelectorAll('[data-grund]').forEach(c => c.addEventListener('click', () => { box.querySelector('#al-grund').value = `${kind.vorname} ${c.dataset.grund}`.replace(/^(\S+) wir /, 'Wir '); })),
    beiOk: async (box) => {
      const r = await api('POST', '/api/abholungen/anfrage', { kind_id: kind.id, datum, uhrzeit: feld(box, 'al-uhr') || null, kommentar: feld(box, 'al-grund') });
      toast(r && r.empfaenger ? `Gefragt — ${r.empfaenger === 1 ? 'eine Person ist' : r.empfaenger + ' Personen sind'} benachrichtigt.` : 'Eingetragen — aber niemand hat die Meldung bekommen. Bitte ruf an.', r && r.empfaenger ? 'success' : 'error', 6000);
      return true;
    },
  }));
}

async function renderHeute(datumAusAdresse) {
  const heute = heuteIso();
  const ziel = zielNehmen('tag');
  const datum = (ziel && ziel.datum) || (istDatumIso(datumAusAdresse) ? datumAusAdresse : heute);
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'heute');
  bindLayout();
  const d = await seiteLaden(() => api('GET', `/api/tag?datum=${datum}`), () => renderHeute(datumAusAdresse));
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const istHeute = datum === heute, zukunft = datum > heute;
  // Reihenfolge: erst wer noch kommt oder da ist, dann die Abgeholten, zuletzt wer fehlt oder nicht gebucht ist
  const rang = (k) => k.abwesend ? 3 : (k.anwesenheit && k.anwesenheit.abgeholt) ? 2 : (k.gebucht || (k.anwesenheit && k.anwesenheit.gebracht)) ? 0 : 4;
  const kinder = [...d.kinder].sort((x, y) => rang(x) - rang(y) || x.name.localeCompare(y.name, 'de'));
  const z = d.zahlen;

  main.innerHTML = `<div class="seite">
    <div class="card heute-kopf">
      <div class="monat-wahl">
        <button class="btn btn-sm btn-outline" id="heute-zurueck" aria-label="Tag zurück">&lsaquo;</button>
        <strong>${istHeute ? 'Heute, ' : ''}${tagLang(datum)}</strong>
        <button class="btn btn-sm btn-outline" id="heute-vor" aria-label="Tag vor">&rsaquo;</button>
        ${istHeute ? '' : '<button class="btn btn-sm btn-outline" id="heute-heute">heute</button>'}
      </div>
      ${d.frei ? `<div class="start-banner start-banner--${d.frei.art}">${d.frei.art === 'feiertag' ? '&#127881; Feiertag' : '&#128683; Geschlossen'} — ${esc(d.frei.name)}</div>`
        : `<div class="heute-zahlen"><span><strong>${z.erwartet}</strong> erwartet</span><span><strong>${z.da}</strong> da</span><span><strong>${z.abgeholt}</strong> abgeholt</span><span><strong>${z.abwesend}</strong> abwesend</span></div>`}
      ${zukunft ? '<p class="push-hint">Ein Blick voraus: Eintragen lässt sich die Anwesenheit erst, wenn der Tag da ist.</p>' : ''}
    </div>
    <div class="card heute-liste">
      ${kinder.map(k => heuteZeileHtml(k, datum, istHeute, zukunft)).join('') || leerHtml('An diesem Tag ist kein Kind in Betreuung. Kinder legst du unter „Familien" an.')}
    </div>
  </div>`;

  const geh = (n) => navigate('/heute/' + tagPlus(datum, n));
  document.getElementById('heute-zurueck').addEventListener('click', () => geh(-1));
  document.getElementById('heute-vor').addEventListener('click', () => geh(1));
  document.getElementById('heute-heute')?.addEventListener('click', () => navigate('/heute'));
  const neu = () => renderHeute(datumAusAdresse);
  const kindVon = (el) => d.kinder.find(k => k.id === Number(el.closest('[data-kind]').dataset.kind));

  main.querySelectorAll('[data-jetzt]').forEach(b => b.addEventListener('click', async () => {
    const k = kindVon(b);
    b.disabled = true;
    try {
      await api('PUT', `/api/tag/${k.id}`, { jetzt: b.dataset.jetzt });
      // Rückgängig-Knopf in der Meldung: Ein Tipp daneben ist an der Tür schnell passiert
      toast(`${k.vorname}: ${b.dataset.jetzt === 'gebracht' ? 'ist da' : 'abgeholt'} (${jetztUhr()})`, 'success', 6000, { text: 'Rückgängig', beiKlick: async () => {
        try { await api('PUT', `/api/tag/${k.id}`, { [b.dataset.jetzt]: null }); neu(); } catch (e) { toast(e.message, 'error'); }
      } });
      neu();
    } catch (e) {
      toast(e.message, 'error'); b.disabled = false;
    }
  }));
  main.querySelectorAll('[data-abholung-gesehen]').forEach(b => b.addEventListener('click', async () => {
    try { await api('POST', `/api/abholungen/${b.dataset.abholungGesehen}/gesehen`); neu(); } catch (e) { toast(e.message, 'error'); }
  }));
  main.querySelectorAll('[data-abholung-weg]').forEach(b => b.addEventListener('click', async () => {
    if (!(await confirmModal('Die Anfrage zurücknehmen?\n\nDie Familie erfährt, dass sie sich erledigt hat.', { okLabel: 'Zurücknehmen', danger: false }))) return;
    try { await api('DELETE', `/api/abholungen/${b.dataset.abholungWeg}`); neu(); } catch (e) { toast(e.message, 'error'); }
  }));
  avatareLaden(main);
  main.querySelectorAll('[data-akt="zeiten"]').forEach(b => b.addEventListener('click', async () => { if (await anwesenheitFormular(kindVon(b), datum)) neu(); }));
  main.querySelectorAll('[data-akt="mehr"]').forEach(b => b.addEventListener('click', async () => {
    const k = kindVon(b);
    const wahl = await choiceModal('', [
      ...(zukunft ? [] : [{ value: 'zeiten', label: '🕗  Bring- und Abholzeit eintragen' }, { value: 'notiz', label: '📓  Tagesnotiz schreiben' }]),
      ...(k.abwesend ? [{ value: 'abw-aendern', label: `${k.abwesend.art === 'krank' ? '🤒' : '🏖️'}  ${ABW_TITEL[k.abwesend.art]} ändern oder zurücknehmen` }] : [{ value: 'krank', label: '🤒  Krank oder abwesend eintragen' }]),
      ...(zukunft || (k.anwesenheit && k.anwesenheit.abgeholt) ? [] : [{ value: 'abholen', label: '🚗  Abholen lassen (Familie benachrichtigen)' }]),
      { value: 'vorrat', label: '🧺  Die Eltern um etwas bitten' },
      { value: 'nachricht', label: '💬  Nachricht an die Familie' },
      { value: 'steckbrief', label: '👶  Steckbrief öffnen' },
    ], { title: k.name });
    if (wahl === 'zeiten') { if (await anwesenheitFormular(k, datum)) neu(); }
    else if (wahl === 'notiz') {
      let vorhandene = null;
      try { vorhandene = ((await api('GET', `/api/tagesnotizen?kind_id=${k.id}&von=${datum}&bis=${datum}`)).notizen || [])[0] || null; } catch (_) {}
      if (await tagesnotizFormular(k, datum, vorhandene)) neu();
    }
    else if (wahl === 'krank') { if (await abwesenheitFormular(null, { kind_id: k.id, art: 'krank' })) neu(); }
    else if (wahl === 'abw-aendern') { if (await abwesenheitFormular({ ...k.abwesend, kind_id: k.id, kind: k.name })) neu(); }
    else if (wahl === 'abholen') { if (await abholenLassenFormular(k, datum)) neu(); }
    else if (wahl === 'vorrat') { if (await vorratFormular(k.id)) neu(); }
    else if (wahl === 'nachricht') navigate('/nachrichten/' + k.familie_id);
    else if (wahl === 'steckbrief') navigate('/kinder/' + k.id);
  }));
  if (ziel && ziel.id) hervorheben(main.querySelector(`.heute-zeile[data-kind="${ziel.id}"]`));
}
