// DIE zentrale Probe der Rechte: Was kommt bei Eltern an — und was bei jemandem ohne Anmeldung?
//   node tests/rechte-eltern.js
//
// Zwei Familien mit je eigenen, unverwechselbaren Inhalten („GEHEIM-WINTER" …). Dann wird als Mutter der
// Familie Sommer JEDE lesende Adresse der App abgefragt und im Antworttext nach den Inhalten der anderen
// Familie und nach Team-Internem gesucht. Das prüft nicht, was die Oberfläche zeigt, sondern was den Server
// verlässt — eine vergessene Schranke in einer einzelnen Route fällt hier auf, auch in einer künftigen.
(async () => {
  const t = await require('./hilfen/app')('rechte-eltern');
  const b = require('../betreuung');
  const { berlinHeute } = require('../zeit');
  const heute = berlinHeute();

  // ── Aufbau ──────────────────────────────────────────────────────────────────────────────────
  const bea = await t.konto({ username: 'bea', name: 'Bea Betreuerin', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', [{ vorname: 'Emma', allergien: 'EIGEN-ALLERGIE' }], [{ username: 'mama.sommer', name: 'Maria Sommer' }]);
  const winter = await t.familie('Familie Winter', [{ vorname: 'Finn-GEHEIM', nachname: 'Winter', geburtsdatum: '2024-05-05', allergien: 'GEHEIM-ALLERGIE', hinweise: 'GEHEIM-HINWEIS', arzt: 'GEHEIM-ARZT' }],
    [{ username: 'wilma.geheim', name: 'Wilma GEHEIM-NAME' }]);
  const mama = sommer.eltern[0], wilma = winter.eltern[0], finn = winter.kinder[0], emma = sommer.kinder[0];
  const geheimOma = (await t.req('POST', `/api/familien/${winter.id}/bezugspersonen`, t.leitung, { name: 'GEHEIM-OMA', telefon: '0171 9999999', notiz: 'GEHEIM-NOTIZ', abholen: true })).body.bezugsperson;
  await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'EIGEN-OMA', beziehung: 'Oma', abholen: true });
  await t.req('POST', '/api/abwesenheiten', wilma.token, { kind_id: finn.id, art: 'krank', von: heute, bis: b.tagPlus(heute, 3), kommentar: 'GEHEIM-KRANK' });
  const fremdeAbholung = (await t.req('POST', '/api/abholungen', wilma.token, { kind_id: finn.id, wer: 'GEHEIM-ABHOLER' })).body.id;
  await t.req('PUT', `/api/tag/${finn.id}`, t.leitung, { gebracht: '07:11', notiz: 'GEHEIM-TAG' });
  await t.req('PUT', `/api/tagesnotizen/${finn.id}/${heute}`, t.leitung, { text: 'GEHEIM-TAGESNOTIZ' });
  await t.req('POST', '/api/vorrat', t.leitung, { kind_id: finn.id, text: 'GEHEIM-VORRAT' });
  await t.req('POST', `/api/nachrichten/${winter.id}`, wilma.token, { text: 'GEHEIM-NACHRICHT' });
  await t.req('POST', '/api/bulletin', t.leitung, { title: 'INTERN-AUSHANG', nur_team: true });
  await t.req('POST', '/api/bulletin', t.leitung, { title: 'Für alle', text: 'öffentlich' });
  await t.req('POST', '/api/termine', t.leitung, { titel: 'INTERN-TERMIN', datum: b.tagPlus(heute, 2), nur_team: true });
  const fest = (await t.req('POST', '/api/termine', t.leitung, { titel: 'Fest', datum: b.tagPlus(heute, 5), zusage: true })).body.termin;
  await t.req('POST', `/api/termine/${fest.id}/zusage`, wilma.token, { antwort: 'ja', personen: 7, kommentar: 'GEHEIM-ZUSAGE' });
  await t.req('POST', `/api/termine/${fest.id}/beitraege`, wilma.token, { text: 'Salat der Winters' });
  await t.req('POST', '/api/notes', t.leitung, { title: 'INTERN-NOTIZ', body: 'INTERN-NOTIZTEXT' });
  await t.req('PUT', '/api/kontakte/mein-profil', wilma.token, { telefon: '0171 8888888', email: 'geheim@example.org', info: 'GEHEIM-INFO', zeigen: false });
  await t.req('PUT', '/api/kontakte/mein-profil', bea.token, { telefon: '0171 7777777', telefon_zeigen: false });
  // Bewusst KEIN Ort für das Wetter: Die Wetter-Route fragte sonst fremde Dienste — ein Test bleibt offline.
  await t.req('PUT', '/api/settings', t.leitung, { legal_impressum: 'Impressum' });
  const ordnerIntern = (await t.req('POST', '/api/documents/folders', t.leitung, { name: 'INTERN-ORDNER' })).body.folder;
  const ordnerOffen = (await t.req('POST', '/api/documents/folders', t.leitung, { name: 'Für Eltern', fuer_eltern: true })).body.folder;
  // Eine ECHTE Datei: Sonst käme beim Herunterladen ohnehin 404 („Datei nicht gefunden") — und die Probe
  // bliebe grün, auch wenn die Schranke fehlte (bei der Gegenprobe am 13.12.2026 genau so aufgefallen).
  const fs = require('fs'), path = require('path');
  const ablage = path.join(__dirname, '..', 'storage', 'documents');
  fs.mkdirSync(ablage, { recursive: true });
  const dateiIntern = `test-rechte-${process.pid}.txt`;
  fs.writeFileSync(path.join(ablage, dateiIntern), 'INTERN-DATEIINHALT');
  process.on('exit', () => { try { fs.unlinkSync(path.join(ablage, dateiIntern)); } catch (_) {} });
  t.db().prepare("INSERT INTO documents (folder_id, original_name, stored_name, mime, size, title) VALUES (?, 'INTERN-DATEI.txt', ?, 'text/plain', 18, 'INTERN-DOKUMENT')").run(ordnerIntern.id, dateiIntern);
  const dokIntern = t.db().prepare("SELECT id FROM documents WHERE title = 'INTERN-DOKUMENT'").get().id;
  await t.gemeldet();

  const VERBOTEN = /GEHEIM|INTERN|0171 9999999|0171 8888888|0171 7777777|geheim@example\.org|wilma\.geheim|Salat der Winters.*Familie Winter/;

  // ── 1. Was Eltern lesen können ──────────────────────────────────────────────────────────────
  t.abschnitt('Als Mutter der Familie Sommer: jede lesende Adresse — nichts von Familie Winter, nichts Internes');
  const monat = heute.slice(0, 7);
  const LESEN = ['/api/start', '/api/kinder', `/api/kinder/${emma.id}`, '/api/abwesenheiten', `/api/abwesenheiten?von=2020-01-01&bis=2099-01-01`, '/api/abholungen',
    '/api/tagesnotizen', `/api/tagesnotizen?kind_id=${finn.id}`, '/api/vorrat', '/api/nachrichten', `/api/nachrichten/${sommer.id}`, '/api/bulletin',
    '/api/termine', `/api/termine?von=2020-01-01&bis=2021-12-31`, `/api/termine/${fest.id}`, '/api/badges', '/api/kontakte', '/api/kontakte/mein-profil',
    '/api/documents', `/api/documents?folder_id=${ordnerOffen.id}`, `/api/nachweis?kind_id=${emma.id}&monat=${monat}`, '/api/settings/betrieb', '/api/settings/weather',
    '/api/auth/me', '/api/users/meine-stammdaten', '/api/users/meine-daten', '/api/push/prefs', '/api/avatare', '/api/legal', `/api/familien/${sommer.id}/bezugspersonen`];
  for (const pfad of LESEN) {
    const r = await t.req('GET', pfad, mama.token, null, true);
    const text = r.puffer.toString('utf8');
    const fund = VERBOTEN.exec(text);
    t.ok(`${pfad} → ${r.status}, sauber`, r.status === 200 && !fund, r.status !== 200 ? `Status ${r.status}` : `enthält „${fund && fund[0]}"`);
  }
  let r = await t.req('GET', '/api/start', mama.token);
  t.ok('Gegenprobe: Die Startseite der Mutter enthält ihr EIGENES Kind', JSON.stringify(r.body).includes('Emma'));
  r = await t.req('GET', '/api/kinder', mama.token, null, true);
  t.ok('Gegenprobe: … und dessen Allergie', r.puffer.toString().includes('EIGEN-ALLERGIE'));
  t.ok('Gegenprobe: … und die eigene Bezugsperson', r.puffer.toString().includes('EIGEN-OMA'));
  r = await t.req('GET', '/api/kinder', t.leitung, null, true);
  t.ok('Gegenprobe: Der Suchbegriff taugt — beim Team steht das Geheime drin', VERBOTEN.test(r.puffer.toString()));

  // ── 2. Was Eltern gar nicht erreichen ───────────────────────────────────────────────────────
  t.abschnitt('Adressen, die Eltern verschlossen sind (403 oder 404)');
  const ZU = [
    ['GET', '/api/tag'], ['GET', `/api/tag?datum=${heute}`], ['PUT', `/api/tag/${emma.id}`], ['GET', '/api/familien'], ['POST', '/api/familien'],
    ['PUT', `/api/familien/${sommer.id}`], ['DELETE', `/api/familien/${sommer.id}`], ['POST', '/api/kinder'], ['DELETE', `/api/kinder/${emma.id}`],
    ['GET', `/api/kinder/${finn.id}`], ['PUT', `/api/kinder/${finn.id}`], ['GET', `/api/familien/${winter.id}/bezugspersonen`], ['POST', `/api/familien/${winter.id}/bezugspersonen`],
    ['PUT', `/api/familien/bezugspersonen/${geheimOma.id}`], ['DELETE', `/api/familien/bezugspersonen/${geheimOma.id}`],
    ['POST', '/api/abholungen/anfrage', { kind_id: finn.id }], ['POST', `/api/abholungen/${fremdeAbholung}/uebernehmen`], ['POST', `/api/abholungen/${fremdeAbholung}/freigeben`],
    ['DELETE', `/api/abholungen/${fremdeAbholung}`],
    ['GET', '/api/users'], ['GET', '/api/users/list'], ['POST', '/api/users'], ['PUT', `/api/users/${mama.id}`], ['POST', `/api/users/${mama.id}/reset-password`],
    ['POST', `/api/users/${wilma.id}/deactivate`], ['DELETE', `/api/users/${wilma.id}`],
    ['GET', '/api/settings'], ['PUT', '/api/settings'], ['GET', '/api/audit'], ['GET', '/api/audit/export'], ['GET', '/api/backup/download'], ['GET', '/api/backup/empfaenger'],
    ['GET', '/api/papierkorb'], ['POST', `/api/papierkorb/kind/${finn.id}/wiederherstellen`], ['DELETE', `/api/papierkorb/kind/${finn.id}`],
    ['GET', '/api/notes'], ['POST', '/api/notes'], ['GET', '/api/notes/offers'], ['GET', '/api/notes/1/shares'], ['GET', '/api/notes/1/export/pdf'], ['GET', '/api/notes/1/gaeste'],
    ['POST', '/api/bulletin'], ['PUT', '/api/bulletin/1'], ['DELETE', '/api/bulletin/1'],
    ['POST', '/api/termine'], ['PUT', `/api/termine/${fest.id}`], ['DELETE', `/api/termine/${fest.id}`],
    ['POST', '/api/vorrat'], ['POST', '/api/abwesenheiten/gesehen'], ['PUT', `/api/tagesnotizen/${emma.id}/${heute}`],
    ['GET', `/api/nachrichten/${winter.id}`], ['POST', `/api/nachrichten/${winter.id}`], ['GET', `/api/nachweis?kind_id=${finn.id}&monat=${monat}`],
    ['GET', `/api/nachweis/pdf?kind_id=${finn.id}&monat=${monat}`],
    ['GET', `/api/documents?folder_id=${ordnerIntern.id}`], ['GET', `/api/documents/${dokIntern}/download`], ['GET', '/api/documents/folders/all'],
    ['POST', '/api/documents/folders'], ['PUT', `/api/documents/folders/${ordnerIntern.id}`], ['DELETE', `/api/documents/folders/${ordnerOffen.id}`],
    ['GET', `/api/kontakte/${wilma.id}/vcard`], ['GET', '/api/debug/sse'],
  ];
  for (const [methode, pfad, eigen] of ZU) {
    const a = await t.req(methode, pfad, mama.token, methode === 'GET' || methode === 'DELETE' ? null : { name: 'x', text: 'x', title: 'x', titel: 'x', datum: heute, password: 'Neues-Pw-99!', kind_id: emma.id, ...(eigen || {}) });
    t.ok(`${methode} ${pfad} → ${a.status}`, a.status === 403 || a.status === 404, JSON.stringify(a.body).slice(0, 160));
  }
  r = await t.req('GET', `/api/documents/${dokIntern}/download`, t.leitung, null, true);
  t.ok('Gegenprobe: Das Team bekommt die interne Datei (die Sperre oben lag also an der Regel, nicht an der Datei)', r.status === 200 && r.puffer.toString() === 'INTERN-DATEIINHALT', r.status);
  t.ok('Gegenprobe: Die fremde Bezugsperson und die fremde Abholmeldung stehen unverändert da',
    t.db().prepare('SELECT name FROM bezugspersonen WHERE id = ?').get(geheimOma.id).name === 'GEHEIM-OMA' && t.db().prepare('SELECT COUNT(*) AS n FROM bezugspersonen').get().n === 2
    && t.db().prepare('SELECT wer, status FROM abholungen WHERE id = ?').get(fremdeAbholung).wer === 'GEHEIM-ABHOLER');
  t.ok('Gegenprobe: Nichts davon hat etwas verändert (Familie, Kinder, Konten, Aushänge, Termine unversehrt)',
    t.db().prepare('SELECT COUNT(*) AS n FROM familien WHERE deleted_at IS NULL').get().n === 2 && t.db().prepare('SELECT COUNT(*) AS n FROM kinder WHERE deleted_at IS NULL').get().n === 2
    && t.db().prepare('SELECT COUNT(*) AS n FROM users WHERE COALESCE(active,1) = 1').get().n === 5 && t.db().prepare('SELECT COUNT(*) AS n FROM bulletin_entries').get().n === 2
    && t.db().prepare('SELECT COUNT(*) AS n FROM termine WHERE deleted_at IS NULL').get().n === 2);

  // ── 3. Eine Betreuerin OHNE Einzelrechte ────────────────────────────────────────────────────
  t.abschnitt('Betreuerin ohne Einzelrechte: macht den Tag, verwaltet aber nichts');
  for (const [methode, pfad] of [['POST', '/api/familien'], ['POST', '/api/kinder'], ['DELETE', `/api/kinder/${emma.id}`], ['POST', '/api/users'], ['GET', '/api/users'],
    ['POST', '/api/bulletin'], ['POST', '/api/termine'], ['POST', '/api/documents/folders'], ['GET', '/api/settings'], ['PUT', '/api/settings'], ['GET', '/api/audit'],
    ['GET', '/api/backup/download'], ['GET', '/api/papierkorb']]) {
    const a = await t.req(methode, pfad, bea.token, methode === 'GET' ? null : { name: 'x', title: 'x', titel: 'x', datum: heute, vorname: 'x', familie_id: sommer.id });
    t.ok(`${methode} ${pfad} → 403`, a.status === 403, a.status);
  }
  for (const pfad of ['/api/tag', '/api/kinder', '/api/familien', '/api/abwesenheiten', '/api/vorrat', '/api/nachrichten', `/api/nachrichten/${winter.id}`, '/api/notes', '/api/users/list']) {
    const a = await t.req('GET', pfad, bea.token);
    t.ok(`GET ${pfad} → 200`, a.status === 200, a.status);
  }

  // ── 4. Ohne Anmeldung ───────────────────────────────────────────────────────────────────────
  t.abschnitt('Ohne Anmeldung: nur Gesundheitsprüfung, Rechtstexte, Anmeldeseite');
  for (const pfad of [...LESEN.filter(p => p !== '/api/legal'), '/api/tag', '/api/familien', '/api/users', '/api/settings', '/api/notes', '/api/papierkorb', '/api/events/ticket']) {
    const a = await t.req('GET', pfad, null);
    t.ok(`GET ${pfad} → 401`, a.status === 401, a.status);
  }
  r = await t.req('GET', '/api/events?ticket=unsinn', null);
  t.ok('Ereigniskanal mit falschem Ticket → 401', r.status === 401);
  r = await t.req('GET', '/health', null);
  t.ok('/health ohne Anmeldung → 200', r.status === 200);
  r = await t.req('GET', '/api/legal', null);
  t.ok('/api/legal ohne Anmeldung → 200 (Impressumspflicht)', r.status === 200 && r.body.impressum === 'Impressum');
  r = await t.req('GET', '/api/gibt-es-nicht', mama.token);
  t.ok('unbekannte Adresse → 404 als JSON, nicht die Startseite', r.status === 404 && r.body.code === 'UNBEKANNTE_ADRESSE');

  await t.ende();
})();
