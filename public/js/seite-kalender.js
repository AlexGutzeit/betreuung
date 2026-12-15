// --- Kalender ---
// Monatsblatt plus Liste: Termine, Schließtage, Feiertage, Geburtstage. Alle sehen ihn; anlegen und ändern
// darf, wer das Recht hat (darfTermine). Ein Termin trägt, was mitzubringen ist, und — wenn gewünscht — die
// Zusagen der Familien und die Liste „wer bringt was". (routes/termine.js)

let _kalMonat = null;   // 'JJJJ-MM'
const TERMIN_ARTEN = { termin: 'Termin', ausflug: 'Ausflug', fest: 'Fest', elternabend: 'Elternabend', geschlossen: 'Geschlossen (Schließtag, Urlaub, Ausfall)' };
const SERIEN = [['', 'einmalig'], ['weekly', 'jede Woche'], ['weekly2', 'alle zwei Wochen'], ['monthly_weekday', 'jeden Monat am selben Wochentag'], ['monthly_date', 'jeden Monat am selben Datum'], ['yearly', 'jedes Jahr']];

/**
 * Termin anlegen oder ändern. `alt` = bestehender Termin; opts.ausfall = Schnellweg „Betreuung fällt aus",
 * opts.datum = Vorbelegung. Liefert true, wenn gespeichert wurde.
 */
