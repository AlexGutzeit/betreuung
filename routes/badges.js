// Die Zähler am Menü („Coins") — für jedes Konto das, was auf SEINE Reaktion wartet.
//
// Zwei Sorten:
//   * „Seit dem letzten Besuch" (bulletin, notes, tagesnotiz): hängt an user_seen. Die Seite meldet beim
//     Öffnen „gesehen" (POST /api/badges/<thema>), der Zähler fällt auf 0.
//   * „Solange offen" (nachrichten, abwesenheit, heute, vorrat, und unbestätigte Aushänge): hängt am Zustand der
//     Sache selbst und verschwindet erst, wenn sie erledigt ist — bloßes Hinsehen genügt nicht.
//
// Die Zähler werden per SSE angestoßen und nach jedem Verbindungsaufbau geholt (app-2-auth-layout.js).
const express = require('express');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const rechte = require('../rechte');
const nachrichten = require('./nachrichten');
const { berlinHeute } = require('../zeit');

const router = express.Router();
const THEMEN = ['bulletin', 'notes', 'tagesnotiz'];

function getSeenAt(db, userId, topic) {
  const row = db.prepare('SELECT seen_at FROM user_seen WHERE user_id = ? AND topic = ?').get(userId, topic);
  return row ? row.seen_at : '2000-01-01 00:00:00';
}

