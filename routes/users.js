// Konten: das Team (Admin, Leitung, Betreuer) und die Eltern.
//
//   * Teamkonten verwaltet die Leitung (und der Admin). Ein Admin-Konto fasst nur ein Admin an.
//   * Elternkonten gehören zu einer Familie. Anlegen und pflegen darf, wer Familien pflegen darf
//     (rechte.js, darfKinder) — die Betreuerin mit diesem Recht kommt aber an KEIN Teamkonto heran.
//   * Zwischen Team und Eltern wechselt kein Konto die Seite: Wer beides ist (die Betreuerin, deren Kind
//     auch hier betreut wird), bekommt zwei Konten. Sonst hinge an einem Passwort beides.
//   * Ausstellen statt löschen: kein Zugang mehr, alles bleibt. Endgültig löscht nur ein Admin, und nur
//     ein ausgestelltes Konto (konto-loeschen.js).
//   * Startpasswort: Die Leitung vergibt es, das Konto trägt `passwort_selbst = 0`, und die Startseite
//     bittet so lange, es zu ändern. Das Passwort selbst wird nie gespeichert oder protokolliert.
const express = require('express');
const bcrypt = require('bcryptjs');
const { getDb } = require('../database/init');
const { authenticate, sitzungenBeenden, tokenNachWiderruf, NUTZER_SPALTEN } = require('../middleware/auth');
const { logAudit } = require('../audit');
const zweiFaktor = require('../zweifaktor');
const rechte = require('../rechte');
const kontoLoeschen = require('../konto-loeschen');
const { broadcast } = require('../sse');
const { berlinJetzt } = require('../zeit');
const b = require('../betreuung');

const router = express.Router();
const ROLLEN = ['betreuer', 'leitung', 'admin', 'eltern'];
// „eltern" ist die Rolle der ganzen Familienseite: Eltern UND Bezugspersonen. Was ein solches Konto in welcher
// Familie ist, steht in seinen Verbindungen (rechte.js) — die Anzeige nennt es dort genauer.
const ROLLEN_NAMEN = { admin: 'Administrator', leitung: 'Leitung', betreuer: 'Betreuer/in', eltern: 'Eltern / Bezugsperson' };
const RECHTE = rechte.EINZELRECHTE.map(([spalte]) => spalte);
const AUSGABE = `id, username, name, role, familie_id, ${RECHTE.join(', ')}, passwort_selbst, COALESCE(active, 1) AS active, deactivated_at, created_at`;
const audit = (req, action, details) => logAudit(getDb(), { userId: req.user.id, username: req.user.username, action, details, ip: req.ip });

// Anzahl AKTIVER Admins außer einem bestimmten Konto — der letzte verbleibende Admin darf weder
// herabgestuft noch ausgestellt werden (sonst stünde die App ohne Administrator da).
function otherActiveAdmins(db, exceptId) {
  return db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND COALESCE(active,1) = 1 AND id != ?").get(exceptId).c;
}

// Passwort-Regel (serverseitig erzwungen — Quelle der Wahrheit; die Oberfläche spiegelt sie nur).
// Gilt beim Anlegen, Zurücksetzen und Ändern.
function passwordPolicyError(pw, username) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Passwort: mindestens 8 Zeichen';
  if (pw.length > 72) return 'Passwort: höchstens 72 Zeichen';        // bcrypt nutzt nur die ersten 72 Bytes
  if (!/[a-z]/.test(pw)) return 'Passwort: mindestens ein Kleinbuchstabe';
  if (!/[A-Z]/.test(pw)) return 'Passwort: mindestens ein Großbuchstabe';
  if (!/[0-9]/.test(pw)) return 'Passwort: mindestens eine Ziffer';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Passwort: mindestens ein Sonderzeichen';
  if (username && pw.toLowerCase() === String(username).toLowerCase()) return 'Passwort darf nicht dem Benutzernamen entsprechen';
  return null;
}