async function terminFormular(alt, opts = {}) {
  const heute = heuteIso();
  const t = alt || { art: opts.ausfall ? 'geschlossen' : 'termin', datum: opts.datum || (opts.ausfall ? heute : ''), mitbringen: [], erinnern: true, titel: opts.ausfall ? 'Betreuung fällt aus' : '' };
  const serie = !!(alt && alt.serie_id);
  let umfang = 'einzeln';
  if (serie) {
    umfang = await choiceModal(`„${alt.titel}" gehört zu einer Serie (${alt.serie}).`, [
      { value: 'einzeln', label: `Nur diesen Termin (${tagKurz(alt.datum)})`, primary: true },
      { value: 'folgende', label: 'Diesen und alle folgenden' }], { title: 'Was soll geändert werden?' });
    if (!umfang) return false;
  }
  return !!(await formDialog({
    titel: alt ? 'Termin ändern' : (opts.ausfall ? 'Betreuung fällt aus' : 'Neuer Termin'),
    okLabel: alt ? 'Speichern' : (opts.ausfall ? 'Eintragen und alle benachrichtigen' : 'Anlegen'),
    breite: 580,
    inhalt: `
      ${opts.ausfall ? '<p class="hinweis-box">Alle Eltern und das Team bekommen <strong>sofort</strong> eine Meldung — auch wer Benachrichtigungen zu Terminen abgeschaltet hat. Der Tag steht im Kalender als geschlossen, und in der Tagesübersicht wird niemand erwartet.</p>' : ''}
      <div class="form-group"><label for="tf-titel">${opts.ausfall ? 'Grund (das lesen die Eltern)' : 'Titel'}</label>
        <input type="text" class="form-control" id="tf-titel" maxlength="120" value="${esc(t.titel || '')}" placeholder="${opts.ausfall ? 'z. B. Betreuung fällt aus — krank' : 'z. B. Waldtag'}" autocomplete="off">
        ${opts.ausfall ? `<div class="chips">${['Betreuung fällt aus — krank', 'Fortbildung', 'Urlaub', 'Brückentag'].map(g => `<button type="button" class="chip" data-titel="${g}">${g}</button>`).join('')}</div>` : ''}</div>
      <div class="form-group"${opts.ausfall ? ' hidden' : ''}><label for="tf-art">Art</label>
        <select class="form-control" id="tf-art">${Object.entries(TERMIN_ARTEN).map(([k, n]) => `<option value="${k}"${t.art === k ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="tf-datum">${opts.ausfall ? 'Von' : 'Am'}</label><input type="date" class="form-control" id="tf-datum" value="${esc(t.datum || '')}"></div>
        <div class="form-group"><label for="tf-bis">Bis (bei mehreren Tagen)</label><input type="date" class="form-control" id="tf-bis" value="${esc(t.bis_datum || '')}"></div>
      </div>
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="tf-von">Von (leer = ganztägig)</label><input type="time" class="form-control" id="tf-von" value="${esc(t.von_zeit || '')}"></div>
        <div class="form-group"><label for="tf-ende">Bis</label><input type="time" class="form-control" id="tf-ende" value="${esc(t.bis_zeit || '')}"></div>
      </div>
      <div id="tf-rest"${opts.ausfall ? ' hidden' : ''}>
        <div class="form-group"><label for="tf-ort">Ort (freiwillig)</label><input type="text" class="form-control" id="tf-ort" maxlength="200" value="${esc(t.ort || '')}"></div>
        <div class="form-group" id="tf-mit-gruppe"><label for="tf-mit">Was sollen die Kinder mitbringen? (eine Zeile je Ding)</label>
          <textarea class="form-control" id="tf-mit" rows="3" maxlength="1000" placeholder="Matschhose&#10;Wechselsocken&#10;Trinkflasche">${esc((t.mitbringen || []).join('\n'))}</textarea>
          <div class="push-hint">Steht auf der Startseite der Eltern und in der Erinnerung am Vorabend.</div></div>
      </div>
      <div class="form-group"><label for="tf-text">${opts.ausfall ? 'Mehr dazu (freiwillig)' : 'Beschreibung (freiwillig)'}</label>
        <textarea class="form-control" id="tf-text" rows="2" maxlength="4000">${esc(t.beschreibung || '')}</textarea></div>
      <div id="tf-schalter"${opts.ausfall ? ' hidden' : ''}>
        <label class="wahl wahl--zeile" id="tf-zusage-zeile"><input type="checkbox" id="tf-zusage"${t.zusage ? ' checked' : ''}> Die Familien sollen zu- oder absagen</label>
        <div class="form-group tf-eingerueckt" id="tf-frist-gruppe"${t.zusage ? '' : ' hidden'}><label for="tf-frist">Zusage bis (freiwillig)</label><input type="date" class="form-control" id="tf-frist" value="${esc(t.zusage_bis || '')}"></div>
        <label class="wahl wahl--zeile"><input type="checkbox" id="tf-erinnern"${t.erinnern !== false ? ' checked' : ''}> Am Vorabend erinnern</label>
        <label class="wahl wahl--zeile" id="tf-team-zeile"><input type="checkbox" id="tf-team"${t.nur_team ? ' checked' : ''}> Nur fürs Team (Eltern sehen den Termin nicht)</label>
      </div>
      ${alt ? '' : `<div class="form-group"${opts.ausfall ? ' hidden' : ''}><label for="tf-serie">Wiederholung</label>
        <select class="form-control" id="tf-serie">${SERIEN.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>
        <div class="form-row tf-eingerueckt" id="tf-serie-ende" hidden style="grid-template-columns:1fr 1fr">
          <div class="form-group"><label for="tf-serie-art">Endet</label>
            <select class="form-control" id="tf-serie-art"><option value="never">nie</option><option value="until">an einem Tag</option><option value="count">nach einer Anzahl</option></select></div>
          <div class="form-group"><label for="tf-serie-wert">&nbsp;</label>
            <input type="date" class="form-control" id="tf-serie-bis" hidden><input type="number" class="form-control" id="tf-serie-zahl" min="2" max="250" value="10" hidden></div>
        </div>`}`,
    nachAufbau: (box) => {
      const $ = (id) => box.querySelector('#' + id);
      box.querySelectorAll('[data-titel]').forEach(c => c.addEventListener('click', () => { $('tf-titel').value = c.dataset.titel; }));
      // Was bei „geschlossen" und „nur Team" keinen Sinn ergibt, wird ausgeblendet — der Server verwirft es ohnehin
      const abgleich = () => {
        const zu = $('tf-art').value === 'geschlossen', team = $('tf-team').checked && !zu;
        $('tf-mit-gruppe').hidden = zu;
        $('tf-team-zeile').hidden = zu;
        $('tf-zusage-zeile').hidden = zu || team;
        $('tf-frist-gruppe').hidden = zu || team || !$('tf-zusage').checked;
      };
      ['tf-art', 'tf-team', 'tf-zusage'].forEach(id => $(id).addEventListener('change', abgleich));
      abgleich();
      $('tf-datum').addEventListener('change', () => { if ($('tf-bis').value && $('tf-bis').value < $('tf-datum').value) $('tf-bis').value = ''; });
      if ($('tf-serie')) {
        const serieAbgleich = () => {
          $('tf-serie-ende').hidden = !$('tf-serie').value;
          $('tf-serie-bis').hidden = $('tf-serie-art').value !== 'until';
          $('tf-serie-zahl').hidden = $('tf-serie-art').value !== 'count';
        };
        $('tf-serie').addEventListener('change', serieAbgleich); $('tf-serie-art').addEventListener('change', serieAbgleich);
      }
    },
    beiOk: async (box) => {
      const body = {
        titel: feld(box, 'tf-titel'), art: feld(box, 'tf-art'), datum: feld(box, 'tf-datum'), bis_datum: feld(box, 'tf-bis') || null,
        von_zeit: feld(box, 'tf-von') || null, bis_zeit: feld(box, 'tf-ende') || null, ort: feld(box, 'tf-ort'), beschreibung: feld(box, 'tf-text'),
        mitbringen: feld(box, 'tf-mit'), zusage: feld(box, 'tf-zusage'), zusage_bis: feld(box, 'tf-frist') || null, erinnern: feld(box, 'tf-erinnern'), nur_team: feld(box, 'tf-team'),
      };
      if (!body.titel) { box.fehler('Bitte gib dem Termin einen Titel.'); return false; }
      if (!body.datum) { box.fehler('Bitte wähle das Datum.'); return false; }
      if (!alt && feld(box, 'tf-serie')) {
        const wahl = feld(box, 'tf-serie'), endArt = feld(box, 'tf-serie-art');
        body.serie = { freq: wahl === 'weekly2' ? 'weekly' : wahl, interval_weeks: wahl === 'weekly2' ? 2 : 1, end_type: endArt,
          end_until: endArt === 'until' ? feld(box, 'tf-serie-bis') : null, end_count: endArt === 'count' ? Number(feld(box, 'tf-serie-zahl')) : null };
      }
      if (alt) {
        const r = await api('PUT', `/api/termine/${alt.id}`, { ...body, umfang });
        toast(r.unchanged ? 'Nichts geändert' : (r.betroffen > 1 ? `${r.betroffen} Termine geändert` : 'Gespeichert'), r.unchanged ? 'info' : 'success');
      } else {
        const r = await api('POST', '/api/termine', body);
        toast(opts.ausfall ? 'Eingetragen — alle sind benachrichtigt.' : (r.anzahl > 1 ? `Serie mit ${r.anzahl} Terminen angelegt` : 'Termin angelegt'), 'success');
      }
      return true;
    },
  }));
}

/** Termin absagen (Papierkorb) — bei einer Serie mit der Frage nach dem Umfang. */
async function terminAbsagen(t) {
  let umfang = 'einzeln';
  if (t.serie_id) {
    umfang = await choiceModal(`„${t.titel}" gehört zu einer Serie (${t.serie}).`, [
      { value: 'einzeln', label: `Nur diesen Termin (${tagKurz(t.datum)})` },
      { value: 'folgende', label: 'Diesen und alle folgenden', danger: true }], { title: 'Was soll abgesagt werden?' });
    if (!umfang) return false;
  } else if (!(await confirmModal(`„${t.titel}" am ${tagKurz(t.datum)} absagen?\n\nAlle, die den Termin sehen, werden benachrichtigt. Er liegt danach im Papierkorb.`, { okLabel: 'Absagen' }))) return false;
  try {
    const r = await api('DELETE', `/api/termine/${t.id}?umfang=${umfang}`);
    toast(r.betroffen > 1 ? `${r.betroffen} Termine abgesagt` : 'Abgesagt', 'success');
    return true;
  } catch (e) { toast(e.message, 'error'); return false; }
}

/** Ein Termin im Einzelnen: alles lesen, zusagen, eintragen, wer was bringt. `neuZeichnen` nach jeder Änderung. */
async function terminAnzeigen(id, neuZeichnen) {
  let t;
  try { t = (await api('GET', `/api/termine/${id}`)).termin; } catch (e) { toast(e.message, 'error'); return; }
  // `eltern`: darf für seine Familie antworten und eintragen. Wer nur Bezugsperson ist (`liest`), sieht den Stand.
  const eltern = istElternteil(), liest = nurBezugsperson(), heute = heuteIso();
  const vorbei = (t.bis_datum || t.datum) < heute;
  const fristUm = t.zusage_bis && heute > t.zusage_bis;
  let geaendert = false;

  const zusageHtml = () => {
    if (!t.zusage) return '';
    const z = t.zusagen;
    if (liest) return `<div class="termin-block"><h4>Zusagen</h4><p class="push-hint">Bisher: ${z.ja} ${z.ja === 1 ? 'Familie hat' : 'Familien haben'} zugesagt${z.personen ? ` (${z.personen} Personen)` : ''}, ${z.nein} abgesagt. Zu- und absagen können die Eltern.</p></div>`;
    if (eltern) {
      const m = z.meine;
      return `<div class="termin-block"><h4>Kommt ihr?</h4>
        ${m ? `<p>Eure Antwort: <strong>${m.antwort === 'ja' ? 'Wir kommen' + (m.personen ? ` (${m.personen} ${m.personen === 1 ? 'Person' : 'Personen'})` : '') : 'Wir kommen nicht'}</strong>${m.kommentar ? ' — ' + esc(m.kommentar) : ''}</p>` : ''}
        ${vorbei || fristUm ? `<p class="push-hint">${vorbei ? 'Der Termin ist vorbei.' : 'Die Frist ist abgelaufen — bitte sprich die Betreuung an.'}</p>` : `
          <div class="form-row" style="grid-template-columns:120px 1fr">
            <div class="form-group"><label for="tz-personen">Personen</label><input type="number" class="form-control" id="tz-personen" min="1" max="30" value="${m && m.personen ? m.personen : ''}"></div>
            <div class="form-group"><label for="tz-kommentar">Hinweis (freiwillig)</label><input type="text" class="form-control" id="tz-kommentar" maxlength="300" value="${esc(m ? m.kommentar : '')}"></div>
          </div>
          <div class="termin-zusage-knoepfe">
            <button type="button" class="btn ${m && m.antwort === 'ja' ? 'btn-primary' : 'btn-outline'}" data-zusage="ja">&#10003; Wir kommen</button>
            <button type="button" class="btn ${m && m.antwort === 'nein' ? 'btn-danger' : 'btn-outline'}" data-zusage="nein">&#10007; Wir kommen nicht</button>
          </div>
          ${t.zusage_bis ? `<p class="push-hint">Bitte bis ${tagKurz(t.zusage_bis)} antworten.</p>` : ''}`}
        <p class="push-hint">Bisher: ${z.ja} ${z.ja === 1 ? 'Familie hat' : 'Familien haben'} zugesagt${z.personen ? ` (${z.personen} Personen)` : ''}, ${z.nein} abgesagt.</p></div>`;
    }
    return `<div class="termin-block"><h4>Zusagen${t.zusage_bis ? ` <span class="marke">bis ${tagKurz(t.zusage_bis)}</span>` : ''}</h4>
      <p><strong>${z.ja}</strong> kommen${z.personen ? ` (${z.personen} Personen)` : ''} · <strong>${z.nein}</strong> kommen nicht · <strong>${z.offen.length}</strong> offen</p>
      ${z.liste.length ? `<ul class="termin-zusagen">${z.liste.map(x => `<li><span class="marke marke--${x.antwort === 'ja' ? 'gut' : 'aus'}">${x.antwort === 'ja' ? 'kommt' : 'kommt nicht'}</span> ${esc(x.familie)}${x.personen ? ` · ${x.personen} Pers.` : ''}${x.kommentar ? ' — ' + esc(x.kommentar) : ''}</li>`).join('')}</ul>` : ''}
      ${z.offen.length ? `<p class="push-hint">Noch keine Antwort: ${z.offen.map(o => esc(o.familie)).join(', ')}</p>` : ''}</div>`;
  };
  const beitragHtml = () => {
    if (t.nur_team || t.art === 'geschlossen') return '';
    const darf = liest ? false : (eltern ? !vorbei : darfTermine());
    if (!t.beitraege.length && !darf) return '';
    return `<div class="termin-block"><h4>Wer bringt was?</h4>
      ${t.beitraege.length ? `<ul class="termin-beitraege">${t.beitraege.map(x => `<li>
        <span>${esc(x.text)}${x.vergeben ? ` <span class="marke ${x.meiner ? 'marke--gut' : ''}">${x.meiner ? 'bringen wir' : (x.familie ? esc(x.familie) : 'vergeben')}</span>` : ' <span class="marke marke--offen">noch frei</span>'}</span>
        <span>${eltern && !x.vergeben && !vorbei ? `<button type="button" class="btn btn-xs btn-primary" data-nehmen="${x.id}">Bringen wir</button>` : ''}
          ${(eltern && x.meiner && !vorbei) || (!eltern && !liest && darfTermine()) ? `<button type="button" class="btn btn-xs btn-outline" data-weg="${x.id}" aria-label="${eltern ? 'Doch nicht' : 'Streichen'}">${eltern ? 'doch nicht' : '&#128465;'}</button>` : ''}</span></li>`).join('')}</ul>` : ''}
      ${darf ? `<div class="termin-beitrag-neu"><input type="text" class="form-control" id="tb-text" maxlength="120" placeholder="${eltern ? 'Wir bringen … (z. B. Nudelsalat)' : 'Posten vorgeben, z. B. Kuchen'}" autocomplete="off">
        <button type="button" class="btn btn-outline" id="tb-neu">${eltern ? 'Eintragen' : 'Vorgeben'}</button></div>` : ''}</div>`;
  };
  const inhalt = () => `
    <p class="termin-wann">${TERMIN_SYMBOL[t.art] || ''} <strong>${esc(t.wann)}</strong>${t.serie ? ` <span class="marke">&#128257; ${esc(t.serie)}</span>` : ''}${t.nur_team ? ' <span class="marke">nur Team</span>' : ''}</p>
    ${t.ort ? `<p>&#128205; ${esc(t.ort)}</p>` : ''}
    ${t.beschreibung ? `<p>${textHtml(t.beschreibung)}</p>` : ''}
    ${t.mitbringen.length ? `<div class="termin-block termin-mitbringen"><h4>&#127890; Bitte mitbringen</h4><ul>${t.mitbringen.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
    <div id="termin-zusage">${zusageHtml()}</div><div id="termin-beitrag">${beitragHtml()}</div>`;

  await formDialog({
    titel: t.titel, okLabel: null, breite: 560, ohneFokus: true, inhalt: `<div id="termin-inhalt">${inhalt()}</div>`,
    zusatz: darfTermine() ? [
      { text: 'Absagen', klasse: 'btn-danger', beiKlick: async () => { if (!(await terminAbsagen(t))) return false; geaendert = true; return true; } },
      { text: 'Ändern', klasse: 'btn-outline', beiKlick: async () => { if (!(await terminFormular(t))) return false; geaendert = true; return true; } }] : [],
    nachAufbau: (box) => {
      const binden = () => {
        const neu = (r) => { t = r.termin; geaendert = true; box.querySelector('#termin-inhalt').innerHTML = inhalt(); binden(); };
        const versuch = async (fn) => { box.fehler(''); try { neu(await fn()); } catch (e) { box.fehler(e.message); } };
        box.querySelectorAll('[data-zusage]').forEach(b => b.addEventListener('click', () => versuch(() => api('POST', `/api/termine/${t.id}/zusage`,
          { antwort: b.dataset.zusage, personen: feld(box, 'tz-personen') || null, kommentar: feld(box, 'tz-kommentar') }))));
        box.querySelectorAll('[data-nehmen]').forEach(b => b.addEventListener('click', () => versuch(() => api('POST', `/api/termine/beitraege/${b.dataset.nehmen}/uebernehmen`))));
        box.querySelectorAll('[data-weg]').forEach(b => b.addEventListener('click', () => versuch(() => api('DELETE', `/api/termine/beitraege/${b.dataset.weg}`))));
        const eintragen = () => { const text = feld(box, 'tb-text'); if (text) versuch(() => api('POST', `/api/termine/${t.id}/beitraege`, { text })); };
        box.querySelector('#tb-neu')?.addEventListener('click', eintragen);
        box.querySelector('#tb-text')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); eintragen(); } });
      };
      binden();
    },
  });
  if (geaendert && neuZeichnen) neuZeichnen();
}

