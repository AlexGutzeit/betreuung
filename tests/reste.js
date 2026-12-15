// Reste beim Löschen.
//
// Der Fremdschlüssel-Schutz ist bewusst aus (sql.js schaltete ihn beim Speichern ohnehin ab) — „ON DELETE
// CASCADE" wirkt nicht. Die Regeln stehen in reste.js. Geprüft:
//   A. Der Schutz ist verlässlich aus: nach dem Start UND nach dem Speichern (sonst: an bis zum ersten Autosave).
//   B. Jeder Fremdschlüssel des Schemas ist eingeordnet — Anhängsel ODER Inhalt, genau einmal; keine Liste
//      nennt einen Verweis, den es nicht gibt. Eine neue Tabelle mit Verweis macht diesen Test rot.
//   C. aufraeumen(): entfernt genau die Anhängsel ohne Gegenstück (auch über zwei Stufen: Familie → Kind →
//      Anwesenheit), lässt Gültiges und ALLEN Inhalt stehen, protokolliert einmal; zweiter Lauf findet nichts.
//      nachLoeschen() nur das Betroffene. Beim Zurückspielen wird die Sicherung vor dem Einsetzen aufgeräumt.
//   D. Quelltext-Wächter: Jeder Weg, der eine Tabelle mit Anhängseln hart löscht, räumt sie mit ab.
//   E. Über die Schnittstelle (Server ohne Neustart): Aushang, Notiz, Termin, Kind, Familie und Konto
//      endgültig löschen → keine Reste; was bleiben soll, bleibt.
//
//   node tests/reste.js
process.env.JWT_SECRET = 'test-secret-mindestens-32-zeichen-lang';
const { spawn, spawnSync } = require('child_process');
const http = require('http'); const fs = require('fs'); const path = require('path');
const initSqlJs = require('sql.js');
const reste = require('../reste');

const PORT = 3346, DB = '/tmp/reste.db', LOG = '/tmp/reste.log', LEER = '/tmp/reste-leer.db';
const WURZEL = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const fails = [];
const ok = (n, c, e) => c ? (pass++, console.log('  ✓ ' + n)) : (fail++, fails.push(n), console.log('  ✗ ' + n + (e ? '  → ' + e : '')));

function req(m, p, t, b) {
  return new Promise((res, rej) => { const d = b ? JSON.stringify(b) : null;
    const r = http.request({ agent: false, host: 'localhost', port: PORT, path: p, method: m,
      headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}), ...(d ? { 'Content-Length': Buffer.byteLength(d) } : {}) } },
      x => { let s = ''; x.on('data', c => s += c); x.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (_) {} res({ status: x.statusCode, body: j }); }); });
    r.on('error', rej); if (d) r.write(d); r.end(); });
}
const werte = (db, sql, p) => { const s = db.prepare(sql); if (p) s.bind(p); const z = []; while (s.step()) z.push(s.get()); s.free(); return z; };
const eins = (db, sql, p) => (werte(db, sql, p)[0] || [])[0];

// Wie der Server startet — in einem eigenen Prozess (init hat einen Autosave-Takt), danach speichern.
function starteInit(dbPfad, nachher) {
  const skript = `process.env.DB_PATH=${JSON.stringify(dbPfad)};process.env.JWT_SECRET='x'.repeat(40);
    const m = require(${JSON.stringify(path.join(WURZEL, 'database', 'init'))});
    m.initDatabase().then(() => { const d = m.getDb(); const vor = d.prepare('PRAGMA foreign_keys').get();
      m.saveToFile(); const nach = d.prepare('PRAGMA foreign_keys').get(); ${nachher || ''}
      console.log('FK=' + JSON.stringify([vor, nach])); process.exit(0); });`;
  return spawnSync('node', ['-e', skript], { encoding: 'utf8', timeout: 120000 });
}

