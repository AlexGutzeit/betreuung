// Kontaktliste: das Team — und die Familien, die darin stehen WOLLEN.
//
// Die Regel steht NUR hier: Was nicht freigegeben ist, verlässt den Server nicht.
//   * Das Team (ohne das technische Admin-Konto) steht immer in der Liste. Telefon und E-Mail eines
//     Teammitglieds sehen Eltern nur mit dessen Haken; untereinander sieht das Team sie immer.
//   * Eltern stehen für ANDERE FAMILIEN nur mit ihrem Haken „in der Kontaktliste zeigen" darin — dann mit
//     Name, Familie und den Vornamen ihrer Kinder; Telefon und E-Mail jeweils nur mit eigenem Haken.
//   * Das Team sieht alle Eltern, und was sie an Telefon/E-Mail hinterlegt haben — wer seine Nummer in die
//     App schreibt, will, dass die Betreuung sie hat. Das Formular sagt das dazu.
//   * Der Infotext erscheint, sobald er nicht leer ist — ihn zu schreiben IST die Freigabe.
// Bewusst NICHT in der Liste: Geburtstage, Abwesenheiten, Adressen.
//
// Der EIGENE Geburtstag (Tag und Monat, ohne Jahr) liegt ebenfalls im Profil — er erscheint aber nicht hier, sondern
// im Kalender, und nur mit eigenem Haken (/mein-geburtstag unten, routes/termine.js → geburtstageIm).
const express = require('express');
const fs = require('fs');
const sharp = require('sharp');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const { logAudit } = require('../audit');
const { broadcast } = require('../sse');
const rechte = require('../rechte');
const { dateiFuer } = require('./avatare');

const router = express.Router();

const MAX_INFO = 1000, MAX_TELEFON = 30, MAX_EMAIL = 120;
const TELEFON_RE = /^[+0-9 ()/.-]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const profilVon = (db, id) => db.prepare('SELECT * FROM kontakt_profil WHERE user_id = ?').get(id) || null;

/**
 * Was `betrachter` von diesem Konto sehen darf — oder null, wenn es für ihn nicht in der Liste steht.
 * EINE Stelle für Liste und vCard.
 */
function sichtbar(db, u, betrachter) {
  if (!u || !u.active) return null;
  const selbst = u.id === betrachter.id;
  if (u.role === 'admin' && !selbst) return null;
  const p = profilVon(db, u.id) || {};
  const betrachterTeam = rechte.istTeam(betrachter);
  const eltern = u.role === 'eltern';
  if (eltern) {
    if (rechte.kontoRuht(db, u)) return null;
    // Andere Familien sehen Eltern nur mit Haken; die eigene Familie und das Team immer
    // „eigene Familie": Wer mit einer Familie verbunden ist (als Eltern oder Bezugsperson), sieht deren übrige Konten
    const eigeneFamilie = betrachter.role === 'eltern' && rechte.teilenFamilie(db, betrachter, u);
    if (!betrachterTeam && !eigeneFamilie && !selbst && !p.zeigen) return null;
  }
  // Wer sieht hinterlegte Kontaktdaten ohne Haken? Das Team die der Eltern und der Kollegen; man selbst die eigenen.
  const immer = selbst || betrachterTeam;
  const aus = {
    id: u.id, name: u.name, role: u.role, team: !eltern, selbst,
    info: p.info && p.info.trim() ? p.info : null,
    telefon: p.telefon && (immer || p.telefon_zeigen) ? p.telefon : null,
    email: p.email && (immer || p.email_zeigen) ? p.email : null,
  };
  if (eltern) {
    // Unter welcher Familie steht das Konto in der Liste? Dort, wo es Eltern ist — sonst bei der (ersten) Familie,
    // deren Bezugsperson es ist.
    const verb = rechte.verbindungen(db, u);
    const v = verb.find(x => x.art === 'eltern') || verb[0];
    aus.bezugsperson = !!v && v.art === 'bezug';
    // Eltern stehen mit Familie und den Vornamen ihrer Kinder in der Liste — das ist IHRE Freigabe. Eine Bezugsperson
    // gibt nur sich selbst frei: Für andere Familien steht sie ohne die Familie und ohne deren Kinder da.
    const mitFamilie = !!v && (!aus.bezugsperson || betrachterTeam || selbst || (betrachter.role === 'eltern' && rechte.teilenFamilie(db, betrachter, u)));
    aus.familie_id = mitFamilie ? v.familie_id : null;
    aus.familie = mitFamilie ? v.familie : '';
    aus.kinder = mitFamilie ? db.prepare('SELECT vorname FROM kinder WHERE familie_id = ? AND deleted_at IS NULL ORDER BY vorname COLLATE NOCASE').all(v.familie_id).map(k => k.vorname) : [];
    aus.in_liste = !!p.zeigen;   // für das Team: steht diese Person auch für andere Familien drin?
  }
  aus.vcard = !!(aus.telefon || aus.email);
  return aus;
}