/**
 * Darf der Angemeldete dieses Konto verwalten?
 *   Admin              alle
 *   Leitung            alle außer Admin-Konten
 *   Recht „Familien"   nur Elternkonten
 */
function darfVerwalten(wer, ziel) {
  if (wer.role === 'admin') return true;
  if (ziel.role === 'admin') return false;
  if (wer.role === 'leitung') return true;
  return rechte.darfKinder(wer) && ziel.role === 'eltern';
}
const darfKontenSehen = (u) => rechte.istLeitung(u) || rechte.darfKinder(u);

function kontoAusgeben(db, u) {
  const aus = { ...u, zwei_faktor: zweiFaktor.eingerichtet(db, u.id) };
  for (const r of RECHTE) aus[r] = !!u[r];
  if (u.role === 'eltern') {
    aus.familie = (db.prepare('SELECT name FROM familien WHERE id = ?').get(u.familie_id) || {}).name || null;
    // Alle Verbindungen zu laufenden Familien: Eltern der einen, Bezugsperson anderer. Ohne eine einzige ruht das Konto.
    aus.verbindungen = rechte.verbindungen(db, { id: u.id, role: u.role, familie_id: u.familie_id })
      .map(v => ({ familie_id: v.familie_id, familie: v.familie, art: v.art, bezug_id: v.bezug_id }));
    aus.ohne_familie = aus.verbindungen.length === 0;
  }
  return aus;
}

// ── Für alle im Team: wer gehört zum Team (Notiz teilen, Namen auflösen) ──────────────────────
router.get('/list', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const alle = req.query.all === '1';
  res.json({ users: db.prepare(`SELECT id, name, role, COALESCE(active, 1) AS active FROM users
    WHERE role IN ('admin', 'leitung', 'betreuer')${alle ? '' : ' AND COALESCE(active, 1) = 1'} ORDER BY name COLLATE NOCASE`).all() });
});

// ── Mein Konto: was die App über mich als Konto führt ─────────────────────────────────────────
router.get('/meine-stammdaten', authenticate, (req, res) => {
  const db = getDb();
  const u = db.prepare(`SELECT ${AUSGABE} FROM users WHERE id = ?`).get(req.user.id);
  const aus = { username: u.username, name: u.name, rolle: ROLLEN_NAMEN[u.role] || u.role, seit: u.created_at, passwort_selbst: !!u.passwort_selbst };
  if (u.role === 'eltern') {
    const kinder = rechte.kinderVon(db, req.user);
    const verb = rechte.verbindungen(db, req.user);
    const eltern = verb.find(v => v.art === 'eltern');
    aus.rolle = eltern ? (verb.length > 1 ? 'Eltern, dazu Bezugsperson' : 'Eltern') : 'Bezugsperson';
    aus.familie = eltern ? eltern.familie : null;
    aus.kinder = kinder.map(k => b.kindName(k));
    // Je Familie: als was, für welche Kinder, und (als Bezugsperson) mit welchen Rechten
    aus.verbindungen = verb.map(v => ({ familie: v.familie, art: v.art, kinder: kinder.filter(k => k.familie_id === v.familie_id).map(k => k.vorname),
      rechte: v.art === 'bezug' ? rechte.BEZUG_RECHTE.filter(([recht]) => v.rechte[recht]).map(([, , text]) => text) : null }));
  } else if (u.role === 'betreuer') {
    aus.rechte = rechte.EINZELRECHTE.filter(([spalte]) => u[spalte]).map(([, name]) => name);
  }
  res.json(aus);
});

