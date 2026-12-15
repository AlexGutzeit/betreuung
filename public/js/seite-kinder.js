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

/**
 * Die Bezugspersonen der Familie — wer abholen darf, wen man im Notfall anruft: die ganze Liste in einem Dialog.
 * Die Eltern führen sie selbst (es ist ihre Auskunft); das Team mit dem Recht „Kinder" ebenso. Zugang zur App und
 * die Rechte einer Bezugsperson vergibt die Leitung auf der Seite „Familien".
 * Liefert das frisch geladene Kind, wenn gespeichert wurde.
 */
async function bezugspersonenFormular(kind) {
  const vorher = (kind.bezugspersonen || []).map(b => ({ ...b }));
  let liste = vorher.map(b => ({ ...b }));
  const zeile = (b, i) => `<div class="kontakt-zeile" data-i="${i}" data-id="${b.id || ''}">
      <input type="text" class="form-control" data-f="name" maxlength="80" placeholder="Name" value="${esc(b.name || '')}" aria-label="Name"${b.konto_id ? ' readonly title="Der Name kommt vom Zugang dieser Person"' : ''}>
      <input type="text" class="form-control" data-f="beziehung" maxlength="60" placeholder="z. B. Oma" value="${esc(b.beziehung || '')}" aria-label="Beziehung zum Kind">
      <input type="tel" class="form-control" data-f="telefon" maxlength="40" placeholder="Telefon" value="${esc(b.telefon || '')}" aria-label="Telefon">
      <label class="wahl"><input type="checkbox" data-f="abholen"${b.abholen ? ' checked' : ''}> darf abholen</label>
      <label class="wahl"><input type="checkbox" data-f="notfall"${b.notfall ? ' checked' : ''}> im Notfall anrufen</label>
      ${b.konto_id ? '<span class="marke marke--info" title="Diese Person hat einen Zugang zur App">mit Zugang</span>' : ''}
      <button type="button" class="btn btn-sm btn-outline" data-weg="${i}" aria-label="Bezugsperson entfernen">&#128465;</button>
    </div>`;
  return await formDialog({
    titel: `${kind.familie || 'Familie'} — Bezugspersonen`,
    breite: 660,
    inhalt: `<p class="push-hint">Großeltern, Onkel und Tanten, Nachbarn, Freunde der Familie: wer ${esc(kind.vorname)} abholen darf und wen die Betreuung im Notfall anruft.
        Die Eltern selbst müssen hier nicht stehen. Die Liste gilt für alle Kinder der Familie.
        ${darfKinder() ? 'Einen <strong>Zugang zur App</strong> und was die Person darin sieht, vergibst du unter „Familien".' : 'Soll jemand einen <strong>eigenen Zugang zur App</strong> bekommen (und selbst sehen, wann er abholen soll), sprich bitte die Betreuung an. Ob jemand mit Zugang auch Allergien und Hinweise sieht, legt ihr im Steckbrief unter „Gesundheit und Hinweise" fest.'}</p>
      <div id="kk-liste"></div>
      <button type="button" class="btn btn-sm btn-outline" id="kk-neu">+ Person hinzufügen</button>`,
    nachAufbau: (box) => {
      const lesen = () => { liste = [...box.querySelectorAll('.kontakt-zeile')].map((z, i) => ({ ...(liste[i] || {}),
        ...Object.fromEntries([...z.querySelectorAll('[data-f]')].map(f => [f.dataset.f, f.type === 'checkbox' ? f.checked : f.value.trim()])) })); };
      const zeichnen = () => {
        box.querySelector('#kk-liste').innerHTML = liste.map(zeile).join('') || leerHtml('Noch niemand eingetragen.');
        box.querySelectorAll('[data-weg]').forEach(b => b.addEventListener('click', async () => {
          lesen();
          const wer = liste[Number(b.dataset.weg)];
          // Mit dem Eintrag geht auch die Verbindung ihres Zugangs zu dieser Familie — das soll niemand versehentlich tun
          if (wer && wer.konto_id && !(await confirmModal(`${wer.name} hat einen eigenen Zugang zur App.\n\nNimmst du sie oder ihn hier heraus, sieht diese Person eure Kinder nicht mehr und bekommt keine Abhol-Meldungen. (Wirksam wird es mit „Speichern".)`, { okLabel: 'Herausnehmen' }))) return;
          liste.splice(Number(b.dataset.weg), 1); zeichnen();
        }));
      };
      zeichnen();
      box.querySelector('#kk-neu').addEventListener('click', () => { lesen(); liste.push({ abholen: true }); zeichnen(); const felder = box.querySelectorAll('.kontakt-zeile [data-f="name"]'); felder[felder.length - 1].focus(); });
      box._lesen = lesen;
    },
    beiOk: async (box) => {
      box._lesen();
      // Leer gelassene Zeilen stillschweigend weglassen — eine halb ausgefüllte ohne Namen dagegen melden
      const gefuellt = liste.filter(b => b.id || b.name || b.telefon || b.beziehung);
      if (gefuellt.some(b => !b.name)) { box.fehler('Jede Person braucht einen Namen.'); return false; }
      const felder = (b) => ({ name: b.name, beziehung: b.beziehung || '', telefon: b.telefon || '', abholen: !!b.abholen, notfall: !!b.notfall });
      const gleich = (a, b) => JSON.stringify(felder(a)) === JSON.stringify(felder(b));
      let geaendert = 0;
      // Entfernt, geändert, neu — einzeln, damit Zugang und Rechte der übrigen unberührt bleiben
      for (const alt of vorher) if (!gefuellt.some(b => b.id === alt.id)) { await api('DELETE', `/api/familien/bezugspersonen/${alt.id}`); geaendert++; }
      for (const b of gefuellt) {
        const alt = b.id ? vorher.find(v => v.id === b.id) : null;
        if (alt && !gleich(alt, b)) { await api('PUT', `/api/familien/bezugspersonen/${b.id}`, felder(b)); geaendert++; }
        else if (!alt) { await api('POST', `/api/familien/${kind.familie_id}/bezugspersonen`, felder(b)); geaendert++; }
      }
      toast(geaendert ? 'Gespeichert' : 'Nichts geändert', geaendert ? 'success' : 'info');
      const d = await api('GET', `/api/kinder/${kind.id}`);
      return d.kind;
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
    ${seitenKopf(`&#128118; ${istElternteil() ? 'Meine Kinder' : 'Kinder'}`, darfKinder() ? '<a class="btn btn-outline" href="#/familien">Familien verwalten</a>' : '')}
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

// Der Steckbrief. Wer ihn ansieht, bestimmt, was dasteht (k.art, k.rechte — vom Server):
//   Team und Eltern der Familie   alles
//   Bezugsperson                  wann das Kind gebucht ist und wer abholen darf; Allergien, Hinweise und Kinderarzt
//                                 nur, wenn die ELTERN es für sie freigegeben haben (Haken in der Karte „Gesundheit")
function kindZeichnen(main, k) {
  const team = istTeam(), pflegen = darfKinder(), eltern = k.art === 'eltern', bezug = k.art === 'bezug';
  const r = k.rechte || {};
  const feldZeile = (name, wert, leer) => `<div class="steck-zeile"><span class="steck-name">${name}</span><span class="steck-wert${wert ? '' : ' steck-wert--leer'}">${wert || leer || '–'}</span></div>`;
  const geburt = k.geburtsdatum ? `${k.geburtsdatum.slice(8, 10)}.${k.geburtsdatum.slice(5, 7)}.${k.geburtsdatum.slice(0, 4)}${k.alter_text ? ` (${esc(k.alter_text)})` : ''}` : '';
  const datum = (iso) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '';
  const betreuung = [k.betreuung_von ? 'seit ' + datum(k.betreuung_von) : '', k.betreuung_bis ? 'bis ' + datum(k.betreuung_bis) : ''].filter(Boolean).join(' ');
  const personen = k.bezugspersonen || [];
  const abholer = personen.filter(x => x.abholen), notfall = personen.filter(x => x.notfall), sonst = personen.filter(x => !x.abholen && !x.notfall);
  // Allergien, Hinweise, Kinderarzt: Welche Bezugsperson mit Zugang sie sieht, geben die Eltern frei — je Person, Vorgabe nein
  const mitZugang = personen.filter(x => x.konto_id);
  const wer = (x) => `${esc(x.name)}${x.beziehung ? ` (${esc(x.beziehung)})` : ''}`;
  const sehenAuch = mitZugang.filter(x => x.gesundheit).map(wer).join(', ');
  // Die Nummer, die die Person selbst in ihr Profil geschrieben hat, geht vor — sie ist die aktuellere
  const nummer = (x) => x.telefon_profil || x.telefon || '';
  const person = (x) => `<li><strong>${esc(x.name)}</strong>${x.beziehung ? ` (${esc(x.beziehung)})` : ''}${nummer(x) ? ` · <a href="tel:${esc(nummer(x).replace(/[^+0-9]/g, ''))}">${esc(nummer(x))}</a>` : ''}${x.konto_id && !bezug ? ' <span class="marke marke--info" title="Hat einen eigenen Zugang zur App">mit Zugang</span>' : ''}</li>`;
  // Wer genau ein Kind hat, hat keine Liste, zu der es zurückginge
  const zurueck = team || (S._kinderZahl || 0) > 1;
  const zeigtTag = team || eltern || r.tagesnotiz;

  main.innerHTML = `<div class="seite">
    ${zurueck ? `<p class="zurueck"><a href="#/kinder" id="kind-zurueck">&larr; ${istElternteil() ? 'Meine Kinder' : 'Alle Kinder'}</a></p>` : ''}
    <div class="card steck-kopf">
      ${kindKreis(k, 64)}
      <div><h2>${esc(k.name)}</h2>
        <p>${geburt ? '&#127874; ' + geburt : ''}${team && k.familie ? `${geburt ? ' · ' : ''}<a href="#/familien">${esc(k.familie)}</a>` : ''}${bezug ? `${geburt ? ' · ' : ''}${esc(k.familie)} — du bist Bezugsperson` : ''}</p>
        ${k.in_betreuung ? '' : '<span class="marke marke--aus">zurzeit nicht in Betreuung</span>'}</div>
      ${pflegen ? '<button class="btn btn-outline" id="kind-stamm">Stammdaten ändern</button>' : ''}
    </div>
    ${eltern && k.geburtsdatum ? `<div class="card steck-geburtstag">
      <label class="wahl wahl--zeile"><input type="checkbox" id="kind-geburtstag-zeigen"${k.geburtstag_zeigen ? ' checked' : ''}>
        <span><strong>${esc(k.vorname)}s Geburtstag im Kalender für alle zeigen</strong>
        <span class="push-hint steck-geburtstag-hinweis">Ohne Haken sehen ihn nur ihr und die Betreuung. Mit Haken steht „${esc(k.vorname)} wird …" im Kalender und auf der Startseite der anderen Familien und eurer Bezugspersonen. Das entscheidet ihr — jederzeit änderbar.</span></span></label>
    </div>` : ''}
    ${k.allergien ? `<div class="card steck-allergie"><h3>&#9888;&#65039; Allergien und Unverträglichkeiten</h3><p>${textHtml(k.allergien)}</p></div>` : ''}
    <div class="card">
      <div class="karten-kopf"><h3>Betreuung</h3></div>
      ${team && k.geburtsdatum ? feldZeile('Geburtstag im Kalender', k.geburtstag_zeigen ? 'für alle sichtbar — von den Eltern freigegeben' : 'nur für die Eltern und das Team <span class="push-hint">(freigeben können ihn nur die Eltern, in ihrem Steckbrief)</span>') : ''}
      ${feldZeile('In Betreuung', betreuung, 'ohne festen Beginn')}
      ${feldZeile('Gebuchte Zeit', esc(zeitenText(k.zeiten)) + (zeitenSumme(k.zeiten) ? ` <span class="marke">${zeitenSumme(k.zeiten)}</span>` : ''))}
      ${(zeigtTag || team) ? `<div class="steck-knoepfe">
        ${zeigtTag ? `<a class="btn btn-sm btn-outline" href="#/nachweis" id="kind-nachweis">&#9201;&#65039; Stundennachweis</a>
        <a class="btn btn-sm btn-outline" href="#/tagesnotizen">&#128211; Tagesnotizen</a>` : ''}
        ${team ? `<a class="btn btn-sm btn-outline" href="#/nachrichten/${k.familie_id}">&#128172; Nachricht an die Familie</a>` : ''}
      </div>` : ''}
    </div>
    ${(!bezug || r.gesundheit) ? `<div class="card">
      <div class="karten-kopf"><h3>Gesundheit und Hinweise</h3>${eltern ? '<button class="btn btn-sm btn-outline" id="kind-gesundheit">Ändern</button>' : ''}</div>
      ${k.allergien ? '' : feldZeile('Allergien', '', 'keine angegeben')}
      ${feldZeile('Hinweise', textHtml(k.hinweise), 'keine')}
      ${feldZeile('Kinderarzt', esc(k.arzt), 'nicht angegeben')}
      ${team && mitZugang.length ? feldZeile('Sehen außerdem', sehenAuch ? `${sehenAuch} <span class="push-hint">(von den Eltern freigegeben)</span>` : '', 'von den Bezugspersonen niemand — freigeben können das nur die Eltern') : ''}
      ${eltern ? `<div class="steck-freigabe" id="kind-gesundheit-freigabe">
        <span class="form-label">Wer das außer euch und der Betreuung sieht</span>
        ${mitZugang.length ? `${mitZugang.map(x => `<label class="wahl wahl--zeile"><input type="checkbox" class="gesundheit-frei" data-bezug="${x.id}"${x.gesundheit ? ' checked' : ''}> ${wer(x)}</label>`).join('')}
        <span class="push-hint">Das entscheidet ihr — für jede eurer Bezugspersonen mit Zugang zur App einzeln, jederzeit änderbar. Ohne Haken sieht die Person weder Allergien noch Hinweise noch den Kinderarzt. Der Haken gilt für alle Kinder eurer Familie.</span>`
          : '<span class="push-hint">Niemand sonst. Bekommt eine eurer Bezugspersonen einen Zugang zur App, entscheidet ihr hier, ob sie Allergien und Hinweise sieht.</span>'}
      </div>` : ''}
    </div>` : `<div class="card" id="kind-gesundheit-gesperrt">
      <div class="karten-kopf"><h3>Gesundheit und Hinweise</h3></div>
      <p class="push-hint">Allergien und Hinweise sehen die Eltern und die Betreuung. Die Eltern können sie für dich freigeben — sprich sie an, wenn du sie brauchst.</p>
    </div>`}
    <div class="card">
      <div class="karten-kopf"><h3>Abholen und Notfall</h3>${(pflegen || eltern) ? '<button class="btn btn-sm btn-outline" id="kind-kontakte">Ändern</button>' : ''}</div>
      <div class="steck-zeile"><span class="steck-name">Eltern</span><span class="steck-wert">${k.eltern.map(e => esc(e.name)).join(', ') || '<span class="steck-wert--leer">noch kein Elternkonto</span>'}</span></div>
      <div class="steck-zeile"><span class="steck-name">Dürfen abholen</span><span class="steck-wert">${abholer.length ? `<ul class="steck-liste">${abholer.map(person).join('')}</ul>` : '<span class="steck-wert--leer">außer den Eltern niemand</span>'}</span></div>
      ${bezug ? '' : `<div class="steck-zeile"><span class="steck-name">Im Notfall anrufen</span><span class="steck-wert">${notfall.length ? `<ul class="steck-liste">${notfall.map(person).join('')}</ul>` : '<span class="steck-wert--leer">niemand eingetragen</span>'}</span></div>
      ${sonst.length ? `<div class="steck-zeile"><span class="steck-name">Weitere Bezugspersonen</span><span class="steck-wert"><ul class="steck-liste">${sonst.map(person).join('')}</ul></span></div>` : ''}`}
    </div>
    ${bezug ? '' : `<div class="card">
      <h3>Einwilligungen</h3>
      ${k.einwilligungen.length ? `<ul class="steck-liste steck-liste--haken">${k.einwilligungen.map(e => `<li>&#10003; ${esc(e)}</li>`).join('')}</ul>` : leerHtml('Es ist keine Einwilligung eingetragen.')}
      ${eltern ? '<p class="push-hint">Einwilligungen trägt die Betreuung ein. Soll sich etwas ändern, sprich sie bitte an.</p>' : ''}
    </div>`}
  </div>`;

  const neu = (kind) => { if (kind) kindZeichnen(main, kind); };
  document.getElementById('kind-stamm')?.addEventListener('click', async () => {
    let familien = [];
    try { familien = ((await api('GET', '/api/familien')) || {}).familien || []; } catch (_) {}
    neu(await kindFormular(k, k.familie_id, familien));
  });
  document.getElementById('kind-gesundheit')?.addEventListener('click', async () => neu(await kindGesundheitFormular(k)));
  document.getElementById('kind-geburtstag-zeigen')?.addEventListener('change', async (e) => {
    const an = e.target.checked;
    e.target.disabled = true;
    try {
      const r = await api('PUT', `/api/kinder/${k.id}`, { geburtstag_zeigen: an });
      toast(an ? `Freigegeben — ${k.vorname}s Geburtstag steht jetzt für alle im Kalender.` : 'Zurückgenommen — den Geburtstag sehen nur noch ihr und die Betreuung.', 'success', 5000);
      neu(r.kind);
    } catch (err) { e.target.checked = !an; e.target.disabled = false; toast(err.message, 'error'); }
  });
  // Freigabe der Eltern: Diese Bezugsperson sieht Allergien, Hinweise und Kinderarzt — wirkt sofort, wie der Geburtstags-Haken
  main.querySelectorAll('.gesundheit-frei').forEach(h => h.addEventListener('change', async () => {
    const an = h.checked, x = personen.find(y => y.id === Number(h.dataset.bezug)) || { name: 'Die Person' };
    h.disabled = true;
    try {
      await api('PUT', `/api/familien/bezugspersonen/${h.dataset.bezug}`, { gesundheit: an });
      toast(an ? `Freigegeben — ${x.name} sieht jetzt Allergien und Hinweise.` : `Zurückgenommen — ${x.name} sieht Allergien und Hinweise nicht mehr.`, 'success', 5000);
      neu((await api('GET', `/api/kinder/${k.id}`)).kind);
    } catch (err) { h.checked = !an; h.disabled = false; toast(err.message, 'error'); }
  }));
  document.getElementById('kind-kontakte')?.addEventListener('click', async () => neu(await bezugspersonenFormular(k)));
  document.getElementById('kind-nachweis')?.addEventListener('click', () => { S._nachweisKind = k.id; });
  if (zielNehmen('kind')) hervorheben(main.querySelector('.steck-kopf'));
}
