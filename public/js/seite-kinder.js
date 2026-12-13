// --- Kinder und Steckbrief ---
// Eltern sehen ihr Kind (oder ihre Kinder), das Team alle. Der Steckbrief sammelt, was die Betreuung über ein
// Kind wissen muss: Betreuungszeiten, Allergien, Hinweise, Kinderarzt, Einwilligungen, wer abholen darf und
// wen man im Notfall anruft. (routes/familien.js)
//   * Eltern ändern, was nur sie wissen: Allergien, Hinweise, Kinderarzt und die Kontakte. Das Team erfährt es.
//   * Stammdaten, Zeiten und Einwilligungen pflegt, wer Familien pflegen darf (darfKinder).

/** „Mo 08:00–15:00 · Mi 08:00–12:00" — oder der Hinweis, dass nichts hinterlegt ist. */
function zeitenText(zeiten) {
  const tage = Object.keys(zeiten || {}).map(Number).sort();
  if (!tage.length) return 'keine festen Zeiten hinterlegt (jeder Werktag gilt als Betreuungstag)';
  return tage.map(t => `${WT_KURZ[t - 1]} ${zeiten[t][0]}–${zeiten[t][1]}`).join(' · ');
}
/** Summe der gebuchten Stunden je Woche als Text („31,5 Std./Woche") — oder ''. */
function zeitenSumme(zeiten) {
  let min = 0;
  for (const z of Object.values(zeiten || {})) { const [h1, m1] = z[0].split(':').map(Number), [h2, m2] = z[1].split(':').map(Number); min += (h2 * 60 + m2) - (h1 * 60 + m1); }
  return min ? `${String(Math.round(min / 6) / 10).replace('.', ',')} Std./Woche` : '';
}

