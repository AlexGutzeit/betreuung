const express = require('express');
const { uploadFehlerText } = require('../fehlertext');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { getDb } = require('../database/init');
const { authenticate, authorize } = require('../middleware/auth');
const { berlinNow, logAudit } = require('../audit');
const rechte = require('../rechte');

const router = express.Router();

// Darf Dokumente verwalten (hochladen, Ordner/Dateien anlegen, ändern, löschen): Leitung, Admin oder
// ein Betreuer mit dem Recht „Dokumente ablegen" — die Regel steht in rechte.js.
const canManageDocs = rechte.nur(rechte.darfHochladen);

const storageDir = path.join(__dirname, '..', 'storage', 'documents');
function ensureStorageDir() { if (!fs.existsSync(storageDir)) fs.mkdirSync(storageDir, { recursive: true }); }

const ALLOWED_EXT = ['.pdf', '.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp', '.png', '.jpg', '.jpeg', '.txt', '.csv', '.md'];
const MIME = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.txt': 'text/plain', '.csv': 'text/csv', '.md': 'text/markdown',
};
const NAME_MAX = 120;
const DEFAULT_STORAGE_LIMIT = 500 * 1024 * 1024;       // Standard, falls nichts eingestellt (500 MB)
const MAX_STORAGE_LIMIT = 1024 * 1024 * 1024 * 1024;   // Obergrenze (1 TB) als Sanity-Schutz
const DEFAULT_FILE_LIMIT = 5 * 1024 * 1024;            // Standard max. Größe pro Datei (5 MB)
const MIN_LIMIT = 1024 * 1024;                         // Untergrenze für beide Limits (1 MB)

function totalUsedBytes(db) {
  return db.prepare('SELECT COALESCE(SUM(size), 0) as total FROM documents').get().total || 0;
}
// Konfigurierbares Gesamt-Speicherlimit aus den Settings (Admin), mit Fallback auf 500 MB
function getStorageLimit(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'doc_storage_limit_bytes'").get();
  const n = row ? parseInt(row.value, 10) : NaN;
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_STORAGE_LIMIT;
  return Math.min(n, MAX_STORAGE_LIMIT);
}
// Konfigurierbares Max. pro Datei (Admin), Fallback 5 MB; eine Datei kann nie größer als der Gesamtspeicher sein.
function getFileLimit(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'doc_file_limit_bytes'").get();
  const n = row ? parseInt(row.value, 10) : NaN;
  const base = (!Number.isFinite(n) || n <= 0) ? DEFAULT_FILE_LIMIT : n;
  return Math.max(MIN_LIMIT, Math.min(base, getStorageLimit(db)));
}

// Upload direkt nach storage/documents/ mit generiertem UUID-Namen (kein User-Pfad)
const storage = multer.diskStorage({
  destination: (req, file, cb) => { ensureStorageDir(); cb(null, storageDir); },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  },
});
function docFileFilter(req, file, cb) {
  const ext = path.extname(file.originalname).toLowerCase();
  if (ALLOWED_EXT.includes(ext)) cb(null, true);
  else cb(new Error('Dateiformat nicht erlaubt (erlaubt: PDF, Word/Excel/PowerPoint, OpenDocument (odt/ods/odp), PNG, JPG, TXT, CSV, Markdown)'));
}
// Multer pro Upload bauen, damit das (konfigurierbare) Pro-Datei-Limit aktuell gelesen wird.
function buildUpload(db) {
  return multer({ storage, limits: { fileSize: getFileLimit(db) }, fileFilter: docFileFilter });
}

