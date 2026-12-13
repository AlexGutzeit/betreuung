// Stundenwerte nach Kalendertag gruppieren — über die Zeitstempel, NICHT per Index-Rechnung
// (robust gegen Zeitumstellung: 23-/25-Stunden-Tage).
function groupHoursByDay(h) {
  const byDay = new Map();
  (h && h.time ? h.time : []).forEach((t, i) => {
    const [day, hm] = String(t).split('T');
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ i, hour: parseInt(hm, 10) });
  });
  return byDay;
}

// Stündlicher Verlaufsstreifen (Temperatur-Balken + Symbol + Regen + Uhrzeit) für eine Stundenliste.
// Wird für den heutigen Tag UND für die aufklappbaren Tage der Vorschau genutzt.
function hourlyStripHtml(h, entries, highlightHour) {
  if (!entries || !entries.length) return '';
  const temps = entries.map(e => h.temperature_2m?.[e.i]).filter(v => typeof v === 'number');
  if (!temps.length) return '';
  const tempMin = Math.min(...temps), tempMax = Math.max(...temps);
  const range = (tempMax - tempMin) || 1;
  const cols = entries.map(e => {
    const temp = h.temperature_2m?.[e.i];
    const code = h.weather_code?.[e.i] ?? 0;
    const rain = h.precipitation_probability?.[e.i] ?? 0;
    const barPct = typeof temp === 'number' ? Math.round(((temp - tempMin) / range) * 100) : 0;
    const isNow = highlightHour !== null && highlightHour !== undefined && e.hour === highlightHour;
    return `<div class="wh-col${isNow ? ' wh-now' : ''}">
      <div class="wh-temp">${typeof temp === 'number' ? Math.round(temp) + '°' : '–'}</div>
      <div class="wh-bar-wrap"><div class="wh-bar" style="height:${Math.max(barPct, 8)}%"></div></div>
      <div class="wh-icon">${weatherIcon(code)}</div>
      <div class="wh-rain">${rain > 0 ? rain + '%' : '&nbsp;'}</div>
      <div class="wh-time">${e.hour}h</div>
    </div>`;
  }).join('');
  return `<div class="wh-scroll"><div class="wh-timeline">${cols}</div></div>`;
}

// Vorschau der Folgetage: je Tag früh (6–11) / mittag (12–17) / abend (18–22).
// Tage innerhalb WEATHER_HOURLY_DAYS rechnen auf den hochauflösenden Modellen → dort ist zusätzlich der
// STÜNDLICHE Verlauf per Antippen aufklappbar. Weiter voraus gibt es keine belastbaren Daten — darauf weist
// eine Fußzeile hin. (Backend liefert aktuell genau diese 7 Tage.)
const WEATHER_HOURLY_DAYS = 7;
function weekForecastHtml(h, byDay, todayStr) {
  if (!byDay) return '';
  // Die Liste beginnt mit MORGEN. Der heutige Tag steht schon oben als stündlicher Verlauf; in der
  // Liste kam er ein zweites Mal vor — aufgeklappt sogar mit demselben Streifen direkt darunter
  // (Alex, 30.07.2026). ISO-Datumsangaben lassen sich als Text vergleichen.
  const tage = [...byDay.entries()].filter(([dayStr]) => dayStr > todayStr);
  if (!tage.length) return '';
  const SLOTS = [{ label: 'früh', from: 6, to: 11 }, { label: 'mittag', from: 12, to: 17 }, { label: 'abend', from: 18, to: 22 }];
  const items = [];
  let dayIdx = 0;
  for (const [dayStr, entries] of tage) {
    const cells = SLOTS.map(s => {
      const idx = entries.filter(e => e.hour >= s.from && e.hour <= s.to).map(e => e.i);
      if (!idx.length) return '<div class="ww-cell ww-empty">–</div>';
      const temps = idx.map(i => h.temperature_2m?.[i]).filter(v => typeof v === 'number');
      const avg = temps.length ? Math.round(temps.reduce((a, b) => a + b, 0) / temps.length) : null;
      const counts = {};
      idx.forEach(i => { const c = h.weather_code?.[i]; if (c !== undefined && c !== null) counts[c] = (counts[c] || 0) + 1; });
      const codes = Object.keys(counts);
      const code = codes.length ? Number(codes.sort((a, b) => counts[b] - counts[a])[0]) : 0;
      const rains = idx.map(i => h.precipitation_probability?.[i]).filter(v => typeof v === 'number');
      const rain = rains.length ? Math.max(...rains) : 0;
      return `<div class="ww-cell">
        <div class="ww-icon">${weatherIcon(code)}</div>
        <div class="ww-temp">${avg !== null ? avg + '°' : '–'}</div>
        <div class="ww-rain">${rain > 0 ? rain + '%' : '&nbsp;'}</div>
      </div>`;
    }).join('');
    const dObj = new Date(dayStr + 'T12:00:00');
    const label = dObj.toLocaleDateString('de-DE', { weekday: 'short' });
    const short = dObj.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
    // Stündlich nur für die ersten Tage (dort sind die Daten fein genug). Keine „jetzt"-Markierung
    // mehr — die gäbe es nur für heute, und heute steht nicht mehr in dieser Liste.
    const hourly = dayIdx < WEATHER_HOURLY_DAYS
      ? hourlyStripHtml(h, entries.filter(e => e.hour >= 6 && e.hour <= 22), null)
      : '';
    items.push(`<div class="ww-item">
      <div class="ww-row${hourly ? ' ww-clickable' : ''}"${hourly ? ` data-day="${dayStr}"` : ''}>
        <div class="ww-day"><strong>${label}</strong><span>${short}</span>${hourly ? '<span class="ww-caret">&#9656;</span>' : ''}</div>${cells}
      </div>
      ${hourly ? `<div class="ww-detail" hidden>${hourly}</div>` : ''}
    </div>`);
    dayIdx++;
  }
  if (!items.length) return '';
  return `<div class="weather-week">
    <div class="ww-row ww-head"><div class="ww-day"></div>${SLOTS.map(s => `<div class="ww-cell">${s.label}</div>`).join('')}</div>
    ${items.join('')}
    <p class="ww-note">Tag antippen zeigt den stündlichen Verlauf. Für weiter entfernte Tage liegen keine Vorhersagedaten vor.</p>
  </div>`;
}