/** Stammdaten eines Kindes anlegen oder ändern (Team mit Recht). Liefert das gespeicherte Kind oder null. */
async function kindFormular(alt, familieId, familien) {
  const betrieb = await ladeBetrieb();
  const k = alt || { zeiten: {}, einwilligungen: [] };
  // Die Liste der Einwilligungen: was die Einstellungen anbieten — plus, was das Kind schon hat
  const einw = [...new Set([...(betrieb.einwilligungen || []), ...(k.einwilligungen || [])])];
  return await formDialog({
    titel: alt ? `${alt.vorname} — Stammdaten` : 'Neues Kind',
    okLabel: alt ? 'Speichern' : 'Anlegen',
    breite: 600,
    inhalt: `
      ${familien && familien.length ? `<div class="form-group"><label for="kf-familie">Familie</label>
        <select class="form-control" id="kf-familie">${familien.map(f => `<option value="${f.id}"${Number(alt ? alt.familie_id : familieId) === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>` : ''}
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="kf-vorname">Vorname</label><input type="text" class="form-control" id="kf-vorname" maxlength="60" value="${esc(k.vorname || '')}" autocomplete="off"></div>
        <div class="form-group"><label for="kf-nachname">Nachname</label><input type="text" class="form-control" id="kf-nachname" maxlength="60" value="${esc(k.nachname || '')}" autocomplete="off"></div>
      </div>
      <div class="form-group"><label for="kf-geburt">Geburtsdatum</label><input type="date" class="form-control" id="kf-geburt" max="${heuteIso()}" value="${esc(k.geburtsdatum || '')}"></div>
      <div class="form-row" style="grid-template-columns:1fr 1fr">
        <div class="form-group"><label for="kf-von">Erster Betreuungstag</label><input type="date" class="form-control" id="kf-von" value="${esc(k.betreuung_von || '')}"></div>
        <div class="form-group"><label for="kf-bis">Letzter Betreuungstag</label><input type="date" class="form-control" id="kf-bis" value="${esc(k.betreuung_bis || '')}"></div>
      </div>
      <p class="push-hint">Außerhalb dieser Zeit zählt das Kind in der Tagesübersicht nicht mit. Leer = ohne Grenze.</p>
      <div class="form-group"><span class="form-label">Gebuchte Betreuungszeit</span>
        <div class="zeiten-raster">
          ${[1, 2, 3, 4, 5].map(t => { const z = (k.zeiten || {})[t]; return `<label class="zeiten-tag"><input type="checkbox" class="kf-tag" data-tag="${t}"${z ? ' checked' : ''}> ${WT_KURZ[t - 1]}</label>
            <input type="time" class="form-control kf-zeit" data-tag="${t}" data-teil="0" value="${z ? z[0] : ''}" aria-label="${WT_LANG[t - 1]} von"${z ? '' : ' disabled'}>
            <input type="time" class="form-control kf-zeit" data-tag="${t}" data-teil="1" value="${z ? z[1] : ''}" aria-label="${WT_LANG[t - 1]} bis"${z ? '' : ' disabled'}>`; }).join('')}
        </div>
        <div class="chips"><button type="button" class="chip" id="kf-alle">Mo–Fr ${betrieb.betreuung_von}–${betrieb.betreuung_bis}</button><button type="button" class="chip" id="kf-keine">keine festen Zeiten</button></div>
        <div class="push-hint">Daraus ergibt sich, an welchen Tagen das Kind erwartet wird, und die Spalte „gebucht" im Stundennachweis.</div></div>
      <div class="form-group"><label for="kf-allergien">Allergien und Unverträglichkeiten</label><textarea class="form-control" id="kf-allergien" rows="2" maxlength="2000">${esc(k.allergien || '')}</textarea></div>
      <div class="form-group"><label for="kf-hinweise">Hinweise (Medikamente, Schlaf, Besonderheiten)</label><textarea class="form-control" id="kf-hinweise" rows="2" maxlength="4000">${esc(k.hinweise || '')}</textarea></div>
      <div class="form-group"><label for="kf-arzt">Kinderarzt (Name, Telefon)</label><input type="text" class="form-control" id="kf-arzt" maxlength="500" value="${esc(k.arzt || '')}"></div>
      ${einw.length ? `<div class="form-group"><span class="form-label">Die Eltern haben eingewilligt in</span>
        <div class="einw-liste">${einw.map(e => `<label class="wahl wahl--zeile"><input type="checkbox" class="kf-einw" value="${esc(e)}"${(k.einwilligungen || []).includes(e) ? ' checked' : ''}> ${esc(e)}</label>`).join('')}</div>
        <div class="push-hint">Nur anhaken, was dir die Eltern wirklich erlaubt haben. Die Liste selbst steht in den Einstellungen.</div></div>` : ''}`,
    nachAufbau: (box) => {
      const zeiten = (t) => [...box.querySelectorAll(`.kf-zeit[data-tag="${t}"]`)];
      box.querySelectorAll('.kf-tag').forEach(h => h.addEventListener('change', () => {
        const [von, bis] = zeiten(h.dataset.tag);
        von.disabled = bis.disabled = !h.checked;
        if (h.checked && !von.value) { von.value = betrieb.betreuung_von; bis.value = betrieb.betreuung_bis; }
      }));
      box.querySelector('#kf-alle').addEventListener('click', () => box.querySelectorAll('.kf-tag').forEach(h => { h.checked = true; const [von, bis] = zeiten(h.dataset.tag); von.disabled = bis.disabled = false; von.value = betrieb.betreuung_von; bis.value = betrieb.betreuung_bis; }));
      box.querySelector('#kf-keine').addEventListener('click', () => box.querySelectorAll('.kf-tag').forEach(h => { h.checked = false; zeiten(h.dataset.tag).forEach(z => { z.disabled = true; z.value = ''; }); }));
    },
    beiOk: async (box) => {
      const zeiten = {};
      for (const h of box.querySelectorAll('.kf-tag:checked')) {
        const [von, bis] = [...box.querySelectorAll(`.kf-zeit[data-tag="${h.dataset.tag}"]`)].map(z => z.value);
        if (!von || !bis) { box.fehler(`${WT_LANG[h.dataset.tag - 1]}: bitte beide Uhrzeiten angeben.`); return false; }
        zeiten[h.dataset.tag] = [von, bis];
      }
      const body = { vorname: feld(box, 'kf-vorname'), nachname: feld(box, 'kf-nachname'), geburtsdatum: feld(box, 'kf-geburt') || null,
        betreuung_von: feld(box, 'kf-von') || null, betreuung_bis: feld(box, 'kf-bis') || null, zeiten,
        allergien: feld(box, 'kf-allergien'), hinweise: feld(box, 'kf-hinweise'), arzt: feld(box, 'kf-arzt'),
        einwilligungen: [...box.querySelectorAll('.kf-einw:checked')].map(e => e.value) };
      if (box.querySelector('#kf-familie')) body.familie_id = Number(feld(box, 'kf-familie')); else if (!alt) body.familie_id = familieId;
      if (!body.vorname) { box.fehler('Bitte gib den Vornamen an.'); return false; }
      const r = alt ? await api('PUT', `/api/kinder/${alt.id}`, body) : await api('POST', '/api/kinder', body);
      toast(alt ? 'Gespeichert' : `${body.vorname} ist angelegt`, 'success');
      return r.kind;
    },
  });
}

/** Was Eltern selbst ändern: Allergien, Hinweise, Kinderarzt. */
async function kindGesundheitFormular(kind) {
  return await formDialog({
    titel: `${kind.vorname} — Gesundheit und Hinweise`,
    inhalt: `
      <div class="form-group"><label for="kg-allergien">Allergien und Unverträglichkeiten</label><textarea class="form-control" id="kg-allergien" rows="3" maxlength="2000">${esc(kind.allergien)}</textarea></div>
      <div class="form-group"><label for="kg-hinweise">Hinweise für die Betreuung (Medikamente, Schlaf, Besonderheiten)</label><textarea class="form-control" id="kg-hinweise" rows="3" maxlength="4000">${esc(kind.hinweise)}</textarea></div>
      <div class="form-group"><label for="kg-arzt">Kinderarzt (Name, Telefon)</label><input type="text" class="form-control" id="kg-arzt" maxlength="500" value="${esc(kind.arzt)}"></div>
      <p class="push-hint">Die Betreuung bekommt eine Meldung, dass sich hier etwas geändert hat.</p>`,
    beiOk: async (box) => {
      const r = await api('PUT', `/api/kinder/${kind.id}`, { allergien: feld(box, 'kg-allergien'), hinweise: feld(box, 'kg-hinweise'), arzt: feld(box, 'kg-arzt') });
      toast(r.unchanged ? 'Nichts geändert' : 'Gespeichert — die Betreuung weiß Bescheid.', r.unchanged ? 'info' : 'success');
      return r.kind;
    },
  });
}

/** Abholberechtigte und Notfallkontakte: die ganze Liste in einem Dialog. */
async function kindKontakteFormular(kind) {
  let liste = kind.kontakte.map(k => ({ ...k }));
  const zeile = (k, i) => `<div class="kontakt-zeile" data-i="${i}">
      <input type="text" class="form-control" data-f="name" maxlength="80" placeholder="Name" value="${esc(k.name || '')}" aria-label="Name">
      <input type="text" class="form-control" data-f="beziehung" maxlength="60" placeholder="z. B. Oma" value="${esc(k.beziehung || '')}" aria-label="Beziehung zum Kind">
      <input type="tel" class="form-control" data-f="telefon" maxlength="40" placeholder="Telefon" value="${esc(k.telefon || '')}" aria-label="Telefon">
      <label class="wahl"><input type="checkbox" data-f="abholberechtigt"${k.abholberechtigt ? ' checked' : ''}> darf abholen</label>
      <label class="wahl"><input type="checkbox" data-f="notfall"${k.notfall ? ' checked' : ''}> im Notfall anrufen</label>
      <button type="button" class="btn btn-sm btn-outline" data-weg="${i}" aria-label="Kontakt entfernen">&#128465;</button>
    </div>`;
  return await formDialog({
    titel: `${kind.vorname} — wer darf abholen, wen anrufen?`,
    breite: 640,
    inhalt: `<p class="push-hint">Menschen ohne eigenes Konto: Großeltern, Nachbarn, Tagesvertretung. Die Eltern selbst müssen hier nicht stehen.</p>
      <div id="kk-liste"></div>
      <button type="button" class="btn btn-sm btn-outline" id="kk-neu">+ Kontakt hinzufügen</button>`,
    nachAufbau: (box) => {
      const lesen = () => { liste = [...box.querySelectorAll('.kontakt-zeile')].map(z => Object.fromEntries([...z.querySelectorAll('[data-f]')].map(f => [f.dataset.f, f.type === 'checkbox' ? f.checked : f.value.trim()]))); };
      const zeichnen = () => {
        box.querySelector('#kk-liste').innerHTML = liste.map(zeile).join('') || leerHtml('Noch niemand eingetragen.');
        box.querySelectorAll('[data-weg]').forEach(b => b.addEventListener('click', () => { lesen(); liste.splice(Number(b.dataset.weg), 1); zeichnen(); }));
      };
      zeichnen();
      box.querySelector('#kk-neu').addEventListener('click', () => { lesen(); liste.push({ abholberechtigt: true }); zeichnen(); const felder = box.querySelectorAll('.kontakt-zeile [data-f="name"]'); felder[felder.length - 1].focus(); });
      box._lesen = lesen;
    },
    beiOk: async (box) => {
      box._lesen();
      // Leer gelassene Zeilen stillschweigend weglassen — eine halb ausgefüllte ohne Namen dagegen melden
      const gefuellt = liste.filter(k => k.name || k.telefon || k.beziehung);
      if (gefuellt.some(k => !k.name)) { box.fehler('Jeder Kontakt braucht einen Namen.'); return false; }
      const r = await api('PUT', `/api/kinder/${kind.id}/kontakte`, { kontakte: gefuellt });
      toast(r.unchanged ? 'Nichts geändert' : 'Gespeichert', r.unchanged ? 'info' : 'success');
      return r.kind;
    },
  });
}

// Liste: das Team alle Kinder, Eltern ihre — wer genau eines hat, landet gleich im Steckbrief
async function renderKinder() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'kinder');
  bindLayout();
  const d = await seiteLaden(() => api('GET', '/api/kinder'), () => renderKinder());
  if (!d) return;
  const main = document.querySelector('.main');
  if (!main) return;
  S._kinderZahl = d.kinder.length;
  if (istEltern() && d.kinder.length === 1) { main.innerHTML = ''; return kindZeichnen(main, d.kinder[0]); }
  const karte = (k) => `<a class="kind-karte${k.in_betreuung ? '' : ' kind-karte--ruht'}" href="#/kinder/${k.id}" data-suchtext="${esc(k.name + ' ' + (k.familie || ''))}">
      ${kindKreis(k, 48)}
      <span class="kind-karte-text"><strong>${esc(k.name)}</strong>
        <span>${esc(k.alter_text || '')}${istTeam() && k.familie ? (k.alter_text ? ' · ' : '') + esc(k.familie) : ''}</span>
        ${k.allergien ? `<span class="kind-karte-allergie">&#9888;&#65039; ${esc(k.allergien)}</span>` : ''}
        ${k.in_betreuung ? '' : '<span class="marke marke--aus">zurzeit nicht in Betreuung</span>'}</span></a>`;
  main.innerHTML = `<div class="seite">
    ${seitenKopf(`&#128118; ${istEltern() ? 'Meine Kinder' : 'Kinder'}`, darfKinder() ? '<a class="btn btn-outline" href="#/familien">Familien verwalten</a>' : '')}
    <div class="card">
      ${d.kinder.length > 6 ? listenSucheHtml('kinder', 'Kind oder Familie suchen …') : ''}
      <div class="kind-karten">${d.kinder.map(karte).join('') || leerHtml(istEltern() ? 'Deinem Konto ist noch kein Kind zugeordnet. Bitte sprich die Betreuung an.' : 'Noch kein Kind angelegt — das geht unter „Familien".')}</div>
    </div></div>`;
  if (d.kinder.length > 6) bindListenSuche('kinder', '.kind-karten');
}

async function renderKind(id) {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'kinder');
  bindLayout();
  const d = await seiteLaden(() => api('GET', `/api/kinder/${Number(id) || 0}`), () => renderKind(id));
  if (!d) return;
  const main = document.querySelector('.main');
  if (main) kindZeichnen(main, d.kind);
}

function kindZeichnen(main, k) {
  const team = istTeam(), pflegen = darfKinder(), eltern = istEltern();
  const feldZeile = (name, wert, leer) => `<div class="steck-zeile"><span class="steck-name">${name}</span><span class="steck-wert${wert ? '' : ' steck-wert--leer'}">${wert || leer || '–'}</span></div>`;
  const geburt = k.geburtsdatum ? `${k.geburtsdatum.slice(8, 10)}.${k.geburtsdatum.slice(5, 7)}.${k.geburtsdatum.slice(0, 4)}${k.alter_text ? ` (${esc(k.alter_text)})` : ''}` : '';
  const datum = (iso) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '';
  const betreuung = [k.betreuung_von ? 'seit ' + datum(k.betreuung_von) : '', k.betreuung_bis ? 'bis ' + datum(k.betreuung_bis) : ''].filter(Boolean).join(' ');
  const abholer = k.kontakte.filter(x => x.abholberechtigt), notfall = k.kontakte.filter(x => x.notfall), sonst = k.kontakte.filter(x => !x.abholberechtigt && !x.notfall);
  const kontakt = (x) => `<li><strong>${esc(x.name)}</strong>${x.beziehung ? ` (${esc(x.beziehung)})` : ''}${x.telefon ? ` · <a href="tel:${esc(x.telefon.replace(/[^+0-9]/g, ''))}">${esc(x.telefon)}</a>` : ''}</li>`;
  // Eltern mit genau einem Kind haben keine Liste, zu der es zurückginge
  const zurueck = team || (S._kinderZahl || 0) > 1;

  main.innerHTML = `<div class="seite">
    ${zurueck ? `<p class="zurueck"><a href="#/kinder" id="kind-zurueck">&larr; ${eltern ? 'Meine Kinder' : 'Alle Kinder'}</a></p>` : ''}
    <div class="card steck-kopf">
      ${kindKreis(k, 64)}
      <div><h2>${esc(k.name)}</h2>
        <p>${geburt ? '&#127874; ' + geburt : ''}${team && k.familie ? `${geburt ? ' · ' : ''}<a href="#/familien">${esc(k.familie)}</a>` : ''}</p>
        ${k.in_betreuung ? '' : '<span class="marke marke--aus">zurzeit nicht in Betreuung</span>'}</div>
      ${pflegen ? '<button class="btn btn-outline" id="kind-stamm">Stammdaten ändern</button>' : ''}
    </div>
    ${k.allergien ? `<div class="card steck-allergie"><h3>&#9888;&#65039; Allergien und Unverträglichkeiten</h3><p>${textHtml(k.allergien)}</p></div>` : ''}
    <div class="card">
      <div class="karten-kopf"><h3>Betreuung</h3></div>
      ${feldZeile('In Betreuung', betreuung, 'ohne festen Beginn')}
      ${feldZeile('Gebuchte Zeit', esc(zeitenText(k.zeiten)) + (zeitenSumme(k.zeiten) ? ` <span class="marke">${zeitenSumme(k.zeiten)}</span>` : ''))}
      <div class="steck-knoepfe">
        <a class="btn btn-sm btn-outline" href="#/nachweis" id="kind-nachweis">&#9201;&#65039; Stundennachweis</a>
        <a class="btn btn-sm btn-outline" href="#/tagesnotizen">&#128211; Tagesnotizen</a>
        ${team ? `<a class="btn btn-sm btn-outline" href="#/nachrichten/${k.familie_id}">&#128172; Nachricht an die Familie</a>` : ''}
      </div>
    </div>
    <div class="card">
      <div class="karten-kopf"><h3>Gesundheit und Hinweise</h3>${eltern ? '<button class="btn btn-sm btn-outline" id="kind-gesundheit">Ändern</button>' : ''}</div>
      ${k.allergien ? '' : feldZeile('Allergien', '', 'keine angegeben')}
      ${feldZeile('Hinweise', textHtml(k.hinweise), 'keine')}
      ${feldZeile('Kinderarzt', esc(k.arzt), 'nicht angegeben')}
    </div>
    <div class="card">
      <div class="karten-kopf"><h3>Abholen und Notfall</h3>${(pflegen || eltern) ? '<button class="btn btn-sm btn-outline" id="kind-kontakte">Ändern</button>' : ''}</div>
      <div class="steck-zeile"><span class="steck-name">Eltern</span><span class="steck-wert">${k.eltern.map(e => esc(e.name)).join(', ') || '<span class="steck-wert--leer">noch kein Elternkonto</span>'}</span></div>
      <div class="steck-zeile"><span class="steck-name">Dürfen abholen</span><span class="steck-wert">${abholer.length ? `<ul class="steck-liste">${abholer.map(kontakt).join('')}</ul>` : '<span class="steck-wert--leer">außer den Eltern niemand</span>'}</span></div>
      <div class="steck-zeile"><span class="steck-name">Im Notfall anrufen</span><span class="steck-wert">${notfall.length ? `<ul class="steck-liste">${notfall.map(kontakt).join('')}</ul>` : '<span class="steck-wert--leer">niemand eingetragen</span>'}</span></div>
      ${sonst.length ? `<div class="steck-zeile"><span class="steck-name">Weitere Kontakte</span><span class="steck-wert"><ul class="steck-liste">${sonst.map(kontakt).join('')}</ul></span></div>` : ''}
    </div>
    <div class="card">
      <h3>Einwilligungen</h3>
      ${k.einwilligungen.length ? `<ul class="steck-liste steck-liste--haken">${k.einwilligungen.map(e => `<li>&#10003; ${esc(e)}</li>`).join('')}</ul>` : leerHtml('Es ist keine Einwilligung eingetragen.')}
      ${eltern ? '<p class="push-hint">Einwilligungen trägt die Betreuung ein. Soll sich etwas ändern, sprich sie bitte an.</p>' : ''}
    </div>
  </div>`;

  const neu = (kind) => { if (kind) kindZeichnen(main, kind); };
  document.getElementById('kind-stamm')?.addEventListener('click', async () => {
    let familien = [];
    try { familien = ((await api('GET', '/api/familien')) || {}).familien || []; } catch (_) {}
    neu(await kindFormular(k, k.familie_id, familien));
  });
  document.getElementById('kind-gesundheit')?.addEventListener('click', async () => neu(await kindGesundheitFormular(k)));
  document.getElementById('kind-kontakte')?.addEventListener('click', async () => neu(await kindKontakteFormular(k)));
  document.getElementById('kind-nachweis')?.addEventListener('click', () => { S._nachweisKind = k.id; });
  if (zielNehmen('kind')) hervorheben(main.querySelector('.steck-kopf'));
}
