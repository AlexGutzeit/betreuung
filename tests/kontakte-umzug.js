// Umzug eines älteren Stands: Bis Dezember 2026 standen Abholberechtigte und Notfallkontakte JE KIND
// (Tabelle kind_kontakte). Jetzt gehören sie als Bezugspersonen zur FAMILIE. Dieser Test baut eine Datenbank
// im alten Zuschnitt, startet die App darauf und prüft, dass nichts verloren geht und nichts doppelt entsteht —
// auch beim zweiten Start. Dazu: die neuen Spalten der Abholmeldungen und der neue Meldungs-Schalter — und der
// Zwischenstand vom 15.12.2026, in dem „sieht Allergien" noch ein Recht war, das das Team vergab (r_gesundheit).
//   node tests/kontakte-umzug.js
const { spawnSync } = require('child_process');
const fs = require('fs'); const path = require('path');
const initSqlJs = require('sql.js');

const DB = '/tmp/kontakte-umzug.db';
const WURZEL = path.join(__dirname, '..');
let pass = 0, fail = 0; const fails = [];
const ok = (n, c, e) => c ? (pass++, console.log('  ✓ ' + n)) : (fail++, fails.push(n), console.log('  ✗ ' + n + (e ? '  → ' + e : '')));
const werte = (db, sql, p) => { const s = db.prepare(sql); if (p) s.bind(p); const z = []; while (s.step()) z.push(s.getAsObject()); s.free(); return z; };

// Wie der Server startet — in einem eigenen Prozess (init hat einen Autosave-Takt), danach speichern.
function starte() {
  const skript = `process.env.DB_PATH=${JSON.stringify(DB)};process.env.JWT_SECRET='x'.repeat(40);
    const m = require(${JSON.stringify(path.join(WURZEL, 'database', 'init'))});
    m.initDatabase().then(() => { m.saveToFile(); process.exit(0); }).catch(e => { console.error(e); process.exit(1); });`;
  return spawnSync('node', ['-e', skript], { encoding: 'utf8', timeout: 120000 });
}

