// Protokoll (Audit-Log): wer hat wann was getan.
// logAudit schreibt sicherheits- und betriebsrelevante Ereignisse in audit_logs — nur der Admin liest sie.
// Grundsatz für die Aufrufer: Ins Protokoll gehört, DASS etwas geschah und an wem — keine Passwörter,
// keine Gesundheitsangaben, keine Nachrichtentexte, keine Telefonnummern.

// Zeitstempel "YYYY-MM-DD HH:MM:SS" in Europe/Berlin (beruecksichtigt Sommer-/Winterzeit).
// SQLites strftime('now') liefert UTC — daher erzeugen wir die Zeit explizit in JS.
// Die Rechnung selbst steht seit dem 06.09.2026 in zeit.js, damit es sie nur EINMAL gibt.
const { berlinJetzt } = require('./zeit');
function berlinNow() {
  return berlinJetzt();
}

// Protokolliert ein Ereignis in audit_logs.
// opts: { userId, username, action, details, ip }
// Der Benutzername wird auf AUDIT_NAME_MAX Zeichen gekuerzt (P3): Bei einer Fehlanmeldung ist er
// frei getippt und kam ungekuerzt ins Protokoll — ohne Anmeldung liess sich die Datenbank so mit
// 90 000 Zeichen je Versuch fuellen. Die Laenge des Originals bleibt als Hinweis stehen.
const AUDIT_NAME_MAX = 100;
function auditName(name) {
  const s = typeof name === 'string' ? name : (name === null || name === undefined ? '' : String(name));
  return s.length > AUDIT_NAME_MAX ? s.slice(0, AUDIT_NAME_MAX) + `… (${s.length} Zeichen)` : s;
}

function logAudit(db, opts) {
  const o = opts || {};
  let details = o.details;
  if (details !== null && details !== undefined && typeof details !== 'string') {
    try { details = JSON.stringify(details); } catch (_) { details = String(details); }
  }
  try {
    db.prepare(
      'INSERT INTO audit_logs (ts, user_id, username, action, details, ip) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(berlinNow(), o.userId || null, auditName(o.username), o.action, details || '', o.ip || '');
  } catch (e) {
    console.error('audit_logs konnte nicht geschrieben werden:', e.message);
  }
}

module.exports = { logAudit, auditName, AUDIT_NAME_MAX, berlinNow };