function weatherDescription(code) {
  const map = {0:'Klar',1:'Überwiegend klar',2:'Teilweise bewölkt',3:'Bewölkt',45:'Nebel',48:'Nebel mit Reif',
    51:'Leichter Nieselregen',53:'Nieselregen',55:'Starker Nieselregen',61:'Leichter Regen',63:'Regen',65:'Starker Regen',
    71:'Leichter Schneefall',73:'Schneefall',75:'Starker Schneefall',77:'Schneekörner',80:'Leichte Regenschauer',
    81:'Regenschauer',82:'Starke Regenschauer',85:'Leichte Schneeschauer',86:'Starke Schneeschauer',
    95:'Gewitter',96:'Gewitter mit Hagel',99:'Starkes Gewitter mit Hagel'};
  return map[code] || 'Unbekannt';
}

function weatherIcon(code) {
  if (code === 0) return '&#9728;&#65039;';
  if (code <= 2) return '&#9925;';
  if (code === 3) return '&#9729;&#65039;';
  if (code <= 48) return '&#127787;&#65039;';
  if (code <= 55) return '&#127782;&#65039;';
  if (code <= 65) return '&#127783;&#65039;';
  if (code <= 77) return '&#127784;&#65039;';
  if (code <= 82) return '&#127783;&#65039;';
  if (code <= 86) return '&#127784;&#65039;';
  return '&#9889;';
}


// ── Wetterkarte und Hinweis für die Startseite ────────────────────────────────────────────────
// Der Server holt Ort und Wetter (routes/settings.js, /weather) — der Browser spricht mit keinem fremden Dienst.

/**
 * Was das Wetter eines Tages für die Kleidung heißt — in Worten, die man am Vorabend brauchen kann.
 * Betrachtet wird die Betreuungszeit (7–17 Uhr). Liefert [] ohne Daten für diesen Tag (zu weit voraus).
 * Bewusst grob: Es soll an die Matschhose erinnern, nicht den Wetterbericht ersetzen.
 */
