// Unterbau für API-Tests im selben Prozess.
//
//   const t = await require('./hilfen/app')('familien');
//   const r = await t.req('POST', '/api/familien', t.leitung, { name: 'Familie Sommer' });
//   t.ok('Familie angelegt', r.status === 201, r.status);
//   await t.ende();
//
// Was er tut:
//   * eigene, leere Datenbank unter /tmp (wird am Ende gelöscht), eigener freier Port;
//   * lädt die ECHTE App (server.js) — also genau die Routen und Schranken des Betriebs;
//   * ersetzt den Push-Versand durch ein Protokoll: `t.gemeldet()` sagt, WER seit dem letzten Aufruf eine
//     Meldung bekommen hat (Benutzernamen) und was darin stand — ohne dass ein Push-Dienst nötig wäre;
//   * `t.db()` gibt die Datenbank direkt — für Vorbereitungen, die keine Route hat (Zeit zurückdrehen).
//
// MUSS als Erstes geladen werden: Schlüssel und Datenbankpfad stehen in der Umgebung, bevor die App sie liest.
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');

module.exports = async function testlauf(name) {
  const dbPfad = path.join(os.tmpdir(), `betreuung-test-${name}-${process.pid}.db`);
  try { fs.unlinkSync(dbPfad); } catch (_) {}
  process.env.JWT_SECRET = 'test-secret-mindestens-32-zeichen-lang';
  process.env.DB_PATH = dbPfad;
  process.env.TWOFA_AUS = process.env.TWOFA_AUS || '';
  process.env.BACKUP_OUT = os.tmpdir();

  // Push abfangen, BEVOR push.js geladen wird. Das Schlüsselpaar gilt nur für diesen Lauf.
  const webpush = require('web-push');
  const k = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC = k.publicKey; process.env.VAPID_PRIVATE = k.privateKey; process.env.VAPID_SUBJECT = 'mailto:test@example.org';
  let gesendet = [];
  webpush.sendNotification = (sub, payload, opts) => {
    gesendet.push({ an: sub.endpoint.replace('sub://', ''), ...JSON.parse(payload), dringend: !!(opts && opts.urgency === 'high') });
    return Promise.resolve({ statusCode: 201 });
  };

  // Die Erst-Passwörter stehen sonst im Testprotokoll — sie interessieren hier niemanden.
  const echtesLog = console.log;
  console.log = () => {};
  const { initDatabase, getDb } = require('../../database/init');
  await initDatabase();
  console.log = echtesLog;
  const { app } = require('../../server');
  const server = await new Promise((fertig) => { const s = app.listen(0, '127.0.0.1', () => fertig(s)); });
  const port = server.address().port;
  const bcrypt = require('bcryptjs');
  const PASSWORT = 'Test-1234!';

  let bestanden = 0, gescheitert = 0; const fehler = [];
  const t = {
    port, PASSWORT,
    db: getDb,
    ok(text, bedingung, detail) {
      if (bedingung) { bestanden++; console.log('  ✓ ' + text); }
      else { gescheitert++; fehler.push(text); console.log('  ✗ ' + text + (detail !== undefined ? '  → ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
    },
    abschnitt(text) { console.log('\n' + text); },
    req(methode, pfad, token, body, roh) {
      return new Promise((fertig, fehlschlag) => {
        const daten = body ? JSON.stringify(body) : null;
        const r = http.request({ host: '127.0.0.1', port, path: pfad, method: methode, headers: {
          'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(daten ? { 'Content-Length': Buffer.byteLength(daten) } : {}) } }, (antwort) => {
          const teile = []; antwort.on('data', d => teile.push(d));
          antwort.on('end', () => {
            const puffer = Buffer.concat(teile);
            let json = null; try { json = JSON.parse(puffer.toString('utf8')); } catch (_) {}
            fertig({ status: antwort.statusCode, body: json, headers: antwort.headers, ...(roh ? { puffer } : {}) });
          });
        });
        r.on('error', fehlschlag); if (daten) r.write(daten); r.end();
      });
    },
    async login(username, passwort) {
      const r = await t.req('POST', '/api/auth/login', null, { username, password: passwort || PASSWORT });
      if (r.status !== 200 || !r.body.token) throw new Error(`Anmeldung ${username} fehlgeschlagen: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body.token;
    },
    /** Ein Gerät für Push anmelden — der „Endpunkt" trägt den Benutzernamen, daran erkennt gemeldet() den Empfänger. */
    geraet(userId, username) {
      getDb().prepare('INSERT OR REPLACE INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)').run(userId, 'sub://' + username, 'p', 'a');
    },
    /** Konto über die echte Route anlegen (als Leitung, Admin-Konten als Admin), Gerät anmelden, anmelden. */
    async konto(felder) {
      const f = { name: felder.username, role: 'betreuer', password: PASSWORT, ...felder };
      const r = await t.req('POST', '/api/users', f.role === 'admin' ? t.admin : t.leitung, f);
      if (r.status !== 201) throw new Error(`Konto ${f.username} nicht angelegt: ${r.status} ${JSON.stringify(r.body)}`);
      t.geraet(r.body.user.id, f.username);
      return { id: r.body.user.id, username: f.username, token: await t.login(f.username), name: f.name };
    },
    /** Familie mit Kindern und Elternkonten in einem Zug: { id, kinder: [{id,…}], eltern: [{id, token,…}] } */
    async familie(familienName, kinder, eltern) {
      const f = (await t.req('POST', '/api/familien', t.leitung, { name: familienName })).body.familie;
      const aus = { id: f.id, name: familienName, kinder: [], eltern: [] };
      for (const k of kinder || []) {
        const r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: f.id, ...(typeof k === 'string' ? { vorname: k } : k) });
        if (r.status !== 201) throw new Error(`Kind nicht angelegt: ${r.status} ${JSON.stringify(r.body)}`);
        aus.kinder.push(r.body.kind);
      }
      for (const e of eltern || []) aus.eltern.push(await t.konto({ role: 'eltern', familie_id: f.id, ...(typeof e === 'string' ? { username: e } : e) }));
      return aus;
    },
    /** Wer hat seit dem letzten Aufruf eine Meldung bekommen? Sortierte Benutzernamen, jeder einmal. */
    async gemeldet() {
      await new Promise(r => setTimeout(r, 60));   // der Versand läuft NACH der Antwort
      const aus = { an: [...new Set(gesendet.map(g => g.an))].sort(), meldungen: gesendet };
      gesendet = [];
      return aus;
    },
    /** Kurzform für Prüfungen: Hat genau diese Gruppe eine Meldung bekommen? */
    async meldungAn(text, erwartet) {
      const g = await t.gemeldet();
      const soll = [...erwartet].sort();
      t.ok(`${text} → [${soll.join(', ') || 'niemand'}]`, JSON.stringify(g.an) === JSON.stringify(soll), `bekommen: [${g.an.join(', ')}]`);
      return g;
    },
    async ende() {
      await new Promise(r => server.close(r));
      try { fs.unlinkSync(dbPfad); } catch (_) {}
      console.log(`\n${name}: ${bestanden} bestanden, ${gescheitert} fehlgeschlagen` + (fehler.length ? `\nFehlgeschlagen: ${fehler.join(' | ')}` : ''));
      process.exit(gescheitert === 0 ? 0 : 1);   // der Autosave-Takt der Datenbank hielte den Prozess sonst offen
    },
  };

  // Die beiden Erstkonten bekommen ein bekanntes Passwort und je ein Gerät
  const db = getDb();
  db.prepare('UPDATE users SET password_hash = ?, passwort_selbst = 1').run(bcrypt.hashSync(PASSWORT, 4));
  for (const u of db.prepare('SELECT id, username FROM users').all()) t.geraet(u.id, u.username);
  t.admin = await t.login('admin');
  t.leitung = await t.login('leitung');
  // Ein Programmfehler im Test soll als Fehlschlag enden, nicht als hängender Prozess
  process.on('unhandledRejection', (e) => { console.error('Unbehandelter Fehler im Test:', e); process.exit(1); });
  return t;
};