// ── Datenauskunft: alles, was die App zu MIR speichert, als eine Datei ────────────────────────
// Bewusst nur Eigenes: Bei Eltern gehören die Daten ihrer Kinder dazu, die anderer Familien nie.
router.get('/meine-daten', authenticate, (req, res) => {
  const db = getDb();
  const uid = req.user.id;
  const alle = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (_) { return []; } };
  const eine = (sql, ...p) => { try { return db.prepare(sql).get(...p) || null; } catch (_) { return null; } };
  const aus = {
    erstellt_am: berlinJetzt(),
    hinweis: 'Auskunft über die zu deinem Konto gespeicherten Daten. Passwörter und Schlüssel sind nicht enthalten — sie liegen nur als Prüfwert bzw. verschlüsselt vor.',
    konto: eine(`SELECT ${AUSGABE} FROM users WHERE id = ?`, uid),
    zwei_faktor: { eingerichtet: zweiFaktor.eingerichtet(db, uid), vertraute_geraete: alle('SELECT user_agent, confirmed_at, last_used_at FROM twofa_devices WHERE user_id = ?', uid) },
    profilbild: !!eine('SELECT 1 AS da FROM user_avatars WHERE user_id = ?', uid),
    kontakt_freigaben: eine('SELECT zeigen, info, telefon, telefon_zeigen, email, email_zeigen, geburtstag, geburtstag_zeigen, geaendert FROM kontakt_profil WHERE user_id = ?', uid),
    benachrichtigungen: { schalter: eine('SELECT * FROM push_prefs WHERE user_id = ?', uid), geraete: alle('SELECT user_agent, created_at FROM push_subscriptions WHERE user_id = ?', uid) },
    protokoll: alle('SELECT ts, action, details FROM audit_logs WHERE user_id = ? ORDER BY ts DESC LIMIT 1000', uid),
    gelesene_aushaenge: alle('SELECT entry_id, gelesen_am, bestaetigt_am FROM bulletin_gelesen WHERE user_id = ?', uid),
  };
  if (rechte.istEltern(req.user)) {
    // Die Daten der Kinder gehören zur Auskunft der ELTERN. Wer nur Bezugsperson ist, bekommt zu der Familie,
    // was über IHN gespeichert ist (sein Eintrag, seine Rechte, was er übernommen hat) — nicht den Steckbrief des Kindes.
    const fid = rechte.elternFamilien(db, req.user)[0] || null;
    const kinder = fid ? rechte.kinderVon(db, req.user).filter(k => k.familie_id === fid) : [];
    aus.familie = fid ? eine('SELECT name, created_at FROM familien WHERE id = ?', fid) : null;
    aus.kinder = kinder.map(k => ({
      steckbrief: { vorname: k.vorname, nachname: k.nachname, geburtsdatum: k.geburtsdatum, betreuung_von: k.betreuung_von, betreuung_bis: k.betreuung_bis,
        zeiten: b.zeitenLesen(k.zeiten), allergien: k.allergien, hinweise: k.hinweise, arzt: k.arzt, einwilligungen: k.einwilligungen },
      abwesenheiten: alle('SELECT art, von, bis, kommentar, created_at FROM kind_abwesenheit WHERE kind_id = ? AND deleted_at IS NULL ORDER BY von', k.id),
      anwesenheit: alle('SELECT datum, gebracht, abgeholt, abgeholt_von, notiz FROM anwesenheit WHERE kind_id = ? ORDER BY datum', k.id),
      tagesnotizen: alle('SELECT datum, essen, schlaf_von, schlaf_bis, stimmung, text FROM tagesnotizen WHERE kind_id = ? ORDER BY datum', k.id),
      abholmeldungen: alle('SELECT datum, wer, uhrzeit, kommentar, status FROM abholungen WHERE kind_id = ? ORDER BY datum', k.id),
      vorrat: alle('SELECT text, status, created_at, gebracht_am, erledigt_am FROM vorrat WHERE kind_id = ? ORDER BY created_at', k.id),
    }));
    if (fid) {
      aus.bezugspersonen_der_familie = alle('SELECT name, beziehung, telefon, abholen, notfall, gesundheit AS sieht_allergien_und_hinweise, notiz FROM bezugspersonen WHERE familie_id = ? ORDER BY id', fid);
      aus.nachrichten = alle('SELECT von_name, vom_team, text, created_at FROM nachrichten WHERE familie_id = ? AND deleted_at IS NULL ORDER BY id', fid);
      aus.zusagen = alle('SELECT t.titel, t.datum, z.antwort, z.personen, z.kommentar FROM termin_zusagen z JOIN termine t ON t.id = z.termin_id WHERE z.familie_id = ?', fid);
      aus.mitbring_eintraege = alle('SELECT t.titel, t.datum, x.text FROM termin_beitraege x JOIN termine t ON t.id = x.termin_id WHERE x.familie_id = ?', fid);
    }
    aus.als_bezugsperson = alle(`SELECT f.name AS familie, b.name, b.beziehung, b.telefon, b.notiz, b.abholen, b.notfall, b.gesundheit AS sieht_allergien_und_hinweise, b.r_kalender, b.r_aushang, b.r_melden, b.r_nachrichten, b.r_tagesnotiz
      FROM bezugspersonen b JOIN familien f ON f.id = b.familie_id WHERE b.user_id = ?`, uid);
    aus.eigene_nachrichten = alle('SELECT text, created_at FROM nachrichten WHERE von_user = ? AND deleted_at IS NULL ORDER BY id', uid);
    aus.uebernommene_abholungen = alle('SELECT datum, wer, uhrzeit, uebernommen_am FROM abholungen WHERE uebernommen_von = ? ORDER BY datum', uid);
  } else {
    // body_delta = dieselbe Notiz mit Formatierung (fett, Listen, Zeichnungen); das Binärdokument der Live-Bearbeitung bleibt draußen
    aus.notizen = alle('SELECT title, body, body_delta, created_at, updated_at FROM notes WHERE user_id = ?', uid);
    aus.meine_erinnerungen_an_notizen = alle('SELECT e.*, n.title AS notiz FROM notiz_erinnerungen e LEFT JOIN notes n ON n.id = e.note_id WHERE e.user_id = ? ORDER BY e.um', uid);
    aus.geteilte_notizen = alle('SELECT n.title, s.permission, s.created_at FROM note_shares s JOIN notes n ON n.id = s.note_id WHERE s.user_id = ?', uid);
    aus.aushaenge = alle('SELECT title, text, created_at FROM bulletin_entries WHERE created_by = ?', uid);
    aus.nachrichten = alle('SELECT familie_id, text, created_at FROM nachrichten WHERE von_user = ? AND deleted_at IS NULL ORDER BY id', uid);
  }
  logAudit(db, { userId: uid, username: req.user.username, action: 'datenauskunft', details: 'Eigene Daten abgerufen', ip: req.ip });
  res.setHeader('Content-Disposition', `attachment; filename="meine-daten-${berlinJetzt().slice(0, 10)}.json"`);
  res.json(aus);
});