(async () => {
  const SQL = await initSqlJs();
  try { fs.unlinkSync(DB); } catch (_) {}
  let lauf = starte();
  ok('frische Datenbank angelegt', lauf.status === 0 && fs.existsSync(DB), (lauf.stderr || '').slice(0, 300));

  // ── Den alten Zuschnitt herstellen ──────────────────────────────────────────────────────────
  console.log('\nAlter Stand: Kontakte je Kind, Abholmeldungen ohne Anfrage, kein Schalter „Abholen"');
  let d = new SQL.Database(fs.readFileSync(DB));
  d.run('DROP TABLE bezugspersonen');
  d.run('DROP TABLE abholungen');
  d.run(`CREATE TABLE abholungen (id INTEGER PRIMARY KEY AUTOINCREMENT, kind_id INTEGER NOT NULL, datum TEXT NOT NULL, wer TEXT NOT NULL, uhrzeit TEXT,
    kommentar TEXT DEFAULT '', created_by INTEGER, created_at TEXT, gesehen_am TEXT, gesehen_von INTEGER)`);
  d.run('ALTER TABLE push_prefs DROP COLUMN abholen');
  // … und ohne die Freigaben der Geburtstage (Dezember 2026 dazugekommen)
  d.run('ALTER TABLE kinder DROP COLUMN geburtstag_zeigen');
  d.run('ALTER TABLE kontakt_profil DROP COLUMN geburtstag');
  d.run('ALTER TABLE kontakt_profil DROP COLUMN geburtstag_zeigen');
  d.run("DELETE FROM settings WHERE key = 'abholanfrage_erinnerung_min'");
  d.run(`CREATE TABLE kind_kontakte (id INTEGER PRIMARY KEY AUTOINCREMENT, kind_id INTEGER NOT NULL, name TEXT NOT NULL, beziehung TEXT DEFAULT '', telefon TEXT DEFAULT '',
    abholberechtigt INTEGER DEFAULT 0, notfall INTEGER DEFAULT 0, notiz TEXT DEFAULT '')`);
  d.run("INSERT INTO familien (id, name) VALUES (1, 'Familie Sommer'), (2, 'Familie Winter')");
  d.run("INSERT INTO kinder (id, familie_id, vorname) VALUES (11, 1, 'Emma'), (12, 1, 'Paul'), (21, 2, 'Finn')");
  // Dieselbe Oma steht bei beiden Geschwistern — einmal mit „darf abholen", einmal mit Telefon und „Notfall"
  d.run("INSERT INTO kind_kontakte (kind_id, name, beziehung, telefon, abholberechtigt, notfall, notiz) VALUES (11, 'Oma Helga', 'Oma', '', 1, 0, '')");
  d.run("INSERT INTO kind_kontakte (kind_id, name, beziehung, telefon, abholberechtigt, notfall, notiz) VALUES (12, 'oma helga ', '', '0000 111', 0, 1, 'hat einen Kindersitz')");
  d.run("INSERT INTO kind_kontakte (kind_id, name, beziehung, abholberechtigt) VALUES (11, 'Tante Rita', 'Tante', 0)");
  d.run("INSERT INTO kind_kontakte (kind_id, name, beziehung, abholberechtigt) VALUES (21, 'Oma Helga', 'Großmutter', 1)");   // gleicher Name, andere Familie
  d.run("INSERT INTO kind_kontakte (kind_id, name) VALUES (999, 'Kontakt ohne Kind')");
  d.run("INSERT INTO kind_kontakte (kind_id, name) VALUES (11, '   ')");
  d.run("INSERT INTO abholungen (kind_id, datum, wer, uhrzeit, kommentar) VALUES (11, '2026-12-01', 'Oma Helga', '14:30', 'alt')");
  d.run("INSERT INTO push_prefs (user_id) SELECT id FROM users LIMIT 1");
  d.run("INSERT INTO kontakt_profil (user_id, zeigen, telefon) SELECT id, 1, '0000 42' FROM users LIMIT 1");
  d.run("UPDATE kinder SET geburtsdatum = '2024-03-14' WHERE id = 11");
  fs.writeFileSync(DB, Buffer.from(d.export())); d.close();

  // ── Start auf dem alten Stand ───────────────────────────────────────────────────────────────
  console.log('\nStart der App auf dem alten Stand');
  lauf = starte();
  ok('die App startet darauf ohne Fehler', lauf.status === 0, (lauf.stderr || '').slice(0, 400));
  ok('… und meldet den Umzug im Protokoll der Konsole', /3 Kontakte .* Bezugspersonen/.test(lauf.stdout || ''), (lauf.stdout || '').slice(-300));
  d = new SQL.Database(fs.readFileSync(DB));
  const tabellen = werte(d, "SELECT name FROM sqlite_master WHERE type = 'table'").map(z => z.name);
  ok('die alte Tabelle ist weg (keine zwei Listen)', !tabellen.includes('kind_kontakte') && tabellen.includes('bezugspersonen'));
  const bz = werte(d, 'SELECT familie_id, name, beziehung, telefon, notiz, abholen, notfall, user_id, gesundheit, r_kalender, r_aushang, r_melden, r_nachrichten, r_tagesnotiz FROM bezugspersonen ORDER BY familie_id, id');
  ok('drei Bezugspersonen: Oma und Tante bei Familie Sommer, die andere Oma bei Familie Winter', bz.length === 3 && bz.map(z => `${z.familie_id}:${z.name}`).join(',') === '1:Oma Helga,1:Tante Rita,2:Oma Helga', JSON.stringify(bz.map(z => [z.familie_id, z.name])));
  const oma = bz[0];
  ok('die Oma der Geschwister ist EIN Eintrag — mit allem, was an einem der beiden Kinder stand',
    oma.beziehung === 'Oma' && oma.telefon === '0000 111' && oma.notiz === 'hat einen Kindersitz' && oma.abholen === 1 && oma.notfall === 1, JSON.stringify(oma));
  ok('die Tante darf weiterhin NICHT abholen', bz[1].abholen === 0 && bz[1].notfall === 0, JSON.stringify(bz[1]));
  ok('die Oma der anderen Familie ist ein eigener Eintrag', bz[2].beziehung === 'Großmutter' && bz[2].abholen === 1 && bz[2].telefon === '');
  ok('niemand hat dadurch einen Zugang oder zusätzliche Rechte bekommen (Vorgabe: Kalender, Aushänge)',
    bz.every(z => z.user_id === null && z.r_kalender === 1 && z.r_aushang === 1 && z.r_melden === 0 && z.r_nachrichten === 0 && z.r_tagesnotiz === 0), JSON.stringify(bz));
  ok('… und für niemanden sind Allergien und Hinweise freigegeben — das können nur die Eltern', bz.every(z => z.gesundheit === 0), JSON.stringify(bz.map(z => z.gesundheit)));
  const ab = werte(d, 'SELECT * FROM abholungen');
  ok('die alte Abholmeldung steht noch — als feste Meldung, nicht als offene Anfrage',
    ab.length === 1 && ab[0].wer === 'Oma Helga' && ab[0].uhrzeit === '14:30' && ab[0].status === 'fest' && !ab[0].vom_team && ab[0].uebernommen_von === null && ab[0].erinnert_am === null, JSON.stringify(ab));
  const spalten = werte(d, 'PRAGMA table_info(push_prefs)').map(z => z.name);
  ok('der Meldungs-Schalter „Abholen" ist da — für bestehende Konten an (leer = an)', spalten.includes('abholen') && [null, 1].includes(werte(d, 'SELECT abholen FROM push_prefs')[0].abholen), spalten.join(','));
  ok('die Einstellung „Erinnerung nach … Minuten" hat ihre Vorgabe 15', (werte(d, "SELECT value FROM settings WHERE key = 'abholanfrage_erinnerung_min'")[0] || {}).value === '15');
  const kinderDanach = werte(d, 'SELECT id, geburtsdatum, geburtstag_zeigen FROM kinder ORDER BY id');
  ok('Geburtstage: Kein Kind ist nach dem Umzug freigegeben — das Geburtsdatum selbst steht noch', kinderDanach.every(z => z.geburtstag_zeigen === 0) && kinderDanach[0].geburtsdatum === '2024-03-14', JSON.stringify(kinderDanach));
  const profil = werte(d, 'SELECT zeigen, telefon, geburtstag, geburtstag_zeigen FROM kontakt_profil');
  ok('… und kein Erwachsener; was im Profil stand, ist geblieben', profil.length === 1 && profil[0].telefon === '0000 42' && profil[0].zeigen === 1 && profil[0].geburtstag === null && [0, null].includes(profil[0].geburtstag_zeigen), JSON.stringify(profil));
  ok('die Kinder und Familien sind unberührt', werte(d, 'SELECT COUNT(*) AS n FROM kinder')[0].n === 3 && werte(d, 'SELECT COUNT(*) AS n FROM familien')[0].n === 2);
  // In der Zwischenzeit trägt jemand etwas nach und ändert die Einstellung
  d.run("UPDATE bezugspersonen SET abholen = 1 WHERE name = 'Tante Rita'");
  d.run("UPDATE settings SET value = '30' WHERE key = 'abholanfrage_erinnerung_min'");
  // Der Zwischenstand vom 15.12.2026: „sieht Allergien" als Recht vom Team, Vorgabe JA — die Freigabe der Eltern gab es noch nicht
  d.run('ALTER TABLE bezugspersonen DROP COLUMN gesundheit');
  d.run('ALTER TABLE bezugspersonen ADD COLUMN r_gesundheit INTEGER DEFAULT 1');
  ok('(Probe: im Zwischenstand steht der alte Haken bei allen auf „ja")', werte(d, 'SELECT COUNT(*) AS n FROM bezugspersonen WHERE r_gesundheit = 1')[0].n === 3);
  fs.writeFileSync(DB, Buffer.from(d.export())); d.close();

  // ── Zweiter Start ───────────────────────────────────────────────────────────────────────────
  console.log('\nZweiter Start: nichts doppelt, nichts zurückgesetzt');
  lauf = starte();
  d = new SQL.Database(fs.readFileSync(DB));
  ok('startet wieder, ohne erneut umzuziehen', lauf.status === 0 && !/Bezugspersonen ihrer Familien/.test(lauf.stdout || ''), (lauf.stdout || '').slice(-200));
  ok('weiterhin drei Bezugspersonen', werte(d, 'SELECT COUNT(*) AS n FROM bezugspersonen')[0].n === 3);
  ok('was inzwischen geändert wurde, bleibt (Haken der Tante, eingestellte Minuten)',
    werte(d, "SELECT abholen FROM bezugspersonen WHERE name = 'Tante Rita'")[0].abholen === 1 && werte(d, "SELECT value FROM settings WHERE key = 'abholanfrage_erinnerung_min'")[0].value === '30');
  const bzSpalten = werte(d, 'PRAGMA table_info(bezugspersonen)').map(z => z.name);
  ok('Allergien sehen: Der alte Haken des Teams ist weg — er war keine Freigabe der Eltern', !bzSpalten.includes('r_gesundheit') && bzSpalten.includes('gesundheit'), bzSpalten.join(','));
  ok('… und wird nicht übernommen: bei allen „nein", bis die Eltern freigeben', werte(d, 'SELECT COUNT(*) AS n FROM bezugspersonen WHERE gesundheit = 0')[0].n === 3, JSON.stringify(werte(d, 'SELECT name, gesundheit FROM bezugspersonen')));
  // Jetzt geben die Eltern für die Oma frei
  d.run("UPDATE bezugspersonen SET gesundheit = 1 WHERE familie_id = 1 AND name = 'Oma Helga'");
  fs.writeFileSync(DB, Buffer.from(d.export())); d.close();

  // ── Dritter Start ───────────────────────────────────────────────────────────────────────────
  console.log('\nDritter Start: Was die Eltern freigegeben haben, bleibt');
  lauf = starte();
  d = new SQL.Database(fs.readFileSync(DB));
  ok('startet wieder', lauf.status === 0, (lauf.stderr || '').slice(0, 300));
  ok('die Freigabe der Eltern steht noch — nur für die Oma der Familie Sommer',
    JSON.stringify(werte(d, 'SELECT familie_id, name FROM bezugspersonen WHERE gesundheit = 1')) === JSON.stringify([{ familie_id: 1, name: 'Oma Helga' }]), JSON.stringify(werte(d, 'SELECT familie_id, name, gesundheit FROM bezugspersonen')));
  d.close();
  try { fs.unlinkSync(DB); } catch (_) {}

  console.log(`\nKontakte-Umzug: ${pass} bestanden, ${fail} fehlgeschlagen` + (fails.length ? `\nFehlgeschlagen: ${fails.join(' | ')}` : ''));
  process.exit(fail === 0 ? 0 : 1);
})();