const KONTO = 'SELECT id, name, role, familie_id, COALESCE(active, 1) AS active FROM users';

// ── Liste ──────────────────────────────────────────────────────────────────────────────────────
router.get('/', authenticate, (req, res) => {
  const db = getDb();
  const alle = db.prepare(`${KONTO} WHERE COALESCE(active, 1) = 1 ORDER BY name COLLATE NOCASE`).all()
    .map(u => sichtbar(db, u, req.user)).filter(Boolean);
  res.json({ team: alle.filter(k => k.team), eltern: alle.filter(k => !k.team) });
});

// ── Das eigene Profil (Mein Konto → „Kontaktliste") ─────────────────────────────────────────────
// Immer gegen req.user.id — es gibt keinen Weg, darüber das Profil eines anderen zu ändern.
router.get('/mein-profil', authenticate, (req, res) => {
  const p = profilVon(getDb(), req.user.id) || {};
  res.json({ zeigen: !!p.zeigen, info: p.info || '', telefon: p.telefon || '', telefon_zeigen: !!p.telefon_zeigen,
    email: p.email || '', email_zeigen: !!p.email_zeigen });
});

router.put('/mein-profil', authenticate, (req, res) => {
  const b = req.body || {};
  const text = (v) => (typeof v === 'string' ? v : '');
  // Steuerzeichen raus (außer Zeilenumbruch), Windows-Umbrüche vereinheitlichen
  const info = text(b.info).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();
  const telefon = text(b.telefon).trim();
  const email = text(b.email).trim();
  if (info.length > MAX_INFO) return res.status(400).json({ error: `Der Text ist zu lang (höchstens ${MAX_INFO} Zeichen).` });
  if (telefon && (telefon.length > MAX_TELEFON || !TELEFON_RE.test(telefon) || (telefon.match(/\d/g) || []).length < 5)) {
    return res.status(400).json({ error: 'Telefonnummer: bitte nur Ziffern, Leerzeichen und + ( ) / - . — z. B. 0171 2345678' });
  }
  if (email && (email.length > MAX_EMAIL || !EMAIL_RE.test(email))) {
    return res.status(400).json({ error: 'Die E-Mail-Adresse sieht nicht gültig aus, z. B. name@beispiel.de' });
  }
  // Ein Haken ohne Inhalt ergibt keinen Sinn — der Server räumt das gerade.
  const telefonZeigen = !!b.telefon_zeigen && !!telefon;
  const emailZeigen = !!b.email_zeigen && !!email;
  // „In der Liste zeigen" gibt es nur für Eltern — das Team steht ohnehin darin.
  const zeigen = rechte.istEltern(req.user) && !!b.zeigen;
  const db = getDb();
  db.prepare(`INSERT INTO kontakt_profil (user_id, zeigen, info, telefon, telefon_zeigen, email, email_zeigen, geaendert)
              VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f','now'))
              ON CONFLICT(user_id) DO UPDATE SET zeigen = excluded.zeigen, info = excluded.info, telefon = excluded.telefon,
                telefon_zeigen = excluded.telefon_zeigen, email = excluded.email,
                email_zeigen = excluded.email_zeigen, geaendert = excluded.geaendert`)
    .run(req.user.id, zeigen ? 1 : 0, info || null, telefon || null, telefonZeigen ? 1 : 0, email || null, emailZeigen ? 1 : 0);
  // Ins Protokoll gehört, WAS sichtbar ist — nicht der Inhalt (Nummer, Adresse, Text bleiben draußen).
  const stand = (wert, frei) => !wert ? 'leer' : (frei ? 'freigegeben' : 'nur gespeichert');
  logAudit(db, { userId: req.user.id, username: req.user.username, action: 'kontakt_profil',
    details: `${rechte.istEltern(req.user) ? `In der Liste: ${zeigen ? 'ja' : 'nein'} · ` : ''}Infotext: ${info ? 'sichtbar' : 'leer'} · Telefon: ${stand(telefon, telefonZeigen)} · E-Mail: ${stand(email, emailZeigen)}`, ip: req.ip });
  res.json({ zeigen, info, telefon, telefon_zeigen: telefonZeigen, email, email_zeigen: emailZeigen });
});