async function renderKalender() {
  const heute = heuteIso();
  const ziel = zielNehmen('termin');
  if (ziel && ziel.datum) _kalMonat = ziel.datum.slice(0, 7);
  if (!_kalMonat) _kalMonat = heute.slice(0, 7);
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'kalender');
  bindLayout();
  const [j, m] = _kalMonat.split('-').map(Number);
  const erster = `${_kalMonat}-01`, letzter = `${_kalMonat}-${String(new Date(Date.UTC(j, m, 0)).getUTCDate()).padStart(2, '0')}`;
  // Das Blatt zeigt ganze Wochen: vom Montag vor dem Ersten bis zum Sonntag nach dem Letzten
  const von = tagPlus(erster, 1 - wochentagVon(erster)), bis = tagPlus(letzter, 7 - wochentagVon(letzter));
  const d = await seiteLaden(() => api('GET', `/api/termine?von=${von}&bis=${bis}`), () => renderKalender());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;

  const amTag = (tag) => ({
    termine: d.termine.filter(t => t.datum <= tag && (t.bis_datum || t.datum) >= tag),
    feiertag: (d.feiertage.find(f => f.datum === tag) || {}).name,
    geburtstage: d.geburtstage.filter(g => g.datum === tag),
  });
  const zellen = [];
  for (let tag = von; tag <= bis; tag = tagPlus(tag, 1)) {
    const x = amTag(tag), wt = wochentagVon(tag);
    const zu = x.termine.some(t => t.art === 'geschlossen' && !t.von_zeit);
    zellen.push(`<div class="kal-zelle${tag.slice(0, 7) !== _kalMonat ? ' kal-zelle--fremd' : ''}${wt > 5 ? ' kal-zelle--we' : ''}${x.feiertag || zu ? ' kal-zelle--frei' : ''}${tag === heute ? ' kal-zelle--heute' : ''}" data-tag="${tag}" role="button" tabindex="0" aria-label="${tagLang(tag)}">
      <span class="kal-nr">${Number(tag.slice(8))}</span>
      ${x.feiertag ? `<span class="kal-eintrag kal-eintrag--feiertag">${esc(x.feiertag)}</span>` : ''}
      ${x.geburtstage.map(g => `<span class="kal-eintrag kal-eintrag--geburtstag">&#127874; ${esc(g.name)}</span>`).join('')}
      ${x.termine.map(t => `<span class="kal-eintrag kal-eintrag--${esc(t.art)}${t.nur_team ? ' kal-eintrag--team' : ''}" data-termin="${t.id}">${t.von_zeit && t.datum === tag ? t.von_zeit + ' ' : ''}${esc(t.titel)}</span>`).join('')}
    </div>`);
  }
  // Liste: was im Monat liegt, Tag für Tag — auf dem Handy die eigentliche Ansicht
  const listenTage = [];
  for (let tag = erster; tag <= letzter; tag = tagPlus(tag, 1)) {
    const x = amTag(tag);
    if (!x.termine.length && !x.feiertag && !x.geburtstage.length) continue;
    listenTage.push(`<div class="kal-tag${tag < heute ? ' kal-tag--vorbei' : ''}${tag === heute ? ' kal-tag--heute' : ''}" data-listentag="${tag}">
      <div class="kal-tag-datum"><strong>${WT_KURZ[wochentagVon(tag) - 1]}</strong><span>${Number(tag.slice(8))}.</span></div>
      <div class="kal-tag-eintraege">
        ${x.feiertag ? `<div class="kal-zeile kal-zeile--feiertag">&#127881; ${esc(x.feiertag)}</div>` : ''}
        ${x.geburtstage.map(g => `<div class="kal-zeile kal-zeile--geburtstag">&#127874; ${esc(g.name)} wird ${g.alter}</div>`).join('')}
        ${x.termine.map(t => `<button type="button" class="kal-zeile kal-zeile--${esc(t.art)}" data-termin="${t.id}">
          <span>${TERMIN_SYMBOL[t.art] || ''} <strong>${esc(t.titel)}</strong>${t.von_zeit && t.datum === tag ? ` · ${t.von_zeit}${t.bis_zeit ? '–' + t.bis_zeit : ''}` : ''}${t.bis_datum ? ` <span class="marke">${zeitraumKurz(t.datum, t.bis_datum)}</span>` : ''}${t.nur_team ? ' <span class="marke">nur Team</span>' : ''}${t.serie ? ' <span title="Serie">&#128257;</span>' : ''}</span>
          ${t.mitbringen.length ? `<span class="kal-zeile-mit">&#127890; ${t.mitbringen.map(esc).join(', ')}</span>` : ''}
          ${t.zusage && t.zusagen ? `<span class="kal-zeile-mit">${istEltern() ? (t.zusagen.darf === false ? '' : (t.zusagen.meine ? (t.zusagen.meine.antwort === 'ja' ? '&#10003; zugesagt' : '&#10007; abgesagt') : '<span class="marke marke--offen">bitte zu- oder absagen</span>')) : `${t.zusagen.ja} ${t.zusagen.ja === 1 ? 'Zusage' : 'Zusagen'} · ${t.zusagen.offen.length} offen`}</span>` : ''}
        </button>`).join('')}
      </div></div>`);
  }

  main.innerHTML = `<div class="seite seite--breit">
    <div class="card">
      <div class="monat-wahl">
        <button class="btn btn-sm btn-outline" id="kal-zurueck" aria-label="Monat zurück">&lsaquo;</button>
        <strong class="kal-titel">${MONATE[m - 1]} ${j}</strong>
        <button class="btn btn-sm btn-outline" id="kal-vor" aria-label="Monat vor">&rsaquo;</button>
        ${_kalMonat !== heute.slice(0, 7) ? '<button class="btn btn-sm btn-outline" id="kal-heute">heute</button>' : ''}
        ${darfTermine() ? '<button class="btn btn-sm btn-danger kal-ausfall" id="kal-ausfall">&#128683; Betreuung fällt aus</button>' : ''}
      </div>
      <div class="kal-blatt" aria-hidden="false">
        ${WT_KURZ.map(w => `<div class="kal-kopf">${w}</div>`).join('')}${zellen.join('')}
      </div>
    </div>
    <div class="card kal-liste">
      <h3>${MONATE[m - 1]} im Überblick</h3>
      ${listenTage.join('') || leerHtml('In diesem Monat steht nichts im Kalender.')}
    </div>
  </div>`;

  const schieben = (n) => { _kalMonat = new Date(Date.UTC(j, m - 1 + n, 1)).toISOString().slice(0, 7); renderKalender(); };
  document.getElementById('kal-zurueck').addEventListener('click', () => schieben(-1));
  document.getElementById('kal-vor').addEventListener('click', () => schieben(1));
  document.getElementById('kal-heute')?.addEventListener('click', () => { _kalMonat = heute.slice(0, 7); renderKalender(); });
  document.getElementById('kal-ausfall')?.addEventListener('click', async () => { if (await terminFormular(null, { ausfall: true })) renderKalender(); });
  main.querySelectorAll('[data-termin]').forEach(el => el.addEventListener('click', (e) => { e.stopPropagation(); terminAnzeigen(el.dataset.termin, () => renderKalender()); }));
  // Ein Tag im Blatt: springt in der Liste dorthin — oder legt (mit Recht) an einem leeren Tag einen Termin an
  const tagGewaehlt = async (tag) => {
    const inListe = main.querySelector(`[data-listentag="${tag}"]`);
    if (inListe) { hervorheben(inListe); return; }
    if (darfTermine() && tag.slice(0, 7) === _kalMonat && await terminFormular(null, { datum: tag })) renderKalender();
  };
  main.querySelectorAll('.kal-zelle').forEach(z => {
    z.addEventListener('click', () => tagGewaehlt(z.dataset.tag));
    z.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tagGewaehlt(z.dataset.tag); } });
  });
  if (ziel && ziel.id) {
    const el = main.querySelector(`.kal-liste [data-termin="${ziel.id}"]`);
    if (el) hervorheben(el);
    terminAnzeigen(ziel.id, () => renderKalender());
  } else if (_kalMonat === heute.slice(0, 7)) {
    // Im laufenden Monat steht „heute" (oder der nächste Tag mit Eintrag) in der Liste oben im Blick — ohne zu springen
    const naechster = [...main.querySelectorAll('[data-listentag]')].find(el => el.dataset.listentag >= heute);
    if (naechster) naechster.classList.add('kal-tag--naechster');
  }
}