// Inhaltspruefung (Magic Bytes): pruefen, ob der echte Dateiinhalt zur Endung passt.
// Faengt umbenannte Dateien ab (z.B. .exe → .pdf), die den reinen Extension-Filter umgehen wuerden.
function headBytes(filePath, n) {
  const buf = Buffer.alloc(n);
  let read = 0;
  const fd = fs.openSync(filePath, 'r');
  try { read = fs.readSync(fd, buf, 0, n, 0); } finally { fs.closeSync(fd); }
  return buf.subarray(0, read);
}
function startsWith(head, sig) {
  if (head.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (head[i] !== sig[i]) return false;
  return true;
}
function isLikelyText(filePath) {
  // Heuristik: erste 8 KB ohne Null-Byte → Text; ein Null-Byte deutet auf Binaerdatei (z.B. .exe) hin
  const head = headBytes(filePath, 8192);
  for (let i = 0; i < head.length; i++) if (head[i] === 0) return false;
  return true;
}
function contentMatchesExt(filePath, ext) {
  const head = headBytes(filePath, 16);
  switch (ext) {
    case '.pdf':  return startsWith(head, [0x25, 0x50, 0x44, 0x46]); // %PDF
    case '.png':  return startsWith(head, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    case '.jpg':
    case '.jpeg': return startsWith(head, [0xFF, 0xD8, 0xFF]);
    // docx/xlsx/pptx (Office Open XML) UND odt/ods/odp (OpenDocument) sind ZIP-Container → PK-Signatur
    case '.docx':
    case '.xlsx':
    case '.pptx':
    case '.odt':
    case '.ods':
    case '.odp':  return startsWith(head, [0x50, 0x4B, 0x03, 0x04])
                      || startsWith(head, [0x50, 0x4B, 0x05, 0x06])
                      || startsWith(head, [0x50, 0x4B, 0x07, 0x08]);
    case '.txt':
    case '.csv':
    case '.md':   return isLikelyText(filePath);
    default:      return false;
  }
}

function folderRow(db, id) {
  return db.prepare('SELECT id, name, parent_id, COALESCE(fuer_eltern, 0) AS fuer_eltern FROM doc_folders WHERE id = ?').get(id);
}

// ── Was Eltern sehen ──────────────────────────────────────────────────────────────────────────
// Die Ablage gehört dem Team. Eltern sehen nur, was in einem Ordner der OBERSTEN Ebene liegt, der
// ausdrücklich „für Eltern sichtbar" ist — samt allem darunter. Der Haken steht also an genau einer
// Stelle je Ast; ein Unterordner kann nicht versehentlich mehr oder weniger zeigen als sein Ast.
// Dateien direkt in der obersten Ebene sehen Eltern nie.
function wurzelVon(db, folderId) {
  let cur = folderId ? folderRow(db, folderId) : null;
  const guard = new Set();
  while (cur && cur.parent_id && !guard.has(cur.id)) { guard.add(cur.id); cur = folderRow(db, cur.parent_id); }
  return cur;
}
function fuerElternSichtbar(db, folderId) {
  const w = wurzelVon(db, folderId);
  return !!(w && w.fuer_eltern);
}
// Darf dieses Konto den Ordner (null = oberste Ebene) sehen?
const darfOrdnerSehen = (db, user, folderId) => rechte.istTeam(user) || folderId === null || fuerElternSichtbar(db, folderId);
// Breadcrumb von Wurzel bis zum aktuellen Ordner
function buildBreadcrumb(db, folderId) {
  const crumbs = [];
  let cur = folderId ? folderRow(db, folderId) : null;
  const guard = new Set();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    crumbs.unshift({ id: cur.id, name: cur.name });
    cur = cur.parent_id ? folderRow(db, cur.parent_id) : null;
  }
  return crumbs;
}

// Inhalt eines Ordners (oder der obersten Ebene) — das Team alles, Eltern die für sie sichtbaren Äste
router.get('/', authenticate, (req, res) => {
  const db = getDb();
  const folderId = req.query.folder_id ? Number(req.query.folder_id) : null;
  const team = rechte.istTeam(req.user);
  // Für Eltern gibt es einen nicht sichtbaren Ordner nicht (404, nicht 403)
  if (folderId && (!folderRow(db, folderId) || !darfOrdnerSehen(db, req.user, folderId))) {
    return res.status(404).json({ error: 'Ordner nicht gefunden' });
  }
  const folders = db.prepare(`
    SELECT f.id, f.name, f.parent_id, COALESCE(f.fuer_eltern, 0) AS fuer_eltern, f.created_at, u.name as created_by_name,
           (SELECT COUNT(*) FROM doc_folders sf WHERE sf.parent_id = f.id) as subfolder_count,
           (SELECT COUNT(*) FROM documents d WHERE d.folder_id = f.id) as document_count
    FROM doc_folders f LEFT JOIN users u ON f.created_by = u.id
    WHERE f.parent_id IS ?${(!team && folderId === null) ? ' AND COALESCE(f.fuer_eltern, 0) = 1' : ''}
    ORDER BY f.name COLLATE NOCASE
  `).all(folderId);
  const documents = db.prepare(`
    SELECT d.id, d.folder_id, d.original_name, d.title, d.mime, d.size, d.uploaded_at,
           u.name as uploaded_by_name
    FROM documents d LEFT JOIN users u ON d.uploaded_by = u.id
    WHERE d.folder_id IS ?
    ORDER BY COALESCE(NULLIF(d.title,''), d.original_name) COLLATE NOCASE
  `).all(folderId);
  res.json({
    folder: folderId ? folderRow(db, folderId) : null,
    breadcrumb: buildBreadcrumb(db, folderId),
    // Lose Dateien der obersten Ebene sind Sache des Teams
    folders, documents: (!team && folderId === null) ? [] : documents,
    // Ob der Ast, in dem man steht, für Eltern sichtbar ist — das Team sieht es in jedem Ordner angezeigt
    fuer_eltern: folderId ? fuerElternSichtbar(db, folderId) : false,
    ...(team ? { storage: { used: totalUsedBytes(db), limit: getStorageLimit(db), fileLimit: getFileLimit(db) } } : {}),
  });
});

// Alle Ordner flach (für den Verschieben-Auswahlbaum) — nur das Team
router.get('/folders/all', authenticate, rechte.nurTeam, (req, res) => {
  const db = getDb();
  const folders = db.prepare('SELECT id, name, parent_id FROM doc_folders ORDER BY name COLLATE NOCASE').all();
  res.json({ folders });
});

// Ordner anlegen (chef + admin)
router.post('/folders', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const parentId = req.body.parent_id ? Number(req.body.parent_id) : null;
  if (!name) return res.status(400).json({ error: 'Name erforderlich' });
  if (name.length > NAME_MAX) return res.status(400).json({ error: `Name zu lang (max. ${NAME_MAX})` });
  if (parentId && !folderRow(db, parentId)) return res.status(400).json({ error: 'Übergeordneter Ordner nicht gefunden' });
  // „Für Eltern sichtbar" gibt es nur in der obersten Ebene (siehe oben)
  const fuerEltern = (!parentId && req.body.fuer_eltern) ? 1 : 0;
  const r = db.prepare('INSERT INTO doc_folders (name, parent_id, fuer_eltern, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(name, parentId, fuerEltern, req.user.id, berlinNow());
  if (fuerEltern) logAudit(db, { userId: req.user.id, username: req.user.username, action: 'ordner_freigabe', details: `Ordner „${name}" für Eltern sichtbar angelegt`, ip: req.ip });
  res.status(201).json({ folder: folderRow(db, r.lastInsertRowid) });
});

// Ordner umbenennen (chef + admin)
router.put('/folders/:id', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  const folder = folderRow(db, req.params.id);
  if (!folder) return res.status(404).json({ error: 'Ordner nicht gefunden' });
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name) return res.status(400).json({ error: 'Name erforderlich' });
  if (name.length > NAME_MAX) return res.status(400).json({ error: `Name zu lang (max. ${NAME_MAX})` });
  // Freigabe für Eltern: nur in der obersten Ebene, und jede Änderung steht im Protokoll — damit später
  // nachvollziehbar ist, seit wann Eltern einen Ordner sehen konnten.
  let fuerEltern = folder.fuer_eltern;
  if (req.body.fuer_eltern !== undefined && !folder.parent_id) fuerEltern = req.body.fuer_eltern ? 1 : 0;
  db.prepare('UPDATE doc_folders SET name = ?, fuer_eltern = ? WHERE id = ?').run(name, fuerEltern, req.params.id);
  if (fuerEltern !== folder.fuer_eltern) {
    logAudit(db, { userId: req.user.id, username: req.user.username, action: 'ordner_freigabe',
      details: `Ordner „${name}": für Eltern ${fuerEltern ? 'sichtbar' : 'nicht mehr sichtbar'}`, ip: req.ip });
  }
  res.json({ folder: folderRow(db, req.params.id) });
});