// ── Der eigene Geburtstag (Mein Konto → „Geburtstag") ───────────────────────────────────────────
// Jeder entscheidet für SICH, ob sein Geburtstag im Kalender für alle steht (Alex, 15.12.2026). Gespeichert wird
// nur Tag und Monat ('MM-TT'): Im Kalender steht „… hat Geburtstag", kein Alter. Immer gegen req.user.id.
const TAGE_IM_MONAT = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const geburtstagAusgeben = (p) => {
  const g = p && p.geburtstag ? String(p.geburtstag) : '';
  return { tag: g ? Number(g.slice(3, 5)) : null, monat: g ? Number(g.slice(0, 2)) : null, zeigen: !!(g && p.geburtstag_zeigen) };
};
router.get('/mein-geburtstag', authenticate, (req, res) => {
  res.json(geburtstagAusgeben(profilVon(getDb(), req.user.id)));
});

router.put('/mein-geburtstag', authenticate, (req, res) => {
  const e = req.body || {};
  const leer = (v) => v === null || v === undefined || v === '';
  let wert = null;
  if (!leer(e.tag) || !leer(e.monat)) {
    const tag = Number(e.tag), monat = Number(e.monat);
    if (!Number.isInteger(monat) || monat < 1 || monat > 12 || !Number.isInteger(tag) || tag < 1 || tag > TAGE_IM_MONAT[monat - 1]) {
      return res.status(400).json({ error: 'Bitte gib Tag und Monat an, die es gibt — z. B. 14. März.' });
    }
    wert = `${String(monat).padStart(2, '0')}-${String(tag).padStart(2, '0')}`;
  }
  const zeigen = !!e.zeigen && !!wert;   // ein Haken ohne Datum ergibt keinen Sinn
  const db = getDb();
  const vorher = geburtstagAusgeben(profilVon(db, req.user.id));
  db.prepare(`INSERT INTO kontakt_profil (user_id, geburtstag, geburtstag_zeigen, geaendert) VALUES (?, ?, ?, strftime('%Y-%m-%d %H:%M:%f','now'))
              ON CONFLICT(user_id) DO UPDATE SET geburtstag = excluded.geburtstag, geburtstag_zeigen = excluded.geburtstag_zeigen, geaendert = excluded.geaendert`)
    .run(req.user.id, wert, zeigen ? 1 : 0);
  const nachher = geburtstagAusgeben(profilVon(db, req.user.id));
  if (JSON.stringify(vorher) !== JSON.stringify(nachher)) {
    // Ins Protokoll gehört, OB er sichtbar ist — nicht das Datum
    logAudit(db, { userId: req.user.id, username: req.user.username, action: 'geburtstag_freigabe',
      details: `Eigener Geburtstag: ${!wert ? 'nicht hinterlegt' : (zeigen ? 'im Kalender für alle freigegeben' : 'hinterlegt, nicht freigegeben')}`, ip: req.ip });
    if (vorher.zeigen || nachher.zeigen) broadcast('termine', req.headers['x-tab-id']);
  }
  res.json(nachher);
});

