// UI-Test (Puppeteer): Passwort-Policy im Anlege-Formular — Live-Checkliste (✓/✗), Feld-Einfärbung (rot/grün),
// Blockade bei schwachem Passwort, Anlegen mit starkem Passwort. + Screenshot des Mischzustands.
//   node tests/password-policy-ui.js
const { spawn } = require('child_process');
const http = require('http'); const fs = require('fs'); const path = require('path');
const puppeteer = require('puppeteer');
const PORT = 3221, DB = '/tmp/password-policy-ui.db', BASE = 'http://localhost:' + PORT;
const OUT = require('os').tmpdir();
const CHROME = require('./hilfen/chrome');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const fails = [];
const ok = (n, c, e) => c ? (pass++, console.log('  ✓ ' + n)) : (fail++, fails.push(n), console.log('  ✗ ' + n + (e ? '  → ' + e : '')));
function req(m, p, t, b) {
  return new Promise((res, rej) => { const d = b ? JSON.stringify(b) : null;
    const r = http.request({ host: 'localhost', port: PORT, path: p, method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}), ...(d ? { 'Content-Length': Buffer.byteLength(d) } : {}) } }, x => { let s = ''; x.on('data', c => s += c); x.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (_) {} res({ status: x.statusCode, body: j }); }); });
    r.on('error', rej); if (d) r.write(d); r.end(); });
}

(async () => {
  try { fs.unlinkSync(DB); } catch (_) {}
  fs.mkdirSync(OUT, { recursive: true });
  const lg = fs.openSync('/tmp/password-policy-ui-srv.log', 'w');
  const srv = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DB_PATH: DB, JWT_SECRET: 'test-secret-mindestens-32-zeichen-lang' }, stdio: ['ignore', lg, lg] });
  let browser;
  try {
    for (let i = 0; i < 40; i++) { try { const h = await req('GET', '/health'); if (h.status === 200) break; } catch (_) {} await sleep(150); }
    const pw = (fs.readFileSync('/tmp/password-policy-ui-srv.log', 'utf8').match(/admin\s+->\s+(\S+)/) || [])[1];
    const admin = (await req('POST', '/api/auth/login', null, { username: 'admin', password: pw })).body.token;

    browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    const p = await browser.newPage(); await p.setViewport({ width: 900, height: 1000, deviceScaleFactor: 2 });
    await p.goto(BASE, { waitUntil: 'networkidle2' });
    await p.waitForSelector('#login-user'); await p.type('#login-user', 'admin'); await p.type('#login-pass', pw);
    await p.click('#login-form button[type="submit"]'); await p.waitForSelector('a[href="#/kalender"]');
    await p.evaluate(() => { location.hash = '#/team'; }); await sleep(800);
    await p.waitForSelector('#team-neu');
    await p.evaluate(() => document.getElementById('team-neu').click());
    await p.waitForSelector('#ko-pw'); await p.waitForSelector('#ko-pw-reqs');
    const leeren = () => p.evaluate(() => { const f = document.getElementById('ko-pw'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); });
    const stand = () => p.evaluate(() => ({
      ok: document.querySelectorAll('#ko-pw-reqs li.ok').length,
      bad: document.querySelectorAll('#ko-pw-reqs li.bad').length,
      invalid: document.getElementById('ko-pw').classList.contains('pw-invalid'),
      valid: document.getElementById('ko-pw').classList.contains('pw-valid'),
    }));

    // 5 Bedingungen gelistet
    ok('Checkliste zeigt 5 Bedingungen', await p.$$eval('#ko-pw-reqs li', els => els.length) === 5);
    // Das Feld ist mit einem Vorschlag belegt — der muss die eigenen Regeln erfüllen
    let st = await stand();
    ok('das vorgeschlagene Startpasswort erfüllt alle 5 Bedingungen', st.ok === 5 && st.valid && (await p.$eval('#ko-pw', e => e.value)).length >= 10, JSON.stringify(st));
    await p.evaluate(() => document.getElementById('ko-pw-neu').click());
    st = await stand();
    ok('… ein neuer Vorschlag ebenso', st.ok === 5 && st.valid, JSON.stringify(st));

    // Schwaches Passwort → nur teilweise erfüllt, Feld rot
    await leeren();
    await p.type('#ko-pw', 'Test12');  // 6 Zeichen: Länge ✗, Sonderzeichen ✗; Groß/Klein/Ziffer ✓
    await sleep(150);
    st = await stand();
    ok('Mischzustand: 3 erfüllt (✓), 2 offen (✗)', st.ok === 3 && st.bad === 2, JSON.stringify(st));
    ok('Feld rot (pw-invalid) bei unvollständigem Passwort', st.invalid, JSON.stringify(st));
    // Screenshot des Mischzustands
    await (await p.$('.modal') || p).screenshot({ path: path.join(OUT, '12-pw-policy.png') });

    // Anlegen mit schwachem Passwort → blockiert (kein Konto angelegt)
    await p.type('#ko-name', 'Neuling');
    ok('der Benutzername folgt dem Namen', await p.$eval('#ko-user', e => e.value) === 'neuling');
    await p.evaluate(() => document.querySelector('.modal-overlay [data-act="ok"]').click());
    await sleep(600);
    ok('Anlegen mit schwachem Passwort blockiert (kein Konto)', !(await req('GET', '/api/users', admin)).body.users.some(u => u.username === 'neuling'));
    ok('… der Dialog bleibt offen und nennt den Grund', await p.evaluate(() => { const d = document.querySelector('.modal-overlay'); return !!d && /Passwort/.test(d.innerText) && !!d.querySelector('#ko-pw'); }));

    // Starkes Passwort → alle grün, Feld grün, Anlegen klappt
    await leeren();
    await p.type('#ko-pw', 'Test1234!');
    await sleep(150);
    st = await stand();
    ok('Starkes Passwort: alle 5 ✓ und Feld grün (pw-valid)', st.ok === 5 && st.valid, JSON.stringify(st));
    await p.evaluate(() => document.querySelector('.modal-overlay [data-act="ok"]').click());
    await sleep(900);
    ok('Anlegen mit starkem Passwort erfolgreich', (await req('GET', '/api/users', admin)).body.users.some(u => u.username === 'neuling'));
    ok('… danach stehen die Zugangsdaten zum Weitergeben da', await p.evaluate(() => { const d = document.querySelector('.modal-overlay .zugang-passwort'); return !!d && d.textContent === 'Test1234!'; }));

  } catch (e) { fail++; fails.push('EXCEPTION: ' + e.message); console.log('  ✗ EXCEPTION: ' + e.message); }
  finally { if (browser) await browser.close(); srv.kill('SIGTERM'); }
  console.log(`\nPassword-Policy-UI: ${pass} bestanden, ${fail} fehlgeschlagen` + (fails.length ? `\nFehlgeschlagen: ${fails.join(', ')}` : ''));
  process.exit(fail === 0 ? 0 : 1);
})();
