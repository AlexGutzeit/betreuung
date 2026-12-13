const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const push = require('../push');
const { istTeam } = require('../rechte');

const router = express.Router();

// Welche Schalter dieses Konto hat: Eltern sehen keine Schalter für Dinge, die sie nie bekommen.
const kategorienFuer = (user) => push.KATEGORIEN.filter(k => k.fuer.includes(istTeam(user) ? 'team' : 'eltern'));
const SPALTEN = push.KATEGORIE_IDS.join(', ');

// Oeffentlicher VAPID-Key, den der Browser zum Abonnieren braucht. 503 wenn Push aus ist.
router.get('/key', authenticate, (req, res) => {
  const key = push.getPublicKey();
  if (!key) return res.status(503).json({ error: 'Push nicht konfiguriert' });
  res.json({ key });
});

// Geraete-Abo speichern (oder bei gleichem endpoint aktualisieren / auf diesen Nutzer umhaengen).
router.post('/subscribe', authenticate, (req, res) => {
  const sub = req.body && req.body.subscription ? req.body.subscription : req.body;
  if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    return res.status(400).json({ error: 'Ungültiges Abo' });
  }
  const db = getDb();
  const ua = (req.get('user-agent') || '').slice(0, 255);
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id,
       p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`
  ).run(req.user.id, sub.endpoint, sub.keys.p256dh, sub.keys.auth, ua);
  res.json({ success: true });
});

// Abo entfernen (Gerät abmelden).
router.post('/unsubscribe', authenticate, (req, res) => {
  const endpoint = req.body && req.body.endpoint;
  if (!endpoint) return res.status(400).json({ error: 'endpoint fehlt' });
  const db = getDb();
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, req.user.id);
  res.json({ success: true });
});

// Kategorie-Schalter des Nutzers lesen (fehlende Zeile = alles an). `kategorien` nennt der Oberfläche,
// welche Schalter es für dieses Konto gibt und wie sie heißen — damit die Liste nur HIER steht.
router.get('/prefs', authenticate, (req, res) => {
  const db = getDb();
  const row = db.prepare(`SELECT ${SPALTEN} FROM push_prefs WHERE user_id = ?`).get(req.user.id);
  const eigene = kategorienFuer(req.user);
  const out = {};
  for (const k of eigene) out[k.id] = row ? (row[k.id] === 1 || row[k.id] == null) : true;
  res.json({ ...out, kategorien: eigene.map(k => ({ id: k.id, name: k.name })) });
});

// Kategorie-Schalter setzen (nur die mitgesendeten ändern sich).
router.put('/prefs', authenticate, (req, res) => {
  const db = getDb();
  const body = req.body || {};
  const cur = db.prepare(`SELECT ${SPALTEN} FROM push_prefs WHERE user_id = ?`).get(req.user.id) || {};
  const erlaubt = new Set(kategorienFuer(req.user).map(k => k.id));
  const val = (c) => {
    if (erlaubt.has(c) && c in body) return body[c] ? 1 : 0;
    return cur[c] != null ? cur[c] : 1;
  };
  const ids = push.KATEGORIE_IDS;
  db.prepare(
    `INSERT INTO push_prefs (user_id, ${SPALTEN}) VALUES (?, ${ids.map(() => '?').join(', ')})
     ON CONFLICT(user_id) DO UPDATE SET ${ids.map(c => `${c} = excluded.${c}`).join(', ')}`
  ).run(req.user.id, ...ids.map(val));
  const out = {};
  for (const c of erlaubt) out[c] = val(c) === 1;
  res.json(out);
});

// Test-Benachrichtigung an die eigenen Geraete (ignoriert die Kategorie-Schalter bewusst nicht —
// nutzt eine eigene Kategorie, die immer als „an" gilt, da keine push_prefs-Spalte existiert).
router.post('/test', authenticate, async (req, res) => {
  if (!push.isEnabled()) return res.status(503).json({ error: 'Push nicht konfiguriert' });
  const db = getDb();
  const has = db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(req.user.id).n;
  if (!has) return res.status(400).json({ error: 'Kein Gerät abonniert' });
  await push.notifyUsers(db, [req.user.id], null, {
    title: 'Test-Benachrichtigung',
    body: 'Push funktioniert auf diesem Gerät. 🎉',
    url: '/',
  }, null);
  res.json({ success: true });
});

module.exports = router;