function wetterHinweise(w, datum) {
  if (!w || !w.hourly) return [];
  const tag = (groupHoursByDay(w.hourly).get(datum) || []).filter(e => e.hour >= 7 && e.hour <= 17);
  if (!tag.length) return [];
  const h = w.hourly;
  const temps = tag.map(e => h.temperature_2m?.[e.i]).filter(v => typeof v === 'number');
  const regen = Math.max(0, ...tag.map(e => h.precipitation_probability?.[e.i] || 0));
  const codes = tag.map(e => h.weather_code?.[e.i] ?? 0);
  const schnee = codes.some(c => (c >= 71 && c <= 77) || c === 85 || c === 86);
  const nass = codes.filter(c => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95).length;
  const sonnig = codes.filter(c => c <= 1).length >= tag.length / 2;
  const min = temps.length ? Math.round(Math.min(...temps)) : null, max = temps.length ? Math.round(Math.max(...temps)) : null;
  const aus = [];
  if (schnee) aus.push(`&#10052;&#65039; Schnee möglich — Schneeanzug, Handschuhe und Mütze einpacken.`);
  else if (regen >= 60 || nass >= 3) aus.push(`&#127783;&#65039; Es wird wohl regnen (${regen} %) — an Matschhose, Regenjacke und Gummistiefel denken.`);
  else if (regen >= 35 || nass >= 1) aus.push(`&#127782;&#65039; Schauer möglich (${regen} %) — die Matschhose schadet nicht.`);
  if (!schnee && min !== null && min <= 3) aus.push(`&#129507; Kalt (um ${min} °C) — Mütze, Handschuhe und eine warme Jacke.`);
  if (max !== null && max >= 25 && sonnig) aus.push(`&#9728;&#65039; Warm und sonnig (bis ${max} °C) — Sonnenhut, eingecremt kommen, Trinkflasche.`);
  else if (max !== null && max >= 28) aus.push(`&#127777;&#65039; Heiß (bis ${max} °C) — leichte Kleidung und Trinkflasche.`);
  return aus;
}

/** Die Wetterkarte in ein Element zeichnen. Liefert die Wetterdaten (oder null), damit die Seite den Hinweis ableiten kann. */
async function wetterKarteLaden(ziel) {
  const el = typeof ziel === 'string' ? document.getElementById(ziel) : ziel;
  if (!el) return null;
  let w;
  try { w = await api('GET', '/api/settings/weather'); } catch (_) { w = null; }
  if (!el.isConnected) return null;   // Seite inzwischen gewechselt
  if (!w || (w.error && !w.city)) {
    // Kein Ort hinterlegt: Eltern gar nicht erst mit einer leeren Karte behelligen
    el.innerHTML = canSeeSettings() ? `<h3>&#9925; Wetter</h3><p class="push-hint">Trage unter <a href="#/settings">Einstellungen</a> den Ort ein, dann steht hier das Wetter — und ein Hinweis, wenn für morgen die Matschhose fällig ist.</p>` : '';
    if (!el.innerHTML) el.style.display = 'none';
    return null;
  }
  if (w.error || !w.current || !w.hourly) { el.innerHTML = `<h3>&#9925; Wetter</h3><p class="push-hint">Wetterdaten gerade nicht verfügbar.</p>`; return null; }
  const c = w.current, d = w.daily, h = w.hourly;
  const byDay = groupHoursByDay(h);
  const heute = heuteIso();
  const heuteStunden = (byDay.get(heute) || []).filter(e => e.hour >= 6 && e.hour <= 22);
  el.innerHTML = `<h3>&#9925; Wetter in ${esc(w.city)}</h3>
    <div class="weather-current">
      <div class="weather-icon">${weatherIcon(c.weather_code)}</div>
      <div class="weather-info">
        <span class="weather-temp">${c.temperature_2m}°C</span>
        <span class="weather-desc">${weatherDescription(c.weather_code)}</span>
      </div>
      <div class="weather-minmax">&#9650; ${d.temperature_2m_max[0]}° &nbsp; &#9660; ${d.temperature_2m_min[0]}°</div>
      <div class="weather-extra">&#128168; ${c.wind_speed_10m} km/h &nbsp; &#128167; ${c.relative_humidity_2m}%</div>
    </div>
    ${hourlyStripHtml(h, heuteStunden, Number(jetztUhr().slice(0, 2)))}
    ${weekForecastHtml(h, byDay, heute)}`;
  // Tag antippen klappt den stündlichen Verlauf auf
  el.querySelectorAll('.ww-clickable').forEach(zeile => zeile.addEventListener('click', () => {
    const detail = zeile.parentElement.querySelector('.ww-detail');
    if (detail) { detail.hidden = !detail.hidden; zeile.classList.toggle('ww-offen', !detail.hidden); }
  }));
  return w;
}