(async () => {
  const SQL = await initSqlJs();

  // ── A: Schutz verlässlich aus ───────────────────────────────────────────────────────────────────
  console.log('A. Fremdschlüssel-Schutz');
  try { fs.unlinkSync(LEER); } catch (_) {}
  starteInit(LEER);
  // Gemessen wird der ZWEITE Start: Beim ersten legt init an und speichert — das Speichern schaltet den
  // Schutz schon ab, ein alter Stand fiele dort nicht auf. Im Betrieb startet die App immer auf Bestand.
  const lauf = starteInit(LEER);
  const fk = JSON.parse(((lauf.stdout || '').match(/FK=(.*)/) || [])[1] || 'null');
  ok('Start auf Bestand: aus, und nach dem Speichern aus (nicht: an bis zum ersten Autosave)',
    fk && fk[0].foreign_keys === 0 && fk[1].foreign_keys === 0, JSON.stringify(fk) + ' ' + (lauf.stderr || '').slice(0, 200));

  // ── B: jeder Fremdschlüssel eingeordnet ─────────────────────────────────────────────────────────
  console.log('B. Jeder Verweis ist eingeordnet');
  const leer = new SQL.Database(fs.readFileSync(LEER));
  const tabellen = werte(leer, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map(z => z[0]);
  const schema = [];
  for (const t of tabellen) for (const v of werte(leer, `PRAGMA foreign_key_list(${t})`)) schema.push({ tabelle: t, spalte: v[3], auf: v[2], nach: v[4] });
  const schluessel = (x) => `${x.tabelle}.${x.spalte}→${x.auf}`;
  const eingeordnet = [...reste.ANHAENGSEL, ...reste.BLEIBT].map(schluessel);
  const ohneEinordnung = schema.filter(x => !eingeordnet.includes(schluessel(x))).map(schluessel);
  ok(`alle ${schema.length} Verweise stehen in reste.js (Anhängsel oder Inhalt)`, schema.length > 20 && ohneEinordnung.length === 0, 'nicht eingeordnet: ' + ohneEinordnung.join(', '));
  const doppelt = eingeordnet.filter((k, i) => eingeordnet.indexOf(k) !== i);
  ok('keiner steht doppelt', doppelt.length === 0, doppelt.join(', '));
  const erfunden = eingeordnet.filter(k => !schema.some(x => schluessel(x) === k));
  ok('die Listen nennen keinen Verweis, den es nicht gibt', erfunden.length === 0, erfunden.join(', '));
  ok('alle Verweise zeigen auf die Nummer (id) ihres Gegenstücks', schema.every(x => x.nach === null || x.nach === 'id'),
    JSON.stringify(schema.filter(x => x.nach && x.nach !== 'id')));
  // Was an Kindern und Familien hängt, MUSS Anhängsel sein: Bliebe es nach dem endgültigen Löschen liegen,
  // lägen Gesundheits- und Anwesenheitsdaten eines Kindes ohne das Kind in der Datenbank.
  const amKind = schema.filter(x => x.auf === 'kinder' || x.auf === 'familien');
  ok(`alles, was an Kind oder Familie hängt (${amKind.length} Verweise), geht mit ihnen — nichts davon ist „Inhalt, der bleibt"`,
    amKind.length >= 9 && amKind.every(x => reste.ANHAENGSEL.some(a => schluessel(a) === schluessel(x))), amKind.filter(x => !reste.ANHAENGSEL.some(a => schluessel(a) === schluessel(x))).map(schluessel).join(', '));

  // ── C: aufraeumen / nachLoeschen an gebauten Daten ─────────────────────────────────────────────
  console.log('C. Aufräumen an gebauten Daten');
  // Die leere Datenbank ist der Grundstock (Erstkonten). Darauf gezielt Reste und Gültiges.
  const wrap = (raw) => ({ prepare: (s) => ({ run: (...p) => { raw.run(s, p); return { changes: raw.getRowsModified() }; },
    get: (...p) => { const st = raw.prepare(s); st.bind(p); const r = st.step() ? st.getAsObject() : undefined; st.free(); return r; } }) });
  const baue = () => {
    const d = new SQL.Database(fs.readFileSync(LEER));
    const admin = eins(d, "SELECT id FROM users WHERE username='admin'");
    d.run("INSERT INTO familien (id, name) VALUES (900, 'Familie Da')");
    d.run("INSERT INTO kinder (id, familie_id, vorname) VALUES (901, 900, 'Bleibt')");                 // gültig
    d.run("INSERT INTO kinder (id, familie_id, vorname) VALUES (902, 999, 'Verwaist')");               // Familie weg
    d.run("INSERT INTO bezugspersonen (familie_id, name) VALUES (900, 'Oma Bleibt')");                  // gültig
    d.run("INSERT INTO bezugspersonen (familie_id, name) VALUES (999, 'Oma Verwaist')");                // Familie weg
    d.run("INSERT INTO bezugspersonen (familie_id, name, user_id) VALUES (900, 'Onkel ohne Zugang', 777)");   // Konto weg — der EINTRAG bleibt
    d.run("INSERT INTO anwesenheit (kind_id, datum, gebracht) VALUES (901, '2026-09-01', '08:00')");    // gültig
    d.run("INSERT INTO anwesenheit (kind_id, datum, gebracht) VALUES (902, '2026-09-01', '08:00')");    // zweite Stufe
    d.run("INSERT INTO tagesnotizen (kind_id, datum, text) VALUES (777, '2026-09-01', 'Kind gibt es nicht mehr')");   // Kind weg
    d.run("INSERT INTO vorrat (kind_id, text) VALUES (777, 'Windeln')");                                // Kind weg
    d.run("INSERT INTO nachrichten (familie_id, text) VALUES (999, 'Faden ohne Familie')");             // Familie weg
    d.run("INSERT INTO nachrichten (familie_id, text) VALUES (900, 'Faden mit Familie')");              // gültig
    d.run("INSERT INTO termin_zusagen (termin_id, familie_id, antwort) VALUES (888, 900, 'ja')");       // Termin weg
    d.run("INSERT INTO user_seen (user_id, topic) VALUES (777, 'notes')");                              // Konto weg
    d.run('INSERT INTO push_prefs (user_id) VALUES (777)');                                             // Konto weg
    d.run("INSERT INTO user_seen (user_id, topic) VALUES (?, 'notes')", [admin]);                       // gültig
    d.run("INSERT INTO note_shares (note_id, user_id) VALUES (888, ?)", [admin]);                       // Notiz weg
    // Inhalt mit Verweis ins Leere — muss bleiben
    d.run("INSERT INTO notes (id, user_id, title, body) VALUES (700, 777, 'Notiz eines gelöschten Kontos', 'bleibt')");
    d.run("INSERT INTO bulletin_entries (id, created_by, title) VALUES (701, 777, 'Aushang eines gelöschten Kontos')");
    return { d, admin };
  };
  const inhalt = (d) => ['notes', 'bulletin_entries', 'documents', 'doc_folders', 'users']
    .map(t => t + ':' + JSON.stringify(werte(d, `SELECT * FROM ${t} ORDER BY rowid`))).join('|');

  {
    const { d, admin } = baue();
    const inhaltVorher = inhalt(d);
    const protokollVorher = eins(d, 'SELECT COUNT(*) FROM audit_logs');
    const weg = reste.aufraeumen(wrap(d), 'Probe');
    const zahl = (text) => (weg.find(w => w.text === text) || {}).anzahl || 0;
    ok('das Kind ohne Familie ist weg, das Kind mit Familie bleibt',
      zahl('Kinder gelöschter Familien') === 1 && JSON.stringify(werte(d, 'SELECT id FROM kinder')) === '[[901]]', JSON.stringify(weg));
    ok('zweite Stufe: die Anwesenheit des verwaisten Kindes ist mit weg, die des anderen bleibt',
      JSON.stringify(werte(d, 'SELECT kind_id FROM anwesenheit')) === '[[901]]', JSON.stringify(werte(d, 'SELECT kind_id FROM anwesenheit')));
    ok('Bezugsperson ohne Familie weg — die mit Familie bleibt, auch wenn ihr Zugang fehlt (sie darf ja weiter abholen)',
      JSON.stringify(werte(d, 'SELECT familie_id, name FROM bezugspersonen ORDER BY id')) === '[[900,"Oma Bleibt"],[900,"Onkel ohne Zugang"]]', JSON.stringify(werte(d, 'SELECT familie_id, name FROM bezugspersonen')));
    ok('Tagesnotiz und Vorrats-Bitte ohne Kind weg', eins(d, 'SELECT COUNT(*) FROM tagesnotizen') === 0 && eins(d, 'SELECT COUNT(*) FROM vorrat') === 0);
    ok('Nachricht ohne Familie weg, die mit Familie bleibt', JSON.stringify(werte(d, 'SELECT text FROM nachrichten')) === '[["Faden mit Familie"]]');
    ok('Zusage ohne Termin, Freigabe ohne Notiz, Merker und Schalter ohne Konto weg — der Merker des Admins bleibt',
      eins(d, 'SELECT COUNT(*) FROM termin_zusagen') === 0 && eins(d, 'SELECT COUNT(*) FROM note_shares') === 0
        && eins(d, 'SELECT COUNT(*) FROM push_prefs WHERE user_id = 777') === 0
        && JSON.stringify(werte(d, 'SELECT user_id FROM user_seen')) === JSON.stringify([[admin]]));
    ok('INHALT unverändert: Notiz und Aushang eines gelöschten Kontos bleiben zeichengleich', inhalt(d) === inhaltVorher);
    const prot = werte(d, "SELECT username, action, details FROM audit_logs WHERE action = 'reste_aufgeraeumt'");
    ok('genau ein Protokolleintrag „System", mit Anlass und Zahlen', eins(d, 'SELECT COUNT(*) FROM audit_logs') === protokollVorher + 1
      && prot.length === 1 && prot[0][0] === 'System' && /^Probe: /.test(prot[0][2]) && /1 Kinder gelöschter Familien/.test(prot[0][2]), JSON.stringify(prot));
    const zweit = reste.aufraeumen(wrap(d), 'Probe');
    ok('zweiter Lauf: nichts mehr da, kein weiterer Protokolleintrag', zweit.length === 0 && eins(d, "SELECT COUNT(*) FROM audit_logs WHERE action = 'reste_aufgeraeumt'") === 1);
    d.close();
  }
  {
    const { d } = baue();
    const w = reste.nachLoeschen(wrap(d), 'termine');
    ok('nachLoeschen(termine): nur die Zusage zum fehlenden Termin — Konto- und Kind-Reste bleiben liegen',
      w.length === 1 && w[0].anzahl === 1 && eins(d, 'SELECT COUNT(*) FROM user_seen WHERE user_id = 777') === 1
        && eins(d, 'SELECT COUNT(*) FROM kinder WHERE id = 902') === 1 && eins(d, "SELECT COUNT(*) FROM audit_logs WHERE action='reste_aufgeraeumt'") === 0, JSON.stringify(w));
    const w2 = reste.nachLoeschen(wrap(d), 'familien');
    ok('nachLoeschen(familien): das verwaiste Kind UND, was an ihm hing (zweite Stufe) — nichts vom Konto',
      eins(d, 'SELECT COUNT(*) FROM kinder WHERE id = 902') === 0 && eins(d, 'SELECT COUNT(*) FROM anwesenheit WHERE kind_id = 902') === 0
        && eins(d, 'SELECT COUNT(*) FROM bezugspersonen WHERE familie_id = 999') === 0 && eins(d, 'SELECT COUNT(*) FROM bezugspersonen') === 2
        && eins(d, 'SELECT COUNT(*) FROM user_seen WHERE user_id = 777') === 1, JSON.stringify(w2));
    const w3 = reste.nachLoeschen(wrap(d), 'users');
    ok('nachLoeschen(users): alles am fehlenden Konto — seine Notiz (Inhalt) bleibt',
      eins(d, 'SELECT COUNT(*) FROM user_seen WHERE user_id = 777') === 0 && eins(d, 'SELECT COUNT(*) FROM push_prefs WHERE user_id = 777') === 0
        && eins(d, 'SELECT COUNT(*) FROM notes WHERE user_id = 777') === 1, JSON.stringify(w3));
    d.close();
  }
  // Zurückspielen: Eine Sicherung mit Resten wird beim Vorbereiten (vor dem Einsetzen) aufgeräumt
  {
    const { d } = baue();
    const sicherung = '/tmp/reste-sicherung.db';
    fs.writeFileSync(sicherung, Buffer.from(d.export())); d.close();
    const skript = `process.env.DB_PATH=${JSON.stringify(LEER)};process.env.JWT_SECRET='x'.repeat(40);
      const m = require(${JSON.stringify(path.join(WURZEL, 'database', 'init'))});
      m.initDatabase().then(() => { const neu = m.datenbankVorbereiten(require('fs').readFileSync(${JSON.stringify(sicherung)}));
        const z = (s) => neu.prepare(s).get().n;
        console.log('ERG=' + JSON.stringify({ kinder: z('SELECT COUNT(*) AS n FROM kinder'), anw: z('SELECT COUNT(*) AS n FROM anwesenheit'), merker: z('SELECT COUNT(*) AS n FROM user_seen WHERE user_id = 777'),
          notiz: z('SELECT COUNT(*) AS n FROM notes WHERE user_id = 777'),
          prot: neu.prepare("SELECT details FROM audit_logs WHERE action = 'reste_aufgeraeumt'").all().map(r => r.details) })); process.exit(0); });`;
    const r = spawnSync('node', ['-e', skript], { encoding: 'utf8', timeout: 120000 });
    const erg = JSON.parse(((r.stdout || '').match(/ERG=(.*)/) || [])[1] || 'null');
    ok('Zurückspielen: Reste der Sicherung weg, Inhalt bleibt, Protokoll „Zurückspielen: …" in der neuen Datenbank',
      erg && erg.kinder === 1 && erg.anw === 1 && erg.merker === 0 && erg.notiz === 1 && erg.prot.length === 1 && /^Zurückspielen: /.test(erg.prot[0]), JSON.stringify(erg) + (r.stderr || '').slice(0, 200));
    try { fs.unlinkSync(sicherung); } catch (_) {}
  }
  leer.close();

  // ── D: Quelltext-Wächter ───────────────────────────────────────────────────────────────────────
  console.log('D. Lösch-Wege im Quelltext');
  const dateien = [];
  const sammle = (dir) => { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n);
    if (['node_modules', 'public', 'tests', 'scripts', '.git', 'data', 'storage', 'backups', 'werkzeuge'].includes(n)) continue;
    if (fs.statSync(p).isDirectory()) sammle(p); else if (n.endsWith('.js')) dateien.push(p); } };
  sammle(WURZEL);
  const quelle = Object.fromEntries(dateien.map(p => [path.relative(WURZEL, p), fs.readFileSync(p, 'utf8')]));
  // Jede einzelne Stelle, die eine Tabelle mit Anhängseln hart löscht, muss in ihrer Nähe (8 Zeilen davor
  // bis 4 danach) aufräumen: nachLoeschen(db, '<tabelle>') ODER jedes Anhängsel ausdrücklich mitlöschen.
  const eltern = [...new Set(reste.ANHAENGSEL.map(a => a.auf))];
  const luecken = []; let stellen = 0;
  for (const [f, s] of Object.entries(quelle)) {
    if (f === 'reste.js' || f.startsWith('database')) continue;
    const zeilen = s.split('\n');
    zeilen.forEach((z, i) => {
      for (const p of eltern) {
        if (!new RegExp(`DELETE FROM ${p}\\b`).test(z)) continue;
        stellen++;
        const umfeld = zeilen.slice(Math.max(0, i - 8), i + 5).join('\n');
        if (new RegExp(`nachLoeschen\\(db, '${p}'(, '[a-z_]+')*\\)|nachLoeschen\\(db(, '[a-z_]+')*, '${p}'`).test(umfeld)) continue;
        const kinder = [...new Set(reste.ANHAENGSEL.filter(a => a.auf === p).map(a => a.tabelle))];
        const fehlt = kinder.filter(k => !new RegExp(`DELETE FROM ${k}\\b|'${k}'`).test(umfeld));
        if (fehlt.length) luecken.push(`${f}:${i + 1} löscht ${p}, lässt ${fehlt.join('/')} liegen`);
      }
    });
  }
  ok(`jeder Weg, der eine Tabelle mit Anhängseln hart löscht, räumt sie mit ab (${stellen} Stellen)`, stellen >= 5 && luecken.length === 0, luecken.join(' | '));

  // ── E: über die Schnittstelle ──────────────────────────────────────────────────────────────────
  console.log('E. Lösch-Wege über die Schnittstelle');
  try { fs.unlinkSync(DB); } catch (_) {}
  const lg = fs.openSync(LOG, 'w');
  const srv = spawn('node', ['server.js'], { cwd: WURZEL, env: { ...process.env, PORT: String(PORT), DB_PATH: DB }, stdio: ['ignore', lg, lg] });
  let beendet = false;
  try {
    for (let i = 0; i < 200; i++) { try { if ((await req('GET', '/health')).status === 200) break; } catch (_) {} await sleep(150); }
    let log = ''; for (let i = 0; i < 100; i++) { log = fs.readFileSync(LOG, 'utf8'); if (/admin\s+->\s+\S+/.test(log)) break; await sleep(150); }
    const tok = async (u, pw) => (await req('POST', '/api/auth/login', null, { username: u, password: pw })).body.token;
    const admin = await tok('admin', (log.match(/admin\s+->\s+(\S+)/) || [])[1]);
    const nr = (antwort, schluesselName) => { const b = antwort.body || {}; return (b[schluesselName] || b).id; };
    const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });

    // Zwei Familien mit je einem Kind und einem Elternkonto, dazu alles, was an ihnen hängt
    const fam = {}, kind = {}, eltern_ = {}, t = {};
    for (const [k, name, vorname, user] of [['a', 'Familie Geht', 'Gustav', 'geht'], ['b', 'Familie Bleibt', 'Berta', 'bleibt']]) {
      fam[k] = nr(await req('POST', '/api/familien', admin, { name }), 'familie');
      kind[k] = nr(await req('POST', '/api/kinder', admin, { familie_id: fam[k], vorname, nachname: name.split(' ')[1], geburtsdatum: '2024-02-02' }), 'kind');
      eltern_[k] = (await req('POST', '/api/users', admin, { username: user, password: 'Test1234!', name: 'Eltern ' + name, role: 'eltern', familie_id: fam[k] })).body.user.id;
      t[k] = await tok(user, 'Test1234!');
      await req('POST', `/api/familien/${fam[k]}/bezugspersonen`, admin, { name: 'Oma ' + vorname, telefon: '0000 1', abholen: true });
      await req('PUT', `/api/tag/${kind[k]}`, admin, { gebracht: '08:00', abgeholt: '14:00' });
      await req('PUT', `/api/tagesnotizen/${kind[k]}/${heute}`, admin, { essen: 'gut', text: 'Schöner Tag' });
      await req('POST', '/api/vorrat', admin, { text: 'Windeln', kind_ids: [kind[k]] });
      await req('POST', '/api/abwesenheiten', t[k], { kind_id: kind[k], art: 'urlaub', von: '2027-03-01', bis: '2027-03-05' });
      await req('POST', '/api/abholungen', t[k], { kind_id: kind[k], wer: 'Oma ' + vorname });
      await req('POST', `/api/nachrichten/${fam[k]}`, t[k], { text: 'Hallo von ' + name });
      await req('GET', `/api/nachrichten/${fam[k]}`, admin);   // gelesen-Merker des Teams
    }
    const pate = nr(await req('POST', `/api/familien/${fam.b}/bezugspersonen`, admin, { beziehung: 'Pate', konto_id: eltern_.a, abholen: true }), 'bezugsperson');
    const zweitesKind = nr(await req('POST', '/api/kinder', admin, { familie_id: fam.b, vorname: 'Ernst', geburtsdatum: '2024-03-03' }), 'kind');
    await req('PUT', `/api/tag/${zweitesKind}`, admin, { gebracht: '08:10' });
    await req('POST', '/api/vorrat', admin, { text: 'Hausschuhe', kind_ids: [zweitesKind] });
    // Termin mit Zusagen und Mitbringliste; Aushang mit Lesevermerken; Notiz mit Freigabe und Erinnerung
    const termin = nr(await req('POST', '/api/termine', admin, { titel: 'Sommerfest', datum: '2027-06-12', zusage: true }), 'termin');
    for (const k of ['a', 'b']) { await req('POST', `/api/termine/${termin}/zusage`, t[k], { antwort: 'ja', personen: 2 }); await req('POST', `/api/termine/${termin}/beitraege`, t[k], { text: 'Kuchen ' + k }); }
    const terminBleibt = nr(await req('POST', '/api/termine', admin, { titel: 'Laternenfest', datum: '2027-11-11', zusage: true }), 'termin');
    for (const k of ['a', 'b']) await req('POST', `/api/termine/${terminBleibt}/zusage`, t[k], { antwort: 'ja' });
    const aushang = nr(await req('POST', '/api/bulletin', admin, { title: 'Bitte bestätigen', bestaetigen: true }), 'entry');
    for (const k of ['a', 'b']) await req('POST', `/api/bulletin/${aushang}/bestaetigen`, t[k]);
    const aushangBleibt = nr(await req('POST', '/api/bulletin', admin, { title: 'Bleibt hängen', bestaetigen: true }), 'entry');
    for (const k of ['a', 'b']) await req('POST', `/api/bulletin/${aushangBleibt}/bestaetigen`, t[k]);
    const olaf = (await req('POST', '/api/users', admin, { username: 'olaf', password: 'Test1234!', name: 'Olaf Geht', role: 'betreuer', can_bulletin: true })).body.user.id;
    const tOlaf = await tok('olaf', 'Test1234!');
    const notiz = nr(await req('POST', '/api/notes', admin, { title: 'Für Olaf', body: 'x' }), 'note');
    await req('PUT', `/api/notes/${notiz}/shares`, admin, { shares: [{ user_id: olaf, permission: 'read' }] });
    await req('POST', `/api/notes/${notiz}/erinnerungen`, tOlaf, { datum: '2027-01-10', uhrzeit: '07:00' });
    const notizWeg = nr(await req('POST', '/api/notes', admin, { title: 'Wird gelöscht', body: 'x' }), 'note');
    await req('PUT', `/api/notes/${notizWeg}/shares`, admin, { shares: [{ user_id: olaf, permission: 'write' }] });
    await req('POST', `/api/notes/${notizWeg}/erinnerungen`, tOlaf, { datum: '2027-01-11', uhrzeit: '07:00' });
    const olafsAushang = nr(await req('POST', '/api/bulletin', tOlaf, { title: 'Von Olaf' }), 'entry');
    await req('POST', '/api/badges/bulletin', tOlaf);
    await req('PUT', '/api/push/prefs', tOlaf, { bulletin: false });
    ok('alles angelegt (zwei Familien, drei Kinder, Termine, Aushänge, Notizen, ein Teamkonto)',
      fam.a && fam.b && kind.a && kind.b && zweitesKind && termin && terminBleibt && aushang && aushangBleibt && olaf && notiz && notizWeg && olafsAushang,
      JSON.stringify({ fam, kind, zweitesKind, termin, aushang, olaf, notiz, olafsAushang }));

    // Die Lösch-Wege
    ok('Aushang löschen', (await req('DELETE', `/api/bulletin/${aushang}`, admin)).status === 200);
    ok('Notiz löschen', (await req('DELETE', `/api/notes/${notizWeg}`, admin)).status === 200);
    await req('DELETE', `/api/termine/${termin}`, admin);
    ok('Termin endgültig löschen (aus dem Papierkorb)', (await req('DELETE', `/api/papierkorb/termin/${termin}`, admin)).status === 200);
    await req('DELETE', `/api/kinder/${zweitesKind}`, admin);
    ok('ein einzelnes Kind endgültig löschen', (await req('DELETE', `/api/papierkorb/kind/${zweitesKind}`, admin)).status === 200);
    await req('DELETE', `/api/familien/${fam.a}`, admin);
    const famWeg = await req('DELETE', `/api/papierkorb/familie/${fam.a}`, admin);
    ok('eine Familie endgültig löschen — samt Kind; ihr Elternkonto bleibt als Zugang ohne Familie', famWeg.status === 200, JSON.stringify(famWeg.body));
    await req('POST', `/api/users/${olaf}/deactivate`, admin, {});
    const hart = await req('DELETE', `/api/users/${olaf}`, admin);
    ok('ein Teamkonto endgültig löschen', hart.status === 200, JSON.stringify(hart.body));

    // Server regulär beenden (speichert) — OHNE Neustart: sonst räumte der Start auf und verdeckte Lücken
    srv.kill('SIGTERM'); await new Promise(r => srv.once('exit', r)); beendet = true;
    const d = new SQL.Database(fs.readFileSync(DB));
    const ohne = (a) => eins(d, `SELECT COUNT(*) FROM ${a.tabelle} WHERE ${a.spalte} IS NOT NULL AND ${a.spalte} NOT IN (SELECT id FROM ${a.auf})`);
    const reste_ = reste.ANHAENGSEL.map(a => ({ k: `${a.tabelle}.${a.spalte}`, n: ohne(a) })).filter(x => x.n);
    ok('nirgends ein Anhängsel ohne Gegenstück', reste_.length === 0, JSON.stringify(reste_));
    ok('von Familie Geht ist nichts mehr da: Familie, Kind, Bezugspersonen',
      eins(d, 'SELECT COUNT(*) FROM familien WHERE id = ?', [fam.a]) === 0 && eins(d, 'SELECT COUNT(*) FROM kinder WHERE id = ?', [kind.a]) === 0
        && eins(d, 'SELECT COUNT(*) FROM bezugspersonen WHERE familie_id = ?', [fam.a]) === 0);
    // Alex, 15.12.2026: Die Zugänge bleiben — ohne Familie. Dieser hier ist außerdem Pate bei Familie Bleibt: Die Verbindung steht weiter.
    ok('ihr Elternkonto BLEIBT, gehört aber zu keiner Familie mehr — seine Verbindung als Pate der anderen Familie steht weiter',
      JSON.stringify(werte(d, 'SELECT familie_id FROM users WHERE id = ?', [eltern_.a])) === '[[null]]'
        && JSON.stringify(werte(d, 'SELECT familie_id, user_id FROM bezugspersonen WHERE id = ?', [pate])) === JSON.stringify([[fam.b, eltern_.a]]),
      JSON.stringify(werte(d, 'SELECT id, familie_id FROM users WHERE id = ?', [eltern_.a])));
    const amKindA = ['kind_abwesenheit', 'abholungen', 'anwesenheit', 'tagesnotizen', 'vorrat'].map(tb => [tb, eins(d, `SELECT COUNT(*) FROM ${tb} WHERE kind_id = ?`, [kind.a])]);
    ok('… und nichts, was über ihr Kind geführt wurde (Abwesenheit, Abholung, Anwesenheit, Tagesnotiz, Vorrat)', amKindA.every(x => x[1] === 0), JSON.stringify(amKindA));
    ok('… ihr Nachrichten-Faden und ihre Zusage zum Laternenfest sind weg',
      eins(d, 'SELECT COUNT(*) FROM nachrichten WHERE familie_id = ?', [fam.a]) === 0 && eins(d, 'SELECT COUNT(*) FROM termin_zusagen WHERE familie_id = ?', [fam.a]) === 0);
    const amKindB = ['kind_abwesenheit', 'abholungen', 'anwesenheit', 'tagesnotizen', 'vorrat'].map(tb => [tb, eins(d, `SELECT COUNT(*) FROM ${tb} WHERE kind_id = ?`, [kind.b])]);
    amKindB.push(['bezugspersonen', eins(d, 'SELECT COUNT(*) FROM bezugspersonen WHERE familie_id = ?', [fam.b]) - 1]);   // die Oma und der Pate
    ok('Familie Bleibt ist unberührt: Kind, Elternkonto und alles über das Kind stehen',
      eins(d, 'SELECT COUNT(*) FROM kinder WHERE id = ?', [kind.b]) === 1 && eins(d, 'SELECT COUNT(*) FROM users WHERE id = ?', [eltern_.b]) === 1 && amKindB.every(x => x[1] === 1)
        && eins(d, 'SELECT COUNT(*) FROM nachrichten WHERE familie_id = ?', [fam.b]) === 1 && eins(d, 'SELECT COUNT(*) FROM termin_zusagen WHERE familie_id = ? AND termin_id = ?', [fam.b, terminBleibt]) === 1, JSON.stringify(amKindB));
    ok('das einzeln gelöschte Geschwisterkind ist samt Anwesenheit und Vorrat weg',
      eins(d, 'SELECT COUNT(*) FROM kinder WHERE id = ?', [zweitesKind]) === 0 && eins(d, 'SELECT COUNT(*) FROM anwesenheit WHERE kind_id = ?', [zweitesKind]) === 0
        && eins(d, 'SELECT COUNT(*) FROM vorrat WHERE kind_id = ?', [zweitesKind]) === 0);
    ok('der gelöschte Termin hat Zusagen und Mitbringliste mitgenommen, der andere seine behalten',
      eins(d, 'SELECT COUNT(*) FROM termin_zusagen WHERE termin_id = ?', [termin]) === 0 && eins(d, 'SELECT COUNT(*) FROM termin_beitraege WHERE termin_id = ?', [termin]) === 0
        && eins(d, 'SELECT COUNT(*) FROM termine WHERE id = ?', [terminBleibt]) === 1);
    // Das Elternkonto der gelöschten Familie bleibt zwar — seine Bestätigung galt aber für DIESE Familie und geht mit ihr
    ok('der gelöschte Aushang hat seine Lesevermerke mitgenommen; am anderen steht nur noch der von Familie Bleibt',
      eins(d, 'SELECT COUNT(*) FROM bulletin_gelesen WHERE entry_id = ?', [aushang]) === 0
        && JSON.stringify(werte(d, 'SELECT user_id FROM bulletin_gelesen WHERE entry_id = ? AND bestaetigt_am IS NOT NULL', [aushangBleibt])) === JSON.stringify([[eltern_.b]]),
      JSON.stringify(werte(d, 'SELECT entry_id, user_id FROM bulletin_gelesen')));
    ok('die gelöschte Notiz hat Freigabe und Erinnerung mitgenommen',
      eins(d, 'SELECT COUNT(*) FROM note_shares WHERE note_id = ?', [notizWeg]) === 0 && eins(d, 'SELECT COUNT(*) FROM notiz_erinnerungen WHERE note_id = ?', [notizWeg]) === 0);
    ok('Olafs Anhängsel sind weg (Freigabe, Erinnerung, Gesehen-Merker, Meldungs-Schalter)',
      ['note_shares', 'notiz_erinnerungen', 'user_seen', 'push_prefs', 'user_sitzung'].every(tb => eins(d, `SELECT COUNT(*) FROM ${tb} WHERE user_id = ?`, [olaf]) === 0));
    ok('… sein Aushang bleibt hängen (Inhalt), die Notiz des Admins auch',
      eins(d, 'SELECT COUNT(*) FROM bulletin_entries WHERE id = ?', [olafsAushang]) === 1 && eins(d, 'SELECT COUNT(*) FROM notes WHERE id = ?', [notiz]) === 1);
    ok('kein Protokolleintrag „Datenreste aufgeräumt" — die Wege räumen selbst auf, nicht der Start',
      eins(d, "SELECT COUNT(*) FROM audit_logs WHERE action = 'reste_aufgeraeumt'") === 0, JSON.stringify(werte(d, "SELECT details FROM audit_logs WHERE action = 'reste_aufgeraeumt'")));
    d.close();
  } catch (e) {
    ok('Ablauf ohne Ausnahme', false, e && e.stack);
  } finally {
    if (!beendet) { srv.kill('SIGTERM'); await new Promise(r => { srv.once('exit', r); setTimeout(r, 3000); }); }
  }

  console.log(`\nReste beim Löschen: ${pass} bestanden, ${fail} fehlgeschlagen`);
  if (fail) { console.log('Fehlgeschlagen:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})();
