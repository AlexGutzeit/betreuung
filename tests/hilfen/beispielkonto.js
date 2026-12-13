// Ein gewöhnliches Konto für Tests, die eines brauchen.
//
// Die App legt beim ersten Start nur zwei Konten an (admin und leitung) — beide dürfen fast alles. Viele Tests
// des Unterbaus wollen aber wissen, wie es einem Konto OHNE besondere Rechte ergeht (eigenes Passwort ändern,
// Profilbild, Zwei-Faktor einrichten …). Dafür legt dieser Helfer über die Schnittstelle „max" an, eine
// Betreuerin ohne Einzelrechte, mit zufälligem Passwort.
//
//   log += await require('./hilfen/beispielkonto')(PORT, log);
//   log += await require('./hilfen/beispielkonto')(PORT, log, { username: 'mama', name: 'Maria Muster', role: 'eltern', familie: 'Familie Muster' });
//
// Mit `familie` wird vorher diese Familie angelegt — ein Elternkonto gibt es nur mit einer.
//
// `log` ist das mitgelesene Server-Protokoll (darin steht das Passwort des Administrators). Zurück kommt eine
// Zeile im selben Format, in dem der Server seine Erstkonten nennt — so findet der Test das Passwort von „max"
// auf demselben Weg wie die anderen.
'use strict';
const http = require('http');
const crypto = require('crypto');

function req(port, methode, pfad, token, body) {
  return new Promise((ja, nein) => {
    const d = body ? JSON.stringify(body) : null;
    const r = http.request({ host: 'localhost', port, path: pfad, method: methode,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(d ? { 'Content-Length': Buffer.byteLength(d) } : {}) } },
    (x) => { let s = ''; x.on('data', c => { s += c; }); x.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (_) {} ja({ status: x.statusCode, body: j }); }); });
    r.on('error', nein); if (d) r.write(d); r.end();
  });
}

module.exports = async function beispielkonto(port, log, opts = {}) {
  const adminPw = (String(log).match(/admin\s+->\s+(\S+)/) || [])[1];
  if (!adminPw) throw new Error('beispielkonto: Im Protokoll steht kein Passwort für „admin" — ist der Server frisch angelegt?');
  const an = await req(port, 'POST', '/api/auth/login', null, { username: 'admin', password: adminPw });
  if (!an.body || !an.body.token) throw new Error('beispielkonto: Anmeldung als admin gescheitert (' + an.status + ')');
  const username = opts.username || 'max';
  let felder = opts.felder || {};
  if (opts.familie) {
    const f = await req(port, 'POST', '/api/familien', an.body.token, { name: opts.familie });
    const fid = f.body && (f.body.familie || f.body).id;
    if (!fid) throw new Error('beispielkonto: Familie nicht angelegt (' + f.status + ')');
    felder = { ...felder, familie_id: fid };
  }
  const passwort = 'Mx-' + crypto.randomBytes(9).toString('base64url') + '-7a';
  const neu = await req(port, 'POST', '/api/users', an.body.token, { username, name: opts.name || 'Max Mustermann', role: opts.role || 'betreuer', password: passwort, ...felder });
  if (neu.status !== 201) throw new Error('beispielkonto: Konto nicht angelegt (' + neu.status + ' ' + JSON.stringify(neu.body) + ')');
  return `\n  ${username.padEnd(12)} -> ${passwort}\n`;
};