// Ordner verschieben (chef + admin) — mit Schutz gegen Verschieben in sich selbst/Unterordner
router.put('/folders/:id/move', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  const folder = folderRow(db, req.params.id);
  if (!folder) return res.status(404).json({ error: 'Ordner nicht gefunden' });
  const target = req.body.parent_id ? Number(req.body.parent_id) : null;
  if (target) {
    if (!folderRow(db, target)) return res.status(400).json({ error: 'Zielordner nicht gefunden' });
    const subtree = collectFolderIds(db, folder.id); // Ordner + alle Nachkommen
    if (subtree.includes(target)) {
      return res.status(400).json({ error: 'Ordner kann nicht in sich selbst oder einen Unterordner verschoben werden' });
    }
  }
  // Wandert ein freigegebener Ordner in einen anderen hinein, gilt dort die Freigabe des neuen Astes —
  // sein eigener Haken hätte keine Wirkung mehr und wird deshalb entfernt (sonst käme er beim
  // Zurückschieben in die oberste Ebene unbemerkt wieder zum Tragen).
  db.prepare('UPDATE doc_folders SET parent_id = ?, fuer_eltern = CASE WHEN ? IS NULL THEN fuer_eltern ELSE 0 END WHERE id = ?').run(target, target, folder.id);
  res.json({ success: true });
});