// ── Verwaltung ────────────────────────────────────────────────────────────────────────────────
// Liste: Leitung/Admin sehen alle Konten (Admin-Konten nur der Admin), das Recht „Familien" nur Eltern.
router.get('/', authenticate, (req, res) => {
  if (!darfKontenSehen(req.user)) return res.status(403).json({ error: 'Keine Berechtigung' });
  const db = getDb();
  let filter = '';
  if (req.user.role === 'leitung') filter = " WHERE role != 'admin'";
  else if (req.user.role !== 'admin') filter = " WHERE role = 'eltern'";
  const users = db.prepare(`SELECT ${AUSGABE} FROM users${filter} ORDER BY name COLLATE NOCASE`).all();
  res.json({ users: users.map(u => kontoAusgeben(db, u)) });
});

// Eingabe prüfen. `alt` = bestehendes Konto beim Ändern.
function felder(db, req, alt) {
  const e = req.body || {};
  const f = {};
  f.username = String(e.username !== undefined ? e.username : (alt ? alt.username : '')).trim();
  if (!/^[A-Za-z0-9._@-]{3,40}$/.test(f.username)) return { fehler: 'Benutzername: 3 bis 40 Zeichen, nur Buchstaben, Ziffern, Punkt, Bindestrich, Unterstrich und @.' };
  f.name = b.text(e.name !== undefined ? e.name : (alt ? alt.name : ''), 80);
  if (!f.name) return { fehler: 'Bitte gib den Namen an.' };
  f.role = String(e.role !== undefined ? e.role : (alt ? alt.role : ''));
  if (!ROLLEN.includes(f.role)) return { fehler: 'Ungültige Rolle' };
  if (alt && (alt.role === 'eltern') !== (f.role === 'eltern')) return { fehler: 'Ein Konto wechselt nicht zwischen Team und Eltern — bitte ein eigenes Konto anlegen.' };
  if (f.role === 'admin' && req.user.role !== 'admin') return { fehler: 'Administrator-Konten vergibt nur ein Administrator.', status: 403 };
  // Einzelrechte gibt es nur für Betreuer — Leitung und Admin haben sie über die Rolle, Eltern nie.
  for (const r of RECHTE) f[r] = (f.role === 'betreuer' && (e[r] !== undefined ? e[r] : (alt ? alt[r] : 0))) ? 1 : 0;
  // Die Rechte eines Betreuers vergibt die Leitung — nicht jemand, der selbst nur das Recht „Familien" hat.
  if (f.role !== 'eltern' && !rechte.istLeitung(req.user)) return { fehler: 'Keine Berechtigung', status: 403 };
  // Familienseite: `familie_id` = die Familie, in der das Konto ELTERN ist (höchstens eine; null = in keiner).
  // Beim Anlegen braucht es eine Verbindung — als Eltern (familie_id) oder als Bezugsperson (bezug_id).
  f.familie_id = null;
  f.bezug_id = null;
  if (f.role === 'eltern') {
    const roh = e.familie_id !== undefined ? e.familie_id : (alt ? alt.familie_id : null);
    if (roh !== null && roh !== '' && roh !== 0) {
      const fid = Number(roh);
      if (!db.prepare('SELECT 1 FROM familien WHERE id = ? AND deleted_at IS NULL').get(fid)) {
        // Beim Ändern darf die bisherige Familie im Papierkorb liegen (das Konto ruht dann nur) — eine NEUE muss laufen
        if (!(alt && alt.familie_id === fid && e.familie_id === undefined)) return { fehler: 'Bitte wähle die Familie, zu der das Konto gehört.' };
      }
      f.familie_id = fid;
    }
    if (!alt) {
      if (e.bezug_id !== undefined && e.bezug_id !== null && e.bezug_id !== '') {
        const z = db.prepare(`SELECT b.id, b.user_id FROM bezugspersonen b JOIN familien fa ON fa.id = b.familie_id WHERE b.id = ? AND fa.deleted_at IS NULL`).get(Number(e.bezug_id));
        if (!z) return { fehler: 'Diese Bezugsperson gibt es nicht.' };
        if (z.user_id) return { fehler: 'Diese Bezugsperson hat schon einen Zugang.' };
        f.bezug_id = z.id;
      }
      if (!f.familie_id && !f.bezug_id) return { fehler: 'Bitte wähle die Familie, zu der das Konto gehört.' };
    }
  }
  return f;
}

