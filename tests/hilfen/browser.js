// Unterbau für Oberflächentests: eigener Server mit Beispieldaten, echter Browser, Fehler mitlesen.
//
//   const t = await require('./hilfen/browser')('ui-eltern', 3411);
//   const seite = await t.anmelden('maria.sommer');            // neue Browser-Sitzung, angemeldet
//   await t.gehe(seite, 'kalender');
//   t.ok('…', bedingung, detail);
//   await t.ende();
//
// Was er tut:
//   * legt unter /tmp eine frische Datenbank mit den Beispieldaten an (scripts/demo-daten.js) und startet
//     dafür einen eigenen Server auf dem genannten Port — am Ende wird beides wieder weggeräumt;
//   * liest in JEDER Seite Konsolenfehler, Skriptfehler und fehlgeschlagene Anfragen mit. `t.fehlerfrei()`
//     macht daraus eine Prüfung — ein Test, der nur auf das schaut, was er erwartet, übersieht sonst den
//     Skriptfehler nebenan;
//   * jede Sitzung ist ein eigener Browser-Kontext (eigene Anmeldung) — so lassen sich zwei Menschen
//     gleichzeitig spielen (Mutter schreibt, Betreuerin sieht es live).
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const puppeteer = require('puppeteer');
const CHROME = require('./chrome');

const WURZEL = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Erwartete „Fehler": Push ist auf dem Testserver nicht eingerichtet (503), und Wetter gibt es ohne Ort nicht.
const HARMLOS = /\/api\/push\/key|favicon|status of 503/;

