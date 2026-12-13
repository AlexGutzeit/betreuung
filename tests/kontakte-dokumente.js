// Kontaktliste (wer sieht wen und was), Profilbilder (wessen Gesicht Eltern sehen) und Dokumentenablage (welche Äste Eltern sehen).
//   node tests/kontakte-dokumente.js
(async () => {
  const t = await require('./hilfen/app')('kontakte-dokumente');
  const http = require('http'); const fs = require('fs'); const path = require('path');
  const bea = await t.konto({ username: 'bea', name: 'Bea Betreuerin', role: 'betreuer', can_upload: true });
  const sommer = await t.familie('Familie Sommer', ['Emma', 'Paul'], [{ username: 'mama.sommer', name: 'Maria Sommer' }, { username: 'papa.sommer', name: 'Peter Sommer' }]);
  const winter = await t.familie('Familie Winter', ['Finn'], [{ username: 'mama.winter', name: 'Wilma Winter' }]);
  const [mama, papa] = sommer.eltern, wilma = winter.eltern[0];
  const profil = (token, body) => t.req('PUT', '/api/kontakte/mein-profil', token, body);
  const liste = async (token) => (await t.req('GET', '/api/kontakte', token)).body;

  t.abschnitt('Kontaktliste: das Team steht immer darin, Eltern nur mit Haken');
  let l = await liste(mama.token);
  t.ok('Eltern sehen das Team (ohne Admin-Konto)', l.team.length === 2 && !l.team.some(k => k.role === 'admin'), l.team.map(k => k.name));
  t.ok('von den Eltern anfangs nur die eigene Familie', l.eltern.length === 2 && l.eltern.every(k => k.familie === 'Familie Sommer'), l.eltern.map(k => k.name));
  l = await liste(bea.token);
  t.ok('das Team sieht alle Eltern, mit Familie und Kindern', l.eltern.length === 3 && l.eltern.find(k => k.name === 'Wilma Winter').kinder[0] === 'Finn');

  let r = await profil(wilma.token, { zeigen: true, telefon: '0171 1111111', telefon_zeigen: false, email: 'wilma@example.org', email_zeigen: true, info: 'Fahrgemeinschaft gesucht' });
  t.ok('Familie Winter trägt sich ein', r.status === 200 && r.body.zeigen === true);
  l = await liste(mama.token);
  const w = l.eltern.find(k => k.name === 'Wilma Winter');
  t.ok('jetzt steht sie für andere Familien drin — mit Kind und Infotext', !!w && w.kinder[0] === 'Finn' && w.info === 'Fahrgemeinschaft gesucht', w);
  t.ok('E-Mail freigegeben → sichtbar; Telefon ohne Haken → NICHT sichtbar', w.email === 'wilma@example.org' && w.telefon === null, w);
  l = await liste(bea.token);
  t.ok('das Team sieht ihre Telefonnummer trotzdem', l.eltern.find(k => k.name === 'Wilma Winter').telefon === '0171 1111111');
  await profil(wilma.token, { zeigen: false, telefon: '0171 1111111', email: 'wilma@example.org', email_zeigen: true });
  l = await liste(mama.token);
  t.ok('Haken wieder raus → für andere Familien verschwunden', !l.eltern.some(k => k.name === 'Wilma Winter'));

  await profil(bea.token, { telefon: '0171 2222222', telefon_zeigen: false, zeigen: true });
  l = await liste(mama.token);
  t.ok('Teammitglied ohne Haken: Eltern sehen die Nummer nicht', l.team.find(k => k.name === 'Bea Betreuerin').telefon === null);
  l = await liste(t.leitung);
  t.ok('… das Team untereinander schon', l.team.find(k => k.name === 'Bea Betreuerin').telefon === '0171 2222222');
  t.ok('„in der Liste zeigen" wird beim Team nicht gespeichert (steht ohnehin drin)', t.db().prepare('SELECT zeigen FROM kontakt_profil WHERE user_id = ?').get(bea.id).zeigen === 0);
  await profil(bea.token, { telefon: '0171 2222222', telefon_zeigen: true });
  l = await liste(mama.token);
  t.ok('mit Haken sehen Eltern sie', l.team.find(k => k.name === 'Bea Betreuerin').telefon === '0171 2222222');

  for (const [name, body] of [['Telefon mit Buchstaben', { telefon: 'ruf mich an' }], ['E-Mail ohne @', { email: 'keine-adresse' }], ['Infotext zu lang', { info: 'x'.repeat(1001) }]]) {
    r = await profil(mama.token, body);
    t.ok(`${name} → 400`, r.status === 400);
  }
  r = await profil(mama.token, { telefon: '', telefon_zeigen: true });
  t.ok('Haken ohne Inhalt wird nicht gespeichert', r.body.telefon_zeigen === false);
  const audit = t.db().prepare("SELECT details FROM audit_logs WHERE action = 'kontakt_profil' AND user_id = ? ORDER BY id DESC LIMIT 1").get(wilma.id);
  t.ok('Protokoll: was sichtbar ist — nicht Nummer oder Adresse', /E-Mail: freigegeben/.test(audit.details) && !/0171|example\.org/.test(audit.details), audit.details);

  t.abschnitt('vCard');
  r = await t.req('GET', `/api/kontakte/${bea.id}/vcard`, mama.token, null, true);
  t.ok('Teammitglied mit freigegebener Nummer → vCard', r.status === 200 && /BEGIN:VCARD/.test(r.puffer.toString()) && /0171 2222222/.test(r.puffer.toString()));
  r = await t.req('GET', `/api/kontakte/${wilma.id}/vcard`, mama.token, null, true);
  t.ok('Eltern, die nicht in der Liste stehen → 404', r.status === 404);
  r = await t.req('GET', `/api/kontakte/${wilma.id}/vcard`, bea.token, null, true);
  t.ok('für das Team gibt es die Karte — mit dem Kind als Notiz', r.status === 200 && /Eltern von Finn/.test(r.puffer.toString()));

  // ── Dokumente ───────────────────────────────────────────────────────────────────────────────
  // Hochladen als multipart/form-data, wie es der Browser tut
  function hochladen(token, ordnerId, name, inhalt) {
    return new Promise((fertig, fehlschlag) => {
      const grenze = '----test' + Date.now();
      const kopf = (feld, extra) => `--${grenze}\r\nContent-Disposition: form-data; name="${feld}"${extra || ''}\r\n\r\n`;
      const koerper = Buffer.concat([
        Buffer.from(ordnerId ? kopf('folder_id') + ordnerId + '\r\n' : ''),
        Buffer.from(kopf('file', `; filename="${name}"\r\nContent-Type: text/plain`).replace('\r\n\r\n', '\r\n\r\n')), Buffer.from(inhalt), Buffer.from(`\r\n--${grenze}--\r\n`)]);
      const anfrage = http.request({ host: '127.0.0.1', port: t.port, path: '/api/documents/upload', method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'multipart/form-data; boundary=' + grenze, 'Content-Length': koerper.length } }, (antwort) => {
        let s = ''; antwort.on('data', d => s += d); antwort.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (_) {} fertig({ status: antwort.statusCode, body: j }); });
      });
      anfrage.on('error', fehlschlag); anfrage.write(koerper); anfrage.end();
    });
  }
  const angelegt = [];   // Dateien dieses Laufs — am Ende von der Platte nehmen

  t.abschnitt('Dokumente: Eltern sehen nur freigegebene Äste');
  r = await t.req('POST', '/api/documents/folders', bea.token, { name: 'Verträge' });
  const intern = r.body.folder;
  t.ok('Betreuerin mit Recht legt Ordner an (nicht freigegeben)', r.status === 201 && intern.fuer_eltern === 0);
  r = await t.req('POST', '/api/documents/folders', bea.token, { name: 'Für Eltern', fuer_eltern: true });
  const offen = r.body.folder;
  t.ok('… und einen freigegebenen', offen.fuer_eltern === 1);
  r = await t.req('POST', '/api/documents/folders', bea.token, { name: 'Speisepläne', parent_id: offen.id, fuer_eltern: false });
  const unter = r.body.folder;
  r = await t.req('POST', '/api/documents/folders', bea.token, { name: 'Tief', parent_id: intern.id, fuer_eltern: true });
  const tief = r.body.folder;
  t.ok('in einem Unterordner hat der Haken keine Wirkung (wird nicht gesetzt)', tief.fuer_eltern === 0);
  r = await hochladen(bea.token, unter.id, 'speiseplan-kw51.txt', 'Montag: Nudeln');
  t.ok('Hochladen in den freigegebenen Ast → 201', r.status === 201, r.body);
  const dokOffen = r.body.document; angelegt.push(dokOffen.id);
  r = await hochladen(bea.token, intern.id, 'vertrag-winter.txt', 'vertraulich');
  const dokIntern = r.body.document; angelegt.push(dokIntern.id);
  r = await hochladen(bea.token, null, 'lose-datei.txt', 'oberste Ebene');
  const dokLose = r.body.document; angelegt.push(dokLose.id);
  r = await hochladen(mama.token, offen.id, 'von-eltern.txt', 'x');
  t.ok('Eltern laden nichts hoch → 403', r.status === 403);

  r = await t.req('GET', '/api/documents', mama.token);
  t.ok('oberste Ebene für Eltern: nur der freigegebene Ordner, keine losen Dateien, keine Speicherangaben',
    r.body.folders.length === 1 && r.body.folders[0].name === 'Für Eltern' && r.body.documents.length === 0 && r.body.storage === undefined, r.body);
  r = await t.req('GET', `/api/documents?folder_id=${unter.id}`, mama.token);
  t.ok('Unterordner des freigegebenen Astes: sichtbar, mit Dokument', r.status === 200 && r.body.documents.length === 1 && r.body.documents[0].original_name === 'speiseplan-kw51.txt');
  r = await t.req('GET', `/api/documents?folder_id=${intern.id}`, mama.token);
  t.ok('nicht freigegebener Ordner → 404', r.status === 404);
  r = await t.req('GET', `/api/documents?folder_id=${tief.id}`, mama.token);
  t.ok('… auch sein Unterordner → 404', r.status === 404);
  r = await t.req('GET', `/api/documents/${dokOffen.id}/download`, mama.token, null, true);
  t.ok('freigegebenes Dokument herunterladen → 200 mit Inhalt', r.status === 200 && r.puffer.toString() === 'Montag: Nudeln');
  for (const [name, id] of [['internes', dokIntern.id], ['loses', dokLose.id]]) {
    r = await t.req('GET', `/api/documents/${id}/download`, mama.token, null, true);
    t.ok(`${name} Dokument per Nummer herunterladen → 404`, r.status === 404);
  }
  r = await t.req('GET', '/api/documents', bea.token);
  t.ok('das Team sieht alles, mit Speicherangabe', r.body.folders.length === 2 && r.body.documents.length === 1 && !!r.body.storage);

  t.abschnitt('Freigabe ändern');
  r = await t.req('PUT', `/api/documents/folders/${offen.id}`, bea.token, { name: 'Für Eltern', fuer_eltern: false });
  t.ok('Freigabe zurücknehmen', r.status === 200 && r.body.folder.fuer_eltern === 0);
  r = await t.req('GET', `/api/documents/${dokOffen.id}/download`, mama.token, null, true);
  t.ok('sofort ist auch das Dokument darin nicht mehr zu haben (404)', r.status === 404);
  t.ok('jede Freigabe-Änderung steht im Protokoll', t.db().prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'ordner_freigabe'").get().n === 2);
  await t.req('PUT', `/api/documents/folders/${offen.id}`, bea.token, { name: 'Für Eltern', fuer_eltern: true });
  r = await t.req('PUT', `/api/documents/folders/${offen.id}/move`, bea.token, { parent_id: intern.id });
  t.ok('freigegebenen Ordner in einen internen schieben', r.status === 200);
  r = await t.req('GET', `/api/documents/${dokOffen.id}/download`, mama.token, null, true);
  t.ok('… dann gilt die Regel des neuen Astes: nicht mehr sichtbar', r.status === 404);
  await t.req('PUT', `/api/documents/folders/${offen.id}/move`, bea.token, { parent_id: null });
  r = await t.req('GET', '/api/documents', mama.token);
  t.ok('zurück in die oberste Ebene: der alte Haken lebt NICHT wieder auf', r.body.folders.length === 0, r.body.folders);

  // Aufräumen: die hochgeladenen Dateien liegen im echten storage/-Ordner des Projekts
  for (const id of angelegt) await t.req('DELETE', `/api/documents/${id}`, t.leitung);
  const rest = fs.readdirSync(path.join(__dirname, '..', 'storage', 'documents')).filter(f => angelegt.includes(f));
  t.ok('Testdateien wieder von der Platte', rest.length === 0 && t.db().prepare('SELECT COUNT(*) AS n FROM documents').get().n === 0);

  t.abschnitt('Profilbilder: Eltern sehen die Gesichter anderer Eltern nur mit deren Haken');
  // Bilder direkt ablegen (Eintrag + Datei) — das Hochladen selbst prüft avatar-api.js
  const bilder = path.join(__dirname, '..', 'storage', 'avatare');
  fs.mkdirSync(bilder, { recursive: true });
  const bildDateien = [];
  for (const u of [wilma, papa, bea]) {
    t.db().prepare("INSERT OR REPLACE INTO user_avatars (user_id, updated_at) VALUES (?, '2026-12-01 10:00:00')").run(u.id);
    const datei = path.join(bilder, `${u.id}.webp`);
    if (!fs.existsSync(datei)) { fs.writeFileSync(datei, 'kein echtes Bild, nur für den Test'); bildDateien.push(datei); }
  }
  const bild = async (token, id) => (await t.req('GET', `/api/avatare/${id}`, token, null, true)).status;
  const stand = async (token) => Object.keys((await t.req('GET', '/api/avatare', token)).body.stand).map(Number).sort((x, y) => x - y);
  await profil(wilma.token, { zeigen: false });
  t.ok('Mutter Sommer: Bild des eigenen Partners und der Betreuerin ja', await bild(mama.token, papa.id) === 200 && await bild(mama.token, bea.id) === 200);
  t.ok('… das der Mutter Winter NICHT (sie zeigt sich den anderen Familien nicht) — 404, wie „hat kein Bild"', await bild(mama.token, wilma.id) === 404);
  t.ok('… und die Übersicht nennt sie auch nicht', JSON.stringify(await stand(mama.token)) === JSON.stringify([bea.id, papa.id].sort((x, y) => x - y)), await stand(mama.token));
  t.ok('Mutter Winter sieht ihr eigenes Bild', await bild(wilma.token, wilma.id) === 200 && (await stand(wilma.token)).includes(wilma.id));
  t.ok('das Team sieht alle drei', await bild(bea.token, wilma.id) === 200 && await bild(t.leitung, papa.id) === 200 && (await stand(bea.token)).length === 3);
  await profil(wilma.token, { zeigen: true });
  t.ok('setzt Mutter Winter den Haken „in der Kontaktliste zeigen", sehen die anderen Eltern auch ihr Bild',
    await bild(mama.token, wilma.id) === 200 && (await stand(mama.token)).includes(wilma.id));
  await profil(wilma.token, { zeigen: false });
  t.ok('Haken wieder raus → wieder verborgen', await bild(mama.token, wilma.id) === 404);
  t.ok('ohne Anmeldung gibt es kein Bild', await bild(null, bea.id) === 401);
  for (const datei of bildDateien) { try { fs.unlinkSync(datei); } catch (_) {} }

  await t.ende();
})();