function auditText(f) {
  const teile = [`Benutzername: ${f.username}`, `Name: ${f.name}`, `Rolle: ${ROLLEN_NAMEN[f.role]}`];
  if (f.role === 'eltern') teile.push(f.familie_id ? `Eltern in Familie ${f.familie_id}` : (f.bezug_id ? `Bezugsperson (Eintrag ${f.bezug_id})` : 'in keiner Familie Eltern'));
  if (f.role === 'betreuer') teile.push(`Rechte: ${rechte.EINZELRECHTE.filter(([s]) => f[s]).map(([, n]) => n).join(', ') || 'keine'}`);
  return teile.join(', ');
}

router.post('/', authenticate, async (req, res) => {
  if (!darfKontenSehen(req.user)) return res.status(403).json({ error: 'Keine Berechtigung' });
  const db = getDb();
  const f = felder(db, req, null);
  if (f.fehler) return res.status(f.status || 400).json({ error: f.fehler });
  const pwErr = passwordPolicyError((req.body || {}).password, f.username);
  if (pwErr) return res.status(400).json({ error: pwErr });
  if (db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(f.username)) return res.status(409).json({ error: 'Benutzername bereits vergeben' });

  let hash;
  try { hash = await bcrypt.hash(req.body.password, 10); }
  catch (e) { console.error('Hash-Fehler:', e.message); return res.status(500).json({ error: 'Interner Serverfehler' }); }

  // Während des Hashens hätte ein zweiter Aufruf denselben Namen anlegen können — deshalb in der
  // Transaktion noch einmal prüfen und den UNIQUE-Fehler abfangen.
  let id = null;
  try {
    id = db.transaction(() => {
      if (db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(f.username)) return null;
      const neu = db.prepare(`INSERT INTO users (username, password_hash, name, role, familie_id, ${RECHTE.join(', ')}) VALUES (?, ?, ?, ?, ?, ${RECHTE.map(() => '?').join(', ')})`)
        .run(f.username, hash, f.name, f.role, f.familie_id, ...RECHTE.map(r => f[r])).lastInsertRowid;
      if (f.bezug_id) db.prepare('UPDATE bezugspersonen SET user_id = ? WHERE id = ? AND user_id IS NULL').run(neu, f.bezug_id);
      return neu;
    })();
  } catch (e) { if (!/UNIQUE/.test(e.message)) throw e; }
  if (id === null) return res.status(409).json({ error: 'Benutzername bereits vergeben' });

  audit(req, 'user_create', `id=${id} · ${auditText(f)}`);
  broadcast('familien', req.headers['x-tab-id']);
  res.status(201).json({ user: kontoAusgeben(db, db.prepare(`SELECT ${AUSGABE} FROM users WHERE id = ?`).get(id)) });
});