module.exports = async function browserTest(name, port, opts = {}) {
  const PASSWORT = 'Demo-1234!';
  const db = path.join(os.tmpdir(), `betreuung-${name}-${process.pid}.db`);
  const log = path.join(os.tmpdir(), `betreuung-${name}-${process.pid}.log`);
  try { fs.unlinkSync(db); } catch (_) {}
  const umgebung = { ...process.env, PORT: String(port), DB_PATH: db, JWT_SECRET: 'test-secret-mindestens-32-zeichen-lang', BACKUP_OUT: os.tmpdir(),
    VAPID_PUBLIC: '', VAPID_PRIVATE: '', ...(opts.env || {}) };
  if (!opts.leer) {
    const r = spawnSync('node', ['scripts/demo-daten.js'], { cwd: WURZEL, env: { ...umgebung, DEMO_PASSWORT: PASSWORT }, encoding: 'utf8' });
    if (r.status !== 0) throw new Error('Beispieldaten nicht angelegt: ' + r.stderr);
  }
  const aus = fs.openSync(log, 'w');
  const server = spawn('node', ['server.js'], { cwd: WURZEL, env: umgebung, stdio: ['ignore', aus, aus] });
  const erreichbar = () => new Promise((ja) => { const r = http.get({ host: '127.0.0.1', port, path: '/health' }, (x) => { x.resume(); ja(x.statusCode === 200); }); r.on('error', () => ja(false)); });
  let da = false;
  for (let i = 0; i < 60 && !da; i++) { da = await erreichbar(); if (!da) await sleep(150); }
  if (!da) { server.kill('SIGTERM'); throw new Error(`Server auf Port ${port} kommt nicht hoch (belegt? siehe ${log})`); }

  const browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const fehler = [];
  let bestanden = 0, gescheitert = 0; const rot = [];
  const basis = `http://localhost:${port}`;

  const t = {
    port, basis, PASSWORT, sleep,
    ok(text, bedingung, detail) {
      if (bedingung) { bestanden++; console.log('  ✓ ' + text); }
      else { gescheitert++; rot.push(text); console.log('  ✗ ' + text + (detail !== undefined ? '  → ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
    },
    abschnitt(text) { console.log('\n' + text); },
    /** Passwort eines Erstkontos (admin, leitung) aus dem Server-Protokoll — nur bei `opts.leer`: Der Server
     *  nennt es beim allerersten Start, und nur dort. */
    erstPasswort(konto) {
      const m = fs.readFileSync(log, 'utf8').match(new RegExp(konto + '\\s+->\\s+(\\S+)'));
      return m ? m[1] : null;
    },
    /** Neue Sitzung (eigener Browser-Kontext), angemeldet. opts.breite: 390 = Handy (Vorgabe), 1200 = Rechner. */
    async anmelden(benutzer, sopts = {}) {
      const kontext = await browser.createBrowserContext();
      const seite = await kontext.newPage();
      const breite = sopts.breite || 390;
      await seite.setViewport({ width: breite, height: breite < 600 ? 844 : 900 });
      seite.on('console', m => { if (m.type() === 'error' && !HARMLOS.test(m.text())) fehler.push(`[${benutzer}] Konsole: ${m.text().slice(0, 300)}`); });
      seite.on('pageerror', e => fehler.push(`[${benutzer}] Skriptfehler: ${String(e.message || e).slice(0, 300)}`));
      seite.on('response', r => { if (r.status() >= 500 && !HARMLOS.test(r.url())) fehler.push(`[${benutzer}] ${r.status()} ${r.url().replace(basis, '')}`); });
      await seite.goto(basis + '/', { waitUntil: 'networkidle0' });
      await seite.type('#login-user', benutzer);
      await seite.type('#login-pass', sopts.passwort || PASSWORT);
      await Promise.all([seite.click('#login-form button[type=submit]'), seite.waitForSelector('.sidebar', { timeout: 10000 })]);
      await t.geladen(seite);
      return seite;
    },
    /** Warten, bis die Seite fertig gezeichnet hat (kein Kreisel mehr). */
    async geladen(seite) {
      await seite.waitForFunction(() => !!document.querySelector('.main') && !document.querySelector('.main .loading'), { timeout: 10000 });
      await sleep(120);
    },
    /** Auf eine Seite der App wechseln ('kalender', 'kinder/3') und warten, bis sie steht. */
    async gehe(seite, adresse) {
      await seite.evaluate((a) => { window.location.hash = '#/' + a; }, adresse);
      await sleep(80);
      await t.geladen(seite);
    },
    /** Die Seite im Browser neu laden (F5). Nicht auf Netzruhe warten: Die Live-Verbindung bleibt ja offen. */
    async neuLaden(seite) {
      await seite.reload({ waitUntil: 'load' });
      await seite.waitForSelector('.sidebar', { timeout: 10000 });
      await t.geladen(seite);
    },
    /** Sichtbarer Text der Seite (oder eines Ausschnitts), Leerraum zusammengezogen. */
    text(seite, auswahl) {
      return seite.evaluate((a) => { const el = a ? document.querySelector(a) : document.querySelector('.main'); return el ? el.innerText.replace(/\s+/g, ' ').trim() : ''; }, auswahl || null);
    },
    /** Den Knopf (oder Verweis) mit dieser Beschriftung anklicken — im Dialog, wenn einer offen ist, sonst auf der Seite. */
    async klick(seite, beschriftung, innerhalb) {
      const gefunden = await seite.evaluate((b, inn) => {
        const dialoge = [...document.querySelectorAll('.modal-overlay')];
        const wurzel = inn ? document.querySelector(inn) : (dialoge.length ? dialoge[dialoge.length - 1] : document.querySelector('.main'));
        if (!wurzel) return false;
        const el = [...wurzel.querySelectorAll('button, a, label.wahl, .chip')].find(x => x.checkVisibility() && x.innerText.replace(/\s+/g, ' ').trim().includes(b));
        if (!el) return false;
        el.scrollIntoView({ block: 'center' }); el.click();
        return true;
      }, beschriftung, innerhalb || null);
      if (!gefunden) throw new Error(`Knopf „${beschriftung}" nicht gefunden`);
      await sleep(250);
    },
    /** Ein Feld füllen (ersetzt den Inhalt) und die Ereignisse auslösen, auf die die Seite hört. */
    async fuelle(seite, auswahl, wert) {
      await seite.waitForSelector(auswahl, { timeout: 5000 });
      await seite.evaluate((a, w) => {
        const el = document.querySelector(a);
        if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== !!w) el.click(); return; }
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;
        setter.call(el, w);
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      }, auswahl, wert);
    },
    /** Warten, bis kein Dialog mehr offen ist (nach „Speichern"). */
    async dialogZu(seite) {
      await seite.waitForFunction(() => !document.querySelector('.modal-overlay'), { timeout: 8000 });
      await sleep(250);
    },
    /** Warten, bis ein Dialog offen ist; liefert seinen Text. */
    async dialogAuf(seite) {
      await seite.waitForSelector('.modal-overlay', { timeout: 8000 });
      await sleep(150);
      return seite.evaluate(() => { const d = [...document.querySelectorAll('.modal-overlay')].pop(); return d.innerText.replace(/\s+/g, ' ').trim(); });
    },
    /** Die zuletzt eingeblendete Meldung (Toast). */
    meldung(seite) { return seite.evaluate(() => { const m = document.querySelector('.toast'); return m ? m.textContent.trim() : ''; }); },
    /** Anfrage an den Server mit der Anmeldung dieser Seite — zum Nachprüfen, was wirklich gespeichert ist. */
    api(seite, methode, pfad, body) {
      return seite.evaluate(async (m, p, b) => {
        const r = await fetch(p, { method: m, headers: { Authorization: 'Bearer ' + localStorage.getItem('token'), 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
        let json = null; try { json = await r.json(); } catch (_) {}
        return { status: r.status, body: json };
      }, methode, pfad, body || null);
    },
    /** Prüfung: Seit dem letzten Aufruf kein Konsolen-/Skriptfehler und keine 5xx-Antwort. */
    fehlerfrei(text) {
      const liste = fehler.splice(0);
      t.ok(text || 'keine Konsolen- oder Skriptfehler', liste.length === 0, [...new Set(liste)].join(' | '));
    },
    /** Einen absichtlich ausgelösten Fehler aus der Mitschrift nehmen (z. B. /409/ nach einer bewusst doppelten
     *  Meldung). Liefert, wie viele Zeilen passten — so lässt sich prüfen, dass er wirklich aufgetreten ist. */
    erwartet(muster) {
      const vorher = fehler.length;
      for (let i = fehler.length - 1; i >= 0; i--) if (muster.test(fehler[i])) fehler.splice(i, 1);
      return vorher - fehler.length;
    },
    async bild(seite, datei) { await seite.screenshot({ path: datei, fullPage: true }); },
    async ende() {
      try { await browser.close(); } catch (_) {}
      server.kill('SIGTERM');
      await sleep(300);
      for (const f of [db, log]) { try { fs.unlinkSync(f); } catch (_) {} }
      console.log(`\n${name}: ${bestanden} bestanden, ${gescheitert} fehlgeschlagen` + (rot.length ? `\nFehlgeschlagen: ${rot.join(' | ')}` : ''));
      process.exit(gescheitert === 0 ? 0 : 1);
    },
  };
  // Ein Programmfehler im Test soll nicht den Server und den Browser als Waisen zurücklassen
  const notaus = async (e) => { console.error('Test abgebrochen:', e); try { await browser.close(); } catch (_) {} server.kill('SIGTERM'); try { fs.unlinkSync(db); } catch (_) {} process.exit(1); };
  process.on('unhandledRejection', notaus);
  process.on('uncaughtException', notaus);
  return t;
};