// ── vCard („Ins Telefonbuch übernehmen") ────────────────────────────────────────────────────────
// vCard 3.0 — die lesen Android und iPhone gleichermaßen. Enthält nur, was auch die Liste DIESEM Betrachter zeigt.
const vEsc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
// Zeilen über 75 Byte werden gefaltet (Zeilenumbruch + Leerzeichen) — Pflicht der Norm, wichtig beim Foto.
function falten(zeile) {
  const buf = Buffer.from(zeile, 'utf8');
  if (buf.length <= 75) return zeile;
  const teile = []; let start = 0, grenze = 75;
  while (start < buf.length) {
    let ende = Math.min(start + grenze, buf.length);
    while (ende < buf.length && (buf[ende] & 0xc0) === 0x80) ende--;   // kein UTF-8-Zeichen zerschneiden
    teile.push(buf.slice(start, ende).toString('utf8'));
    start = ende; grenze = 74;                                         // Folgezeilen beginnen mit Leerzeichen
  }
  return teile.join('\r\n ');
}

router.get('/:id/vcard', authenticate, async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const u = Number.isInteger(id) ? db.prepare(`${KONTO} WHERE id = ?`).get(id) : null;
  const s = sichtbar(db, u, req.user);
  if (!s) return res.status(404).json({ error: 'Diese Person steht nicht (mehr) in der Kontaktliste.' });
  if (!s.telefon && !s.email) return res.status(404).json({ error: 'Keine Telefonnummer oder E-Mail freigegeben.' });

  // Letztes Wort = Nachname, der Rest Vorname(n). Ein einzelnes Wort steht nur im Nachnamen.
  const teile = u.name.trim().split(/\s+/);
  const nachname = teile[teile.length - 1];
  const vorname = teile.slice(0, -1).join(' ');
  let firma = '';
  try { firma = (db.prepare("SELECT value FROM settings WHERE key = 'company_name'").get() || {}).value || ''; } catch (_) {}
  const zeilen = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(nachname)};${vEsc(vorname)};;;`, `FN:${vEsc(u.name)}`];
  // Beim Team steht die Einrichtung dabei, bei Eltern die Kinder — so findet man den Eintrag im Telefonbuch wieder
  if (s.team && firma) zeilen.push(`ORG:${vEsc(firma)}`);
  if (!s.team && s.kinder && s.kinder.length) zeilen.push(`NOTE:${vEsc('Eltern von ' + s.kinder.join(', '))}`);
  if (s.telefon) zeilen.push(`TEL;TYPE=CELL:${vEsc(s.telefon)}`);
  if (s.email) zeilen.push(`EMAIL;TYPE=INTERNET:${vEsc(s.email)}`);
  try {
    const hatBild = db.prepare('SELECT 1 FROM user_avatars WHERE user_id = ?').get(u.id);
    const datei = dateiFuer(u.id, 'gross');
    if (hatBild && fs.existsSync(datei)) {
      const jpeg = await sharp(datei).resize(256, 256, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer();
      zeilen.push(`PHOTO;ENCODING=b;TYPE=JPEG:${jpeg.toString('base64')}`);
    }
  } catch (_) { /* ohne Foto ist die Karte trotzdem brauchbar */ }
  zeilen.push('END:VCARD');

  const dateiname = `${u.name}.vcf`;
  res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
  res.setHeader('Content-Disposition',
    `attachment; filename="${dateiname.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(dateiname)}`);
  res.send(zeilen.map(falten).join('\r\n') + '\r\n');
});

module.exports = router;