function computeBadgeCounts(db, user) {
  const uid = user.id;
  const team = rechte.istTeam(user);
  const eltern = rechte.istEltern(user);
  const heute = berlinHeute();
  // Die Familienseite: Vorrat betrifft nur die Eltern (sie besorgen es); Tagesnotizen sieht, wer das Recht hat
  const elternFamilie = eltern ? (rechte.elternFamilien(db, user)[0] || null) : null;
  const kinder = (team ? rechte.kinderVon(db, user) : rechte.kinderVon(db, user).filter(k => k.familie_id === elternFamilie)).map(k => k.id);
  const platz = kinder.map(() => '?').join(',') || 'NULL';
  const notizKinder = eltern ? rechte.kinderVon(db, user, 'tagesnotiz').map(k => k.id) : [];

  // ── Aushänge: Neues seit dem letzten Besuch; für Eltern zusätzlich alles, was noch bestätigt werden will
  const sichtbar = team ? '' : ' AND COALESCE(b.nur_team, 0) = 0';
  let bulletin = rechte.hatRecht(db, user, 'aushang') ? db.prepare(`SELECT COUNT(*) AS n FROM bulletin_entries b
    WHERE b.updated_at > ? AND COALESCE(b.updated_by, b.created_by) != ?${sichtbar}`).get(getSeenAt(db, uid, 'bulletin'), uid).n : 0;
  let bestaetigen = 0;
  if (eltern && elternFamilie) {
    bestaetigen = db.prepare(`SELECT COUNT(*) AS n FROM bulletin_entries b WHERE b.bestaetigen = 1 AND COALESCE(b.nur_team, 0) = 0
      AND NOT EXISTS (SELECT 1 FROM bulletin_gelesen g JOIN users u ON u.id = g.user_id
        WHERE g.entry_id = b.id AND u.familie_id = ? AND g.bestaetigt_am >= b.updated_at)`).get(elternFamilie).n;
    // Nicht doppelt zählen: Ein neuer Aushang, der bestätigt werden will, ist EIN Anlass
    const beides = db.prepare(`SELECT COUNT(*) AS n FROM bulletin_entries b WHERE b.bestaetigen = 1 AND COALESCE(b.nur_team, 0) = 0
      AND b.updated_at > ? AND COALESCE(b.updated_by, b.created_by) != ?
      AND NOT EXISTS (SELECT 1 FROM bulletin_gelesen g JOIN users u ON u.id = g.user_id
        WHERE g.entry_id = b.id AND u.familie_id = ? AND g.bestaetigt_am >= b.updated_at)`).get(getSeenAt(db, uid, 'bulletin'), uid, elternFamilie).n;
    bulletin = bulletin + bestaetigen - beides;
  }

  // ── Nachrichten: ungelesene der anderen Seite
  const nachr = nachrichten.ungelesenGesamt(db, user);

  // ── Meldungen der Eltern (nur Team), je am Menüpunkt, an dem man sie auch abhakt:
  //    „Krank / Urlaub" = Meldungen, die noch niemand zur Kenntnis genommen hat;
  //    „Heute" = Abholmeldungen für HEUTE. Eine Meldung für übermorgen zählt erst an ihrem Tag — vorher stünde
  //    der Zähler tagelang da, ohne dass man ihn auf der Seite dahinter loswird (die zeigt den heutigen Tag).
  let abwesenheit = 0, heuteOffen = 0;
  if (team) {
    abwesenheit = db.prepare(`SELECT COUNT(*) AS n FROM kind_abwesenheit a JOIN kinder k ON k.id = a.kind_id JOIN familien f ON f.id = k.familie_id
        WHERE a.deleted_at IS NULL AND a.gesehen_am IS NULL AND a.bis >= ? AND ${rechte.KIND_LAEUFT}`).get(heute).n;
    heuteOffen = db.prepare(`SELECT COUNT(*) AS n FROM abholungen h JOIN kinder k ON k.id = h.kind_id JOIN familien f ON f.id = k.familie_id
        WHERE h.gesehen_am IS NULL AND h.datum = ? AND ${rechte.KIND_LAEUFT}`).get(heute).n;
  }

  // ── Vorrat: Eltern sehen, was noch mitzubringen ist; das Team, was gebracht wurde und noch nicht abgehakt ist
  const vorrat = kinder.length
    ? db.prepare(`SELECT COUNT(*) AS n FROM vorrat WHERE status = ? AND kind_id IN (${platz})`).get(team ? 'gebracht' : 'offen', ...kinder).n
    : 0;

  // ── „Wer holt ab?" (Familienseite): offene Anfragen für Kinder, die dieses Konto abholen darf — außer der eigenen.
  //    Steht am Menüpunkt „Start", dort übernimmt man.
  let abholen = 0;
  if (eltern) {
    const abholKinder = rechte.kinderVon(db, user, 'abholen').map(k => k.id);
    if (abholKinder.length) {
      abholen = db.prepare(`SELECT COUNT(*) AS n FROM abholungen WHERE status = 'offen' AND datum >= ? AND COALESCE(created_by, 0) != ?
        AND kind_id IN (${abholKinder.map(() => '?').join(',')})`).get(heute, uid, ...abholKinder).n;
    }
  }

  // ── Tagesnotizen (nur Eltern): neue oder ergänzte seit dem letzten Besuch
  let tagesnotiz = 0;
  if (eltern && notizKinder.length) {
    tagesnotiz = db.prepare(`SELECT COUNT(*) AS n FROM tagesnotizen WHERE updated_at > ? AND kind_id IN (${notizKinder.map(() => '?').join(',')})`).get(getSeenAt(db, uid, 'tagesnotiz'), ...notizKinder).n;
  }

  // ── Notizen (nur Team): geteilte Notizen, die jemand anderes geändert hat; Angebote; eigene Erinnerungen
  let notes = 0, notizErinnerungen = 0;
  if (team) {
    const seit = getSeenAt(db, uid, 'notes');
    // Eine Notiz, die man selbst offen hatte, während andere geschrieben haben, zählt nicht als neu:
    // note_gesehen hält fest, bis zu welchem Stand man sie live gesehen hat.
    const NICHT_LIVE_GESEHEN = "n.updated_at > COALESCE((SELECT g.gesehen_am FROM note_gesehen g WHERE g.user_id = ? AND g.note_id = n.id), '')";
    notes = db.prepare(`
      SELECT COUNT(DISTINCT id) AS n FROM (
        SELECT n.id FROM notes n
        WHERE n.user_id = ? AND n.updated_at > ? AND (n.updated_by_gast IS NOT NULL OR COALESCE(n.updated_by, n.user_id) != ?) AND ${NICHT_LIVE_GESEHEN}
        UNION
        SELECT n.id FROM notes n
        JOIN note_shares ns ON ns.note_id = n.id AND ns.user_id = ?
        WHERE (n.updated_at > ? AND (n.updated_by_gast IS NOT NULL OR COALESCE(n.updated_by, n.user_id) != ?) AND ${NICHT_LIVE_GESEHEN}) OR ns.created_at > ?
      )`).get(uid, seit, uid, uid, uid, seit, uid, uid, seit).n
      + db.prepare("SELECT COUNT(*) AS n FROM note_offers WHERE to_user_id = ? AND status = 'pending'").get(uid).n;
    // Gekommene eigene Erinnerungen zählen am Notizen-Menü mit; einzeln ausgewiesen, damit man sie unterscheiden kann
    notizErinnerungen = db.prepare('SELECT COUNT(*) AS n FROM notiz_erinnerungen WHERE user_id = ? AND stand = ? AND stand_am > ?').get(uid, 'ausgeloest', seit).n;
    notes += notizErinnerungen;
  }

  return { bulletin, bestaetigen, nachrichten: nachr, abwesenheit, heute: heuteOffen, abholen, vorrat, tagesnotiz, notes, notizErinnerungen };
}

router.get('/', authenticate, (req, res) => {
  res.json(computeBadgeCounts(getDb(), req.user));
});

router.post('/:topic', authenticate, (req, res) => {
  const { topic } = req.params;
  if (!THEMEN.includes(topic)) return res.status(400).json({ error: 'Unbekanntes Thema' });
  getDb().prepare(
    "INSERT INTO user_seen (user_id, topic, seen_at) VALUES (?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now')) " +
    "ON CONFLICT(user_id, topic) DO UPDATE SET seen_at = strftime('%Y-%m-%d %H:%M:%f', 'now')"
  ).run(req.user.id, topic);
  res.json({ success: true });
});

module.exports = router;
module.exports.getSeenAt = getSeenAt;
module.exports.computeBadgeCounts = computeBadgeCounts;