function ziel(db, req, res) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) { res.status(404).json({ error: 'Konto nicht gefunden' }); return null; }
  if (!darfVerwalten(req.user, u)) { res.status(403).json({ error: 'Keine Berechtigung' }); return null; }
  return u;
}

router.put('/:id', authenticate, (req, res) => {
  const db = getDb();
  const alt = ziel(db, req, res); if (!alt) return;
  const f = felder(db, req, alt);
  if (f.fehler) return res.status(f.status || 400).json({ error: f.fehler });
  if (f.username.toLowerCase() !== alt.username.toLowerCase() && db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?').get(f.username, alt.id)) {
    return res.status(409).json({ error: 'Benutzername bereits vergeben' });
  }
  // Wer sich selbst die Rolle nimmt, sperrt sich aus der Verwaltung aus — das geht nur über ein anderes Konto.
  if (alt.id === req.user.id && f.role !== alt.role) return res.status(400).json({ error: 'Die eigene Rolle kann man nicht ändern.' });
  if (alt.role === 'admin' && f.role !== 'admin' && otherActiveAdmins(db, alt.id) === 0) {
    return res.status(400).json({ error: 'Der letzte Admin kann nicht herabgestuft werden — lege zuerst einen weiteren Admin an.' });
  }
  const vorher = auditText(alt), nachher = auditText(f);
  if (vorher === nachher) return res.json({ user: kontoAusgeben(db, db.prepare(`SELECT ${AUSGABE} FROM users WHERE id = ?`).get(alt.id)), unchanged: true });

  db.prepare(`UPDATE users SET username = ?, name = ?, role = ?, familie_id = ?, ${RECHTE.map(r => `${r} = ?`).join(', ')} WHERE id = ?`)
    .run(f.username, f.name, f.role, f.familie_id, ...RECHTE.map(r => f[r]), alt.id);
  // Andere Familie (oder keine mehr): Was dieses Konto für die alte bestätigt hat, gilt nicht für die neue
  if (alt.role === 'eltern' && alt.familie_id && alt.familie_id !== f.familie_id) kontoLoeschen.familieVerlassen(db, alt.id);
  audit(req, 'user_update', `id=${alt.id} · ${vorher} → ${nachher}`);
  // Rolle oder Familie geändert: Offene Notizen neu prüfen (Notizen sind Sache des Teams)
  try { require('../notizen-live').alleAbgleichen(); } catch (_) {}
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ user: kontoAusgeben(db, db.prepare(`SELECT ${AUSGABE} FROM users WHERE id = ?`).get(alt.id)) });
});

