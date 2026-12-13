// --- Startseite ---
// Was man beim Öffnen wissen will, auf einen Blick. Eltern: Was ist heute und morgen mit meinem Kind, was
// will die Betreuung von mir? Team: Wer kommt, wer fehlt, was liegt an? Die Daten kommen in EINER Antwort
// (routes/start.js); jede Karte führt auf die Seite, auf der man handeln kann.

const ESSEN_TEXT = { gut: 'gut gegessen', mittel: 'mittel gegessen', wenig: 'wenig gegessen', nichts: 'nichts gegessen' };
const STIMMUNG_TEXT = { froehlich: '😊 fröhlich', ausgeglichen: '🙂 ausgeglichen', muede: '😴 müde', weinerlich: '😢 weinerlich', kraenklich: '🤒 kränklich' };
const TERMIN_SYMBOL = { termin: '&#128197;', ausflug: '&#127794;', fest: '&#127881;', elternabend: '&#128101;', geschlossen: '&#128683;' };

/** Tagesnotiz in einem Satz: „gut gegessen · geschlafen 12:15–13:40 · 😊 fröhlich" */
function tagesnotizKurz(n) {
  const teile = [];
  if (n.essen) teile.push(ESSEN_TEXT[n.essen]);
  if (n.schlaf_von) teile.push(`geschlafen ${n.schlaf_von}${n.schlaf_bis ? '–' + n.schlaf_bis : ''}`);
  if (n.stimmung) teile.push(STIMMUNG_TEXT[n.stimmung]);
  return teile.join(' · ');
}