// Alle Ordner-IDs eines Teilbaums (inkl. Wurzel) sammeln
function collectFolderIds(db, rootId) {
  const ids = [rootId];
  let frontier = [rootId];
  while (frontier.length) {
    const ph = frontier.map(() => '?').join(',');
    const children = db.prepare(`SELECT id FROM doc_folders WHERE parent_id IN (${ph})`).all(...frontier).map(r => r.id);
    frontier = children;
    ids.push(...children);
  }
  return ids;
}

// Ordner rekursiv löschen (chef + admin) — inkl. Unterordner, Dokumente und Dateien
router.delete('/folders/:id', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  const folder = folderRow(db, req.params.id);
  if (!folder) return res.status(404).json({ error: 'Ordner nicht gefunden' });
  const ids = collectFolderIds(db, folder.id);
  const ph = ids.map(() => '?').join(',');
  const files = db.prepare(`SELECT stored_name FROM documents WHERE folder_id IN (${ph})`).all(...ids);
  for (const f of files) { try { fs.unlinkSync(path.join(storageDir, f.stored_name)); } catch (_) {} }
  db.prepare(`DELETE FROM documents WHERE folder_id IN (${ph})`).run(...ids);
  db.prepare(`DELETE FROM doc_folders WHERE id IN (${ph})`).run(...ids);
  res.json({ success: true });
});