// Passwort zurücksetzen. Beendet ALLE Anmeldungen des Betroffenen: Zurückgesetzt wird, wenn das Passwort
// vergessen wurde — oder wenn jemand anderes es kennt; dessen Anmeldung darf dann nicht weiterleben.
router.post('/:id/reset-password', authenticate, async (req, res) => {
  const db = getDb();
  const user = ziel(db, req, res); if (!user) return;
  const { password } = req.body || {};
  const pwErr = passwordPolicyError(password, user.username);
  if (pwErr) return res.status(400).json({ error: pwErr });
  let hash;
  try { hash = await bcrypt.hash(password, 10); }
  catch (e) { console.error('Hash-Fehler:', e.message); return res.status(500).json({ error: 'Interner Serverfehler' }); }
  const selbst = user.id === req.user.id;
  db.prepare('UPDATE users SET password_hash = ?, passwort_selbst = ? WHERE id = ?').run(hash, selbst ? 1 : 0, user.id);
  const stand = sitzungenBeenden(db, user.id);
  // Ein fremdes Passwort setzt man zurück, wenn jemand anderes es kennen könnte — dann auch offene Notizen schließen
  if (!selbst) { try { require('../notizen-live').nutzerRauswerfen(user.id); } catch (_) {} }
  audit(req, 'user_password_reset', `Passwort zurückgesetzt für: ${user.username} (id=${user.id}) · alle Anmeldungen beendet`);
  res.json({ success: true, ...(selbst ? { token: tokenNachWiderruf(db, req, res, stand) } : {}) });
});

// Zwei-Faktor-Anmeldung zurücksetzen — der Weg zurück bei verlorenem Handy. Löscht Geheimnis UND alle
// vertrauten Geräte; sonst käme jemand mit einem alten, gemerkten Gerät weiterhin ohne Code hinein.
router.post('/:id/twofa-reset', authenticate, (req, res) => {
  const db = getDb();
  const user = ziel(db, req, res); if (!user) return;
  zweiFaktor.zuruecksetzen(db, user.id);
  audit(req, 'user_2fa_reset', `Zwei-Faktor zurückgesetzt für: ${user.username} (id=${user.id})`);
  res.json({ success: true });
});

// SPERREN: kein Zugang mehr, alle Daten bleiben — für „vorübergehend nicht" (Vertretung, die erst im Sommer
// wiederkommt; ein Zugang, der gerade nicht benutzt werden soll). Wer geht, dessen Konto wird gelöscht (unten).
router.post('/:id/deactivate', authenticate, (req, res) => {
  const db = getDb();
  const user = ziel(db, req, res); if (!user) return;
  if (user.id === req.user.id) return res.status(400).json({ error: 'Sich selbst kann man nicht sperren' });
  if (user.role === 'admin' && otherActiveAdmins(db, user.id) === 0) {
    return res.status(400).json({ error: 'Der letzte Admin kann nicht gesperrt werden — lege zuerst einen weiteren Admin an.' });
  }
  if (user.active === 0) return res.status(409).json({ error: 'Das Konto ist bereits gesperrt' });
  db.prepare("UPDATE users SET active = 0, deactivated_at = strftime('%Y-%m-%d %H:%M:%f', 'now'), deactivated_by = ? WHERE id = ?").run(req.user.id, user.id);
  // Sofort wirksam: Anmeldungen und Geräte-Vertrauen weg, keine Meldungen mehr, offene Notizen schließen.
  sitzungenBeenden(db, user.id);
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(user.id);
  // Eine offene Live-Notiz hält ihre eigene Verbindung — die endet nicht von selbst mit der Anmeldung
  try { require('../notizen-live').nutzerRauswerfen(user.id); } catch (_) {}
  audit(req, 'user_deactivate', `Gesperrt: ${user.username} (${ROLLEN_NAMEN[user.role]}, id=${user.id})`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ success: true });
});