/** Ein Termin als Zeile der Startseite (mit Mitbringen und Zusage-Stand). */
function startTerminHtml(t) {
  const wann = t.von_zeit ? ` · ${t.von_zeit}${t.bis_zeit ? '–' + t.bis_zeit : ''}` : '';
  const tage = t.bis_datum ? `${tagKurz(t.datum)} – ${tagKurz(t.bis_datum)}` : tagNah(t.datum) === tagKurz(t.datum) ? tagKurz(t.datum) : `${tagNah(t.datum)}, ${tagKurz(t.datum)}`;
  let zusage = '';
  if (t.zusage && t.zusagen) {
    if (istEltern()) zusage = t.zusagen.meine ? `<span class="marke marke--${t.zusagen.meine.antwort === 'ja' ? 'gut' : 'aus'}">${t.zusagen.meine.antwort === 'ja' ? 'zugesagt' : 'abgesagt'}</span>` : '<span class="marke marke--offen">bitte zu- oder absagen</span>';
    else zusage = `<span class="marke">${t.zusagen.ja} ${t.zusagen.ja === 1 ? 'Zusage' : 'Zusagen'} · ${t.zusagen.offen ? t.zusagen.offen.length : 0} offen</span>`;
  }
  return `<a class="start-termin start-termin--${esc(t.art)}" href="#/kalender" data-termin="${t.id}" data-datum="${t.datum}">
    <span class="start-termin-symbol">${TERMIN_SYMBOL[t.art] || TERMIN_SYMBOL.termin}</span>
    <span class="start-termin-text">
      <span><strong>${esc(t.titel)}</strong>${t.nur_team ? ' <span class="marke">nur Team</span>' : ''} ${zusage}</span>
      <span class="start-termin-wann">${tage}${wann}${t.ort ? ' · ' + esc(t.ort) : ''}</span>
      ${t.mitbringen.length ? `<span class="start-termin-mit">&#127890; Mitbringen: ${t.mitbringen.map(esc).join(', ')}</span>` : ''}
    </span></a>`;
}

async function renderStart() {
  $app().innerHTML = layout('<div class="loading"><div class="spinner"></div></div>', 'start');
  bindLayout();
  const s = await seiteLaden(() => api('GET', '/api/start'), () => renderStart());
  if (!s) return;
  const main = document.querySelector('.main');
  if (!main) return;
  const vorname = String(S.user.name || '').trim().split(/\s+/)[0];
  const stunde = Number(jetztUhr().slice(0, 2));
  const gruss = stunde < 11 ? 'Guten Morgen' : stunde < 17 ? 'Hallo' : 'Guten Abend';
  const morgenWort = s.morgen_ist_naechster_tag ? 'Morgen' : `Am ${WT_LANG[wochentagVon(s.morgen) - 1]}`;

  const frei = s.frei_heute ? `<div class="start-banner start-banner--${s.frei_heute.art}">
      ${s.frei_heute.art === 'geschlossen' ? '&#128683; <strong>Heute geschlossen</strong> — ' + esc(s.frei_heute.name)
        : s.frei_heute.art === 'feiertag' ? '&#127881; <strong>Heute ist Feiertag</strong> — ' + esc(s.frei_heute.name)
        : '&#127774; <strong>Wochenende</strong> — heute ist keine Betreuung.'}</div>` : '';
  const passwort = s.passwort_aendern ? `<div class="start-banner start-banner--hinweis">&#128273; Dein Passwort hat jemand für dich vergeben.
      <a href="#/konto" id="start-passwort">Bitte ändere es jetzt</a> — danach kennt es nur noch du.</div>` : '';
  const termineHtml = s.termine.length ? s.termine.map(startTerminHtml).join('') : leerHtml('In den nächsten drei Wochen steht nichts im Kalender.');
  const schliessHtml = s.schliesstage.length ? `<div class="welcome-section">
      <h3>&#128683; Schließtage</h3>
      <ul class="start-liste">${s.schliesstage.map(t => `<li><strong>${t.bis_datum ? tagKurz(t.datum) + ' – ' + tagKurz(t.bis_datum) : tagKurz(t.datum)}</strong> ${esc(t.titel)}</li>`).join('')}</ul>
    </div>` : '';
  const geburtstage = s.geburtstage.length ? `<div class="welcome-section">
      <h3>&#127874; Geburtstage</h3>
      <ul class="start-liste">${s.geburtstage.map(g => `<li><strong>${tagNah(g.datum) === tagKurz(g.datum) ? tagKurz(g.datum) : tagNah(g.datum)}</strong> ${esc(g.name)} wird ${g.alter}</li>`).join('')}</ul>
    </div>` : '';
  const termineMorgen = s.termine.filter(t => t.datum <= s.morgen && (t.bis_datum || t.datum) >= s.morgen && t.art !== 'geschlossen');
  const mitbringenMorgen = [...new Set(termineMorgen.flatMap(t => t.mitbringen))];

  main.innerHTML = `<div class="welcome-page">
    <div class="welcome-header"><h2>${gruss}, ${esc(vorname)}!</h2><p class="start-datum">${tagLang(s.heute)}${s.einrichtung ? ' · ' + esc(s.einrichtung) : ''}</p></div>
    ${frei}${passwort}
    ${s.rolle === 'eltern' ? startEltern(s, morgenWort, termineMorgen, mitbringenMorgen) : startTeam(s, morgenWort, termineMorgen)}
    <div class="welcome-section" id="start-hinweis" style="display:none"></div>
    <div class="welcome-section">
      <h3>&#128197; Die nächsten Termine <a class="start-mehr" href="#/kalender">Kalender &rarr;</a></h3>
      <div class="start-termine">${termineHtml}</div>
    </div>
    ${schliessHtml}${geburtstage}
    <div class="welcome-section" id="start-wetter"><div class="loading"><div class="spinner"></div></div></div>
  </div>`;

  // Ein Termin angetippt: im Kalender genau dorthin
  main.querySelectorAll('[data-termin]').forEach(a => a.addEventListener('click', () => zielVormerken({ art: 'termin', id: a.dataset.termin, datum: a.dataset.datum })));
  const pw = document.getElementById('start-passwort');
  if (pw) pw.addEventListener('click', () => { S._kontoZiel = 'konto-passwort'; });
  if (s.rolle === 'eltern') startElternBinden(main, s); else startTeamBinden(main, s);

  // Wetter zuletzt — und daraus der Hinweis für den nächsten Betreuungstag
  const w = await wetterKarteLaden('start-wetter');
  const hinweis = document.getElementById('start-hinweis');
  const tipps = wetterHinweise(w, s.morgen);
  if (hinweis && tipps.length) {
    hinweis.style.display = '';
    hinweis.innerHTML = `<h3>&#127890; ${morgenWort} draußen</h3><ul class="start-liste start-liste--wetter">${tipps.map(t => `<li>${t}</li>`).join('')}</ul>`;
  }
}