// Datei hochladen (chef + admin)
router.post('/upload', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  buildUpload(db).single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const maxMb = (getFileLimit(db) / (1024 * 1024)).toFixed(getFileLimit(db) % (1024 * 1024) ? 1 : 0);
        return res.status(400).json({ error: `Datei zu groß (max. ${maxMb} MB pro Datei).` });
      }
      // Rohtext (englisch, mit Serverpfad) nur ins Protokoll — R9
      if (err.code && err.name !== 'MulterError') console.error('Dokument hochladen:', err);
      return res.status(400).json({ error: uploadFehlerText(err) });
    }
    if (!req.file) return res.status(400).json({ error: 'Keine Datei hochgeladen' });
    const ext = path.extname(req.file.originalname).toLowerCase();
    // Inhaltspruefung: Dateiinhalt muss zur Endung passen (faengt getarnte Dateien ab)
    if (!contentMatchesExt(req.file.path, ext)) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
      return res.status(400).json({ error: 'Dateiinhalt passt nicht zum Format — Datei abgelehnt' });
    }
    // Gesamt-Speicherlimit der Ablage pruefen (konfigurierbar)
    const limitBytes = getStorageLimit(db);
    const used = totalUsedBytes(db);
    if (used + req.file.size > limitBytes) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
      const limitMb = (limitBytes / (1024 * 1024)).toFixed(limitBytes % (1024 * 1024) ? 1 : 0);
      const freeMb = Math.max(0, (limitBytes - used) / (1024 * 1024));
      return res.status(400).json({ error: `Speicherlimit der Dokumenten-Ablage erreicht (${limitMb} MB). Noch frei: ${freeMb.toFixed(1)} MB.` });
    }
    const folderId = req.body.folder_id ? Number(req.body.folder_id) : null;
    if (folderId && !folderRow(db, folderId)) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
      return res.status(400).json({ error: 'Ordner nicht gefunden' });
    }
    let title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (title.length > NAME_MAX) title = title.slice(0, NAME_MAX);
    const r = db.prepare(`
      INSERT INTO documents (folder_id, original_name, stored_name, mime, size, title, uploaded_by, uploaded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(folderId, req.file.originalname.slice(0, 255), req.file.filename, MIME[ext] || 'application/octet-stream',
      req.file.size, title, req.user.id, berlinNow());
    const doc = db.prepare('SELECT id, folder_id, original_name, title, mime, size, uploaded_at FROM documents WHERE id = ?').get(r.lastInsertRowid);
    res.status(201).json({ document: doc });
  });
});

// Beide Limits setzen (Gesamtspeicher + max. Dateigröße) — nur Admin. MUSS vor PUT '/:id' stehen.
// Wert+Einheit je Limit; "," und "." erlaubt. Pro-Datei wird auf das Gesamtlimit gedeckelt.
router.put('/limits', authenticate, authorize('admin'), (req, res) => {
  const db = getDb();
  const parse = (v) => (typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v);
  const toBytes = (v, unit) => Math.round(v * (unit === 'GB' ? 1024 * 1024 * 1024 : 1024 * 1024));

  const sVal = parse(req.body.storageValue);
  const fVal = parse(req.body.fileValue);
  if (!Number.isFinite(sVal) || sVal <= 0 || !Number.isFinite(fVal) || fVal <= 0) {
    return res.status(400).json({ error: 'Bitte für beide Limits eine gültige Zahl größer 0 eingeben' });
  }
  let storageBytes = toBytes(sVal, req.body.storageUnit === 'GB' ? 'GB' : 'MB');
  let fileBytes = toBytes(fVal, req.body.fileUnit === 'GB' ? 'GB' : 'MB');
  if (storageBytes < MIN_LIMIT) storageBytes = MIN_LIMIT;
  if (storageBytes > MAX_STORAGE_LIMIT) return res.status(400).json({ error: 'Gesamtlimit zu groß (max. 1024 GB)' });
  if (fileBytes < MIN_LIMIT) fileBytes = MIN_LIMIT;
  if (fileBytes > storageBytes) {
    return res.status(400).json({ error: 'Max. Dateigröße darf das Gesamtlimit nicht überschreiten' });
  }

  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('doc_storage_limit_bytes', ?)").run(String(storageBytes));
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('doc_file_limit_bytes', ?)").run(String(fileBytes));
  const mb = (b) => (b / (1024 * 1024)).toFixed(b % (1024 * 1024) ? 1 : 0);
  logAudit(db, { userId: req.user.id, username: req.user.username, action: 'settings_update',
    details: `Dokument-Limits: Gesamt ${mb(storageBytes)} MB, pro Datei ${mb(fileBytes)} MB`, ip: req.ip });
  res.json({ limit: storageBytes, fileLimit: fileBytes, used: totalUsedBytes(db) });
});

// Dokument umbenennen / Metadaten ändern (chef + admin)
// Beim Umbenennen bleibt die urspruengliche Dateiendung erhalten (kein Format-Umtarnen moeglich).
router.put('/:id', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });

  let newOriginal = doc.original_name;
  if (typeof req.body.name === 'string') {
    const ext = path.extname(doc.original_name); // Original-Endung beibehalten
    let base = path.basename(req.body.name.trim(), path.extname(req.body.name.trim()));
    base = base.replace(/[\\/\r\n\t"]/g, '').trim().slice(0, 200);
    if (!base) return res.status(400).json({ error: 'Name erforderlich' });
    newOriginal = base + ext;
  }
  let title = typeof req.body.title === 'string' ? req.body.title.trim().slice(0, NAME_MAX) : doc.title;
  db.prepare('UPDATE documents SET original_name = ?, title = ? WHERE id = ?').run(newOriginal, title, req.params.id);
  res.json({ document: db.prepare('SELECT id, folder_id, original_name, title, mime, size, uploaded_at FROM documents WHERE id = ?').get(req.params.id) });
});

// Dokument in anderen Ordner verschieben (chef + admin)
router.put('/:id/move', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  const doc = db.prepare('SELECT id FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });
  const target = req.body.folder_id ? Number(req.body.folder_id) : null;
  if (target && !folderRow(db, target)) return res.status(400).json({ error: 'Zielordner nicht gefunden' });
  db.prepare('UPDATE documents SET folder_id = ? WHERE id = ?').run(target, req.params.id);
  res.json({ success: true });
});

// Dokument löschen (chef + admin)
router.delete('/:id', authenticate, canManageDocs, (req, res) => {
  const db = getDb();
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });
  try { fs.unlinkSync(path.join(storageDir, doc.stored_name)); } catch (_) {}
  db.prepare('DELETE FROM documents WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// Datei herunterladen — immer als Attachment, nie inline. Eltern nur aus den für sie sichtbaren Ästen;
// die Prüfung steht HIER noch einmal, weil die Nummer eines Dokuments leicht zu raten ist.
router.get('/:id/download', authenticate, (req, res) => {
  const db = getDb();
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc || (!rechte.istTeam(req.user) && !fuerElternSichtbar(db, doc.folder_id))) return res.status(404).json({ error: 'Dokument nicht gefunden' });
  const filePath = path.resolve(storageDir, doc.stored_name);
  if (!filePath.startsWith(path.resolve(storageDir) + path.sep) || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Datei nicht gefunden' });
  }
  // Anzeigename bereinigen (keine Quotes/Steuerzeichen im Header)
  const safeName = (doc.original_name || 'dokument').replace(/[\r\n"\\]/g, '_');
  res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(doc.original_name || 'dokument')}`);
  res.setHeader('Content-Length', doc.size || fs.statSync(filePath).size);
  fs.createReadStream(filePath).pipe(res);
});

module.exports = router;