router.post('/:id/reactivate', authenticate, (req, res) => {
  const db = getDb();
  const user = ziel(db, req, res); if (!user) return;
  if (user.active !== 0) return res.status(409).json({ error: 'Das Konto ist bereits aktiv' });
  db.prepare('UPDATE users SET active = 1, deactivated_at = NULL, deactivated_by = NULL WHERE id = ?').run(user.id);
  audit(req, 'user_reactivate', `Wieder aktiv: ${user.username} (${ROLLEN_NAMEN[user.role]}, id=${user.id})`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ success: true });
});

// LÖSCHEN — Leitung und Administrator, ohne Umweg über das Sperren. Was geht und was bleibt: konto-loeschen.js.
//
// Anders als in einer Zeiterfassung hängt an einem Konto hier nichts, was aufbewahrt werden müsste: Was über ein
// Kind geführt wird (Anwesenheit, Stundennachweis, Abwesenheiten), gehört zum Kind und zur Familie — nicht zum
// Zugang der Mutter. Geht ein Elternteil oder eine Vertretung, wird das Konto einfach gelöscht. Aushänge,
// Nachrichten und Termine, die es geschrieben hat, bleiben stehen (die Nachricht mit dem Namen, der dabeistand).
function loeschbar(db, req, res) {
  if (!rechte.istLeitung(req.user)) { res.status(403).json({ error: 'Konten löschen kann nur die Leitung.' }); return null; }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) { res.status(404).json({ error: 'Konto nicht gefunden' }); return null; }
  if (!darfVerwalten(req.user, user)) { res.status(403).json({ error: 'Keine Berechtigung' }); return null; }
  if (user.id === req.user.id) { res.status(400).json({ error: 'Sich selbst kann man nicht löschen' }); return null; }
  return user;
}

router.get('/:id/loeschen-vorschau', authenticate, (req, res) => {
  const db = getDb();
  const user = loeschbar(db, req, res); if (!user) return;
  res.json({ name: user.name, ...kontoLoeschen.vorschau(db, user.id) });
});

router.delete('/:id', authenticate, (req, res) => {
  const db = getDb();
  const user = loeschbar(db, req, res); if (!user) return;
  // Wer gerade angemeldet ist, fliegt sofort hinaus: Das Token gilt ohne Konto nicht mehr (sitzungPruefen),
  // eine offene Live-Notiz hält aber ihre eigene Verbindung.
  try { require('../notizen-live').nutzerRauswerfen(user.id); } catch (_) {}
  let weg;
  db.transaction(() => { weg = kontoLoeschen.kontoEntfernen(db, user.id); })();
  kontoLoeschen.profilbildWeg(user.id);
  try { const live = require('../notizen-live'); for (const id of weg.notizen) live.zugriffAbgleichen(id); } catch (_) {}
  audit(req, 'user_delete', `Gelöscht: ${user.username} (${ROLLEN_NAMEN[user.role]}, id=${user.id}) · ${kontoLoeschen.beschreiben(weg.zahlen)}`);
  broadcast('familien', req.headers['x-tab-id']);
  res.json({ success: true, geloescht: weg.zahlen });
});

module.exports = router;
module.exports.passwordPolicyError = passwordPolicyError;
module.exports.ROLLEN_NAMEN = ROLLEN_NAMEN;
