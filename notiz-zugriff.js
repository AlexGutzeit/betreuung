// Wer darf eine Notiz sehen — und wie? (aus routes/notes.js herausgezogen, 02.10.2026)
//
// Die Route und der Zeitplaner der Notiz-Erinnerungen (notiz-erinnerungen.js) stellen dieselbe Frage. Damit die
// Antwort nicht an zwei Stellen auseinanderläuft, steht sie hier einmal.
//   'owner'            eigene Notiz
//   'write' | 'read'   Freigabe
//   null               kein Zugriff

function canAccessNote(db, noteId, userId) {
  const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId);
  if (!note) return { note: null, access: null };
  if (note.user_id === userId) return { note, access: 'owner' };
  const share = db.prepare('SELECT permission FROM note_shares WHERE note_id = ? AND user_id = ?').get(noteId, userId);
  if (!share) return { note, access: null };
  return { note, access: share.permission };
}

module.exports = { canAccessNote };