// ── Eltern ────────────────────────────────────────────────────────────────────────────────────
function startKindTagHtml(k, tag, wort) {
  if (!tag.in_betreuung) return '';
  if (tag.abwesend) return `<span class="marke marke--${tag.abwesend.art}">${wort} ${ABW_TEXT[tag.abwesend.art]}${tag.abwesend.bis > tag.abwesend.von ? ' (bis ' + tagKurz(tag.abwesend.bis) + ')' : ''}</span>`;
  const teile = [];
  if (tag.gebracht) teile.push(`<span class="marke marke--gut">gebracht ${tag.gebracht}</span>`);
  if (tag.abgeholt) teile.push(`<span class="marke marke--gut">abgeholt ${tag.abgeholt}</span>`);
  if (!tag.gebracht && Array.isArray(tag.gebucht)) teile.push(`<span class="marke">${wort} ${tag.gebucht[0]}–${tag.gebucht[1]}</span>`);
  if (tag.abholung) teile.push(`<span class="marke marke--info">${wort} holt ${esc(tag.abholung.wer)} ab${tag.abholung.uhrzeit ? ' (' + tag.abholung.uhrzeit + ')' : ''}</span>`);
  return teile.join(' ');
}

function startEltern(s, morgenWort, termineMorgen, mitbringenMorgen) {
  if (!s.kinder.length) return `<div class="welcome-section">${leerHtml('Deinem Konto ist noch kein Kind zugeordnet. Bitte sprich die Betreuung an.')}</div>`;
  const kinder = s.kinder.map(k => {
    const heute = startKindTagHtml(k, k.heute, 'heute'), morgen = startKindTagHtml(k, k.morgen, morgenWort.toLowerCase());
    return `<div class="start-kind" data-kind="${k.id}">
      <div class="start-kind-kopf">${kindKreis(k, 44)}<div><strong class="start-kind-name">${esc(k.vorname)}</strong>
        <div class="start-kind-stand">${heute}${heute && morgen ? ' ' : ''}${morgen}</div></div></div>
      ${k.tagesnotiz ? `<a class="start-notiz" href="#/tagesnotizen">&#128211; <strong>Heute:</strong> ${esc(tagesnotizKurz(k.tagesnotiz))}${k.tagesnotiz.text ? (tagesnotizKurz(k.tagesnotiz) ? ' — ' : '') + esc(k.tagesnotiz.text) : ''}</a>` : ''}
      ${k.vorrat.length ? `<div class="start-vorrat">&#129530; <strong>Bitte mitbringen:</strong>
        ${k.vorrat.map(v => `<span class="start-vorrat-posten">${esc(v.text)} <button class="btn btn-xs btn-primary" data-gebracht="${v.id}">gebracht &#10003;</button></span>`).join('')}</div>` : ''}
      <div class="start-kind-knoepfe">
        <button class="btn btn-sm btn-outline" data-krank="${k.id}">${ABW_SYMBOL.krank} Krank melden</button>
        <button class="btn btn-sm btn-outline" data-urlaub="${k.id}">${ABW_SYMBOL.urlaub} Urlaub melden</button>
        <button class="btn btn-sm btn-outline" data-abholung="${k.id}">&#128663; Wer holt ab?</button>
      </div>
    </div>`;
  }).join('');
  const morgen = (termineMorgen.length || mitbringenMorgen.length) ? `<div class="welcome-section start-morgen">
      <h3>&#128276; ${morgenWort}, ${tagKurz(s.morgen)}</h3>
      ${termineMorgen.map(t => `<p><strong>${esc(t.titel)}</strong>${t.von_zeit ? ' um ' + t.von_zeit : ''}${t.ort ? ' · ' + esc(t.ort) : ''}</p>`).join('')}
      ${mitbringenMorgen.length ? `<p class="start-mitbringen">&#127890; <strong>Bitte mitbringen:</strong> ${mitbringenMorgen.map(esc).join(', ')}</p>` : ''}
    </div>` : '';
  const bestaetigen = s.bestaetigen.length ? `<div class="welcome-section start-aufgabe">
      <h3>&#128204; Bitte lesen und bestätigen</h3>
      ${s.bestaetigen.map(b => `<a class="start-zeile" href="#/bulletin" data-aushang="${b.id}">${esc(b.title)} &rarr;</a>`).join('')}
    </div>` : '';
  return `<div class="welcome-section start-kinder">${kinder}
      <div class="start-kind-knoepfe start-kind-knoepfe--unten"><a class="btn btn-sm btn-primary" href="#/nachrichten">&#128172; Nachricht an die Betreuung</a></div>
    </div>${morgen}${bestaetigen}`;
}

function startElternBinden(main, s) {
  main.querySelectorAll('[data-krank]').forEach(b => b.addEventListener('click', async () => { if (await abwesenheitFormular(null, { kind_id: Number(b.dataset.krank), art: 'krank' })) renderStart(); }));
  main.querySelectorAll('[data-urlaub]').forEach(b => b.addEventListener('click', async () => { if (await abwesenheitFormular(null, { kind_id: Number(b.dataset.urlaub), art: 'urlaub' })) renderStart(); }));
  main.querySelectorAll('[data-abholung]').forEach(b => b.addEventListener('click', async () => { if (await abholungFormular(Number(b.dataset.abholung), s.kinder)) renderStart(); }));
  main.querySelectorAll('[data-gebracht]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api('POST', `/api/vorrat/${b.dataset.gebracht}/gebracht`); toast('Danke — die Betreuung weiß Bescheid.', 'success'); renderStart(); }
    catch (e) { toast(e.message, 'error'); b.disabled = false; }
  }));
  main.querySelectorAll('[data-aushang]').forEach(a => a.addEventListener('click', () => zielVormerken({ art: 'aushang', id: a.dataset.aushang })));
}

/** „Heute holt Oma ab" — Meldung der Eltern für einen Tag. Liefert true, wenn gemeldet wurde. */
async function abholungFormular(kindId, kinder) {
  const kind = (kinder || []).find(k => k.id === kindId) || { id: kindId, vorname: '' };
  // Die Abholberechtigten des Kindes als Vorschläge — antippen statt tippen
  let vorschlaege = [];
  try { const d = await api('GET', `/api/kinder/${kindId}`); vorschlaege = ((d && d.kind && d.kind.kontakte) || []).filter(k => k.abholberechtigt).map(k => k.name); } catch (_) {}
  const heute = heuteIso();
  return !!(await formDialog({
    titel: `Wer holt ${kind.vorname || 'das Kind'} ab?`,
    okLabel: 'Melden',
    inhalt: `
      <div class="form-group"><label for="ab-datum">Am</label>
        <input type="date" class="form-control" id="ab-datum" min="${heute}" value="${heute}"></div>
      <div class="form-group"><label for="ab-wer">Wer holt ab?</label>
        <input type="text" class="form-control" id="ab-wer" maxlength="80" placeholder="z. B. Oma Helga" autocomplete="off">
        ${vorschlaege.length ? `<div class="chips">${vorschlaege.map(v => `<button type="button" class="chip" data-wer="${esc(v)}">${esc(v)}</button>`).join('')}</div>` : ''}</div>
      <div class="form-group"><label for="ab-uhr">Um (freiwillig)</label>
        <input type="time" class="form-control" id="ab-uhr"></div>
      <div class="form-group"><label for="ab-hinweis">Hinweis (freiwillig)</label>
        <input type="text" class="form-control" id="ab-hinweis" maxlength="300" placeholder="z. B. hat den Kindersitz dabei"></div>
      <p class="push-hint">Die Betreuung bekommt sofort eine Meldung. Eine zweite Meldung für denselben Tag ersetzt die erste.</p>`,
    nachAufbau: (box) => box.querySelectorAll('[data-wer]').forEach(c => c.addEventListener('click', () => { box.querySelector('#ab-wer').value = c.dataset.wer; })),
    beiOk: async (box) => {
      if (!feld(box, 'ab-wer')) { box.fehler('Bitte gib an, wer abholt.'); return false; }
      await api('POST', '/api/abholungen', { kind_id: kindId, datum: feld(box, 'ab-datum'), wer: feld(box, 'ab-wer'), uhrzeit: feld(box, 'ab-uhr') || null, kommentar: feld(box, 'ab-hinweis') });
      toast('Gemeldet — die Betreuung weiß Bescheid.', 'success');
      return true;
    },
  }));
}

// ── Team ──────────────────────────────────────────────────────────────────────────────────────
function startTeam(s, morgenWort, termineMorgen) {
  const z = s.tag.zahlen;
  const kachel = (zahl, text, klasse) => `<a class="start-kachel ${klasse || ''}" href="#/heute"><span class="start-kachel-zahl">${zahl}</span><span class="start-kachel-text">${text}</span></a>`;
  const aufgaben = [];
  if (s.ungesehen.length) aufgaben.push(`<a class="start-zeile" href="#/abwesenheit">${ABW_SYMBOL.krank} <strong>${s.ungesehen.length} neue ${s.ungesehen.length === 1 ? 'Meldung' : 'Meldungen'}:</strong>
      ${s.ungesehen.map(a => `${esc(a.vorname)} ${ABW_TEXT[a.art]} (${zeitraumKurz(a.von, a.bis)})`).join(', ')} &rarr;</a>`);
  const neueAbholungen = s.tag.abholungen.filter(a => !a.gesehen);
  if (s.tag.abholungen.length) aufgaben.push(`<a class="start-zeile" href="#/heute">&#128663; <strong>Abholung heute:</strong>
      ${s.tag.abholungen.map(a => `${esc(a.vorname)} — ${esc(a.wer)}${a.uhrzeit ? ' (' + a.uhrzeit + ')' : ''}`).join(', ')}${neueAbholungen.length ? ' <span class="marke marke--offen">neu</span>' : ''} &rarr;</a>`);
  if (s.vorrat_gebracht.length) aufgaben.push(`<a class="start-zeile" href="#/vorrat">&#129530; <strong>Mitgebracht:</strong>
      ${s.vorrat_gebracht.map(v => `${esc(v.text)} (${esc(v.vorname)})`).join(', ')} &rarr;</a>`);
  if (S.badges.nachrichten) aufgaben.push(`<a class="start-zeile" href="#/nachrichten">&#128172; <strong>${S.badges.nachrichten} ungelesene ${S.badges.nachrichten === 1 ? 'Nachricht' : 'Nachrichten'}</strong> &rarr;</a>`);
  const heuteZeile = [];
  if (s.tag.abwesend.length) heuteZeile.push(`<p>Es ${s.tag.abwesend.length === 1 ? 'fehlt' : 'fehlen'}: ${s.tag.abwesend.map(a => `${esc(a.vorname)} (${ABW_TEXT[a.art]}${a.bis > s.heute ? ' bis ' + tagKurz(a.bis) : ''})`).join(', ')}</p>`);
  if (s.tag.geburtstage.length) heuteZeile.push(`<p>&#127874; ${s.tag.geburtstage.map(g => `${esc(g.vorname)} wird heute ${g.alter}`).join(', ')}!</p>`);
  const morgenText = s.morgen.frei ? `Geschlossen — ${esc(s.morgen.frei.name)}`
    : `${s.morgen.erwartet} ${s.morgen.erwartet === 1 ? 'Kind wird' : 'Kinder werden'} erwartet${s.morgen.abwesend.length ? ` · es ${s.morgen.abwesend.length === 1 ? 'fehlt' : 'fehlen'}: ${s.morgen.abwesend.map(a => `${esc(a.vorname)} (${ABW_TEXT[a.art]})`).join(', ')}` : ''}`;
  // Der allererste Blick in die App: sagen, womit man anfängt. Verschwindet mit der ersten Familie.
  const ersteSchritte = (s.familien_gesamt === 0 && darfKinder()) ? `
    <div class="welcome-section start-erste-schritte">
      <h3>&#128075; Erste Schritte</h3>
      <ol>
        ${canSeeSettings() ? '<li><a href="#/settings"><strong>Einstellungen</strong></a> — Name der Einrichtung, übliche Betreuungszeit, Bundesland für die Feiertage</li>' : ''}
        <li><a href="#/familien"><strong>Familien</strong></a> — die erste Familie anlegen, dann ihre Kinder und die Zugänge der Eltern</li>
        <li><a href="#/kalender"><strong>Kalender</strong></a> — Schließtage und Termine eintragen</li>
      </ol>
      <p class="push-hint">Diese Karte verschwindet, sobald die erste Familie angelegt ist.</p>
    </div>` : '';
  return `${ersteSchritte}
    <div class="welcome-section">
      <h3>&#9728;&#65039; Heute <a class="start-mehr" href="#/heute">Tagesübersicht &rarr;</a></h3>
      <div class="start-kacheln">
        ${kachel(z.erwartet, 'erwartet')}${kachel(z.da, 'sind da', 'start-kachel--da')}${kachel(z.abgeholt, 'abgeholt')}${kachel(z.abwesend, 'abwesend', z.abwesend ? 'start-kachel--fehlt' : '')}
      </div>
      ${heuteZeile.join('')}
    </div>
    ${aufgaben.length ? `<div class="welcome-section start-aufgabe"><h3>&#128276; Zu erledigen</h3>${aufgaben.join('')}</div>` : ''}
    <div class="welcome-section">
      <h3>&#128198; ${morgenWort}, ${tagKurz(s.morgen.datum)}</h3>
      <p>${morgenText}</p>
      ${termineMorgen.map(t => `<p>&#128197; <strong>${esc(t.titel)}</strong>${t.von_zeit ? ' um ' + t.von_zeit : ''}${t.mitbringen.length ? ' — Mitbringen: ' + t.mitbringen.map(esc).join(', ') : ''}</p>`).join('')}
    </div>
    <div class="welcome-section">
      <h3>&#9889; Schnell</h3>
      <div class="start-kind-knoepfe">
        ${darfTermine() ? '<button class="btn btn-sm btn-danger" id="start-ausfall">&#128683; Betreuung fällt aus</button>' : ''}
        ${darfAushang() ? '<a class="btn btn-sm btn-outline" href="#/bulletin/new">&#128204; Aushang schreiben</a>' : ''}
        <button class="btn btn-sm btn-outline" id="start-vorrat">&#129530; Um etwas bitten</button>
        <button class="btn btn-sm btn-outline" id="start-krank">${ABW_SYMBOL.krank} Kind krank eintragen</button>
      </div>
    </div>`;
}

function startTeamBinden(main) {
  document.getElementById('start-ausfall')?.addEventListener('click', async () => { if (await terminFormular(null, { ausfall: true })) renderStart(); });
  document.getElementById('start-vorrat')?.addEventListener('click', async () => { if (await vorratFormular()) renderStart(); });
  document.getElementById('start-krank')?.addEventListener('click', async () => { if (await abwesenheitFormular(null, { art: 'krank' })) renderStart(); });
}
