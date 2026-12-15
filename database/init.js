const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'betreuung.db'));

let db;
let SQL;

// Atomar schreiben: erst in eine Temp-Datei (im selben Verzeichnis), dann umbenennen.
// Bei Crash/Stromausfall waehrend des Schreibens bleibt die Zieldatei unversehrt.
// Gemeinsame Quelle fuer Autosave (saveToFile) UND Backup-Restore (routes/backup.js).
function writeFileAtomic(targetPath, buffer) {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = targetPath + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, targetPath); // POSIX-rename ist atomar (gleiches Dateisystem)
  } catch (e) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) {}
    throw e;
  }
}

function saveToFile() {
  if (!db) return;
  writeFileAtomic(DB_PATH, Buffer.from(db.export()));
}

// Autosave alle 5 Sekunden wenn Änderungen vorliegen
let dirty = false;
function markDirty() { dirty = true; }
setInterval(() => {
  if (!dirty) return;
  try {
    saveToFile();
    dirty = false; // nur bei Erfolg zuruecksetzen -> sonst Retry im naechsten Intervall
  } catch (e) {
    console.error('Autosave fehlgeschlagen, Retry in 5s:', e.message);
  }
}, 5000);

// Wrapper um sql.js-DB mit better-sqlite3-ähnlicher API
function wrapDb(rawDb) {
  const wrapper = {
    _db: rawDb,

    prepare(sql) {
      return {
        _sql: sql,
        _db: rawDb,
        run(...params) {
          rawDb.run(sql, params);
          markDirty();
          const lastId = rawDb.exec("SELECT last_insert_rowid() as id")[0]?.values[0][0];
          const changes = rawDb.getRowsModified();
          return { lastInsertRowid: lastId, changes };
        },
        get(...params) {
          const stmt = rawDb.prepare(sql);
          stmt.bind(params);
          if (stmt.step()) {
            const cols = stmt.getColumnNames();
            const vals = stmt.get();
            stmt.free();
            const row = {};
            cols.forEach((c, i) => { row[c] = vals[i]; });
            return row;
          }
          stmt.free();
          return undefined;
        },
        all(...params) {
          const results = [];
          const stmt = rawDb.prepare(sql);
          stmt.bind(params);
          while (stmt.step()) {
            const cols = stmt.getColumnNames();
            const vals = stmt.get();
            const row = {};
            cols.forEach((c, i) => { row[c] = vals[i]; });
            results.push(row);
          }
          stmt.free();
          return results;
        }
      };
    },

    exec(sql) {
      rawDb.run(sql);
      markDirty();
    },

    pragma(p) {
      try { rawDb.run('PRAGMA ' + p); } catch (e) {}
    },

    transaction(fn) {
      return (...args) => {
        rawDb.run('BEGIN TRANSACTION');
        try {
          const result = fn(...args);
          rawDb.run('COMMIT');
          markDirty();
          return result;
        } catch (e) {
          rawDb.run('ROLLBACK');
          throw e;
        }
      };
    },

    close() {
      saveToFile();
      rawDb.close();
    },

    export() {
      return rawDb.export();
    }
  };
  return wrapper;
}

function getDb() {
  if (!db) throw new Error('Datenbank nicht initialisiert. Rufe zuerst initDatabase() auf.');
  return db;
}

function closeDb() {
  if (db) {
    saveToFile();
    db._db.close();
    db = null;
  }
}

function setDb(newDb) {
  db = newDb;
}

// ================================================================
// Schema
// ================================================================
// Diese App beginnt ohne Altbestand: Es gibt EIN Schema und keine Kette von Umstellungen. Damit das so
// bleibt, gilt für jede spätere Änderung:
//   * Neue Tabelle  → unten als CREATE TABLE IF NOT EXISTS ergänzen.
//   * Neue Spalte   → in die CREATE-Anweisung UND als `spalteSichern(...)` am Ende von schemaSichern().
//                     Sonst fehlt sie in jeder Datenbank, die es schon gibt, und in jeder älteren Sicherung.
//   * Spalte entfällt → aus der CREATE-Anweisung streichen UND als `spalteEntfernen(...)` ans Ende von schemaSichern().
//   * Neuer Verweis → in reste.js einordnen (tests/reste.js prüft das).
// schemaSichern() ist idempotent und läuft an ZWEI Stellen: beim Start und beim Zurückspielen einer
// Sicherung (datenbankVorbereiten) — eine ältere Sicherung wird dabei auf den heutigen Stand gehoben.
//
// Zeitstempel aus SQL (`strftime('now')`) sind UTC und werden nur gegen ihresgleichen verglichen (Zähler,
// user_seen). Kalendertage (`datum`, `von`, `bis`) und Uhrzeiten sind deutsche Ortszeit — siehe zeit.js.
const JETZT = "strftime('%Y-%m-%d %H:%M:%f', 'now')";

const ROLLEN = ['admin', 'leitung', 'betreuer', 'eltern'];

function spalteSichern(targetDb, tabelle, spalte, ddl) {
  const da = targetDb.prepare(`PRAGMA table_info(${tabelle})`).all().some(c => c.name === spalte);
  if (!da) targetDb.exec(`ALTER TABLE ${tabelle} ADD COLUMN ${spalte} ${ddl}`);
}

function spalteEntfernen(targetDb, tabelle, spalte) {
  const da = targetDb.prepare(`PRAGMA table_info(${tabelle})`).all().some(c => c.name === spalte);
  if (da) targetDb.exec(`ALTER TABLE ${tabelle} DROP COLUMN ${spalte}`);
}

function schemaSichern(targetDb) {
  const { SPALTEN_SQL } = require('../erinnerungen');
  targetDb.exec(`
    -- ── Konten ────────────────────────────────────────────────────────────────────────────────
    -- Rollen: admin (Technik), leitung (die Tagespflegeperson — Herrin über die Daten), betreuer
    -- (weitere Kraft, Vertretung), eltern. Kinder haben KEIN Konto; sie sind Datensätze (kinder).
    -- familie_id: nur bei Eltern gesetzt — darüber sehen sie ihre Kinder, und nur diese.
    -- can_*: Einzelrechte für Betreuer (Leitung und Admin haben sie über die Rolle).
    -- passwort_selbst: 0 = das Passwort hat jemand anderes vergeben (Startpasswort, Zurücksetzen).
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'leitung', 'betreuer', 'eltern')),
      familie_id INTEGER,
      can_bulletin INTEGER DEFAULT 0,
      can_termine INTEGER DEFAULT 0,
      can_upload INTEGER DEFAULT 0,
      can_kinder INTEGER DEFAULT 0,
      passwort_selbst INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      deactivated_at TEXT,
      deactivated_by INTEGER,
      created_at TEXT DEFAULT (${JETZT})
    );
    CREATE INDEX IF NOT EXISTS idx_users_familie ON users(familie_id);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS user_seen (
      user_id INTEGER NOT NULL,
      topic   TEXT NOT NULL,
      seen_at TEXT DEFAULT (${JETZT}),
      PRIMARY KEY (user_id, topic),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_sitzung (
      user_id  INTEGER PRIMARY KEY,
      stand    INTEGER NOT NULL DEFAULT 0,
      geaendert TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT DEFAULT (${JETZT}),
      user_id INTEGER,
      username TEXT DEFAULT '',
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      ip TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts);

    -- Zwei-Faktor-Anmeldung (zweifaktor.js)
    CREATE TABLE IF NOT EXISTS twofa_secrets (
      user_id      INTEGER PRIMARY KEY,
      secret_enc   TEXT NOT NULL,
      pending_enc  TEXT,
      aktiv        INTEGER DEFAULT 1,
      confirmed_at TEXT,
      last_step    INTEGER DEFAULT 0,
      eigen_modus  TEXT,
      created_at   TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS twofa_devices (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id      INTEGER NOT NULL,
      token_hash   TEXT NOT NULL UNIQUE,
      user_agent   TEXT DEFAULT '',
      last_ip      TEXT DEFAULT '',
      confirmed_at TEXT NOT NULL,
      last_used_at TEXT,
      created_at   TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_twofa_devices_user ON twofa_devices(user_id);

    CREATE TABLE IF NOT EXISTS user_avatars (
      user_id    INTEGER PRIMARY KEY,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Kontaktliste: was jemand von sich aus für die anderen freigibt (routes/kontakte.js).
    -- zeigen: Eltern stehen NUR mit diesem Haken in der Liste; das Team steht immer darin.
    CREATE TABLE IF NOT EXISTS kontakt_profil (
      user_id         INTEGER PRIMARY KEY,
      zeigen          INTEGER DEFAULT 0,
      info            TEXT,
      telefon         TEXT,
      telefon_zeigen  INTEGER DEFAULT 0,
      email           TEXT,
      email_zeigen    INTEGER DEFAULT 0,
      geaendert       TEXT,
      -- Der eigene Geburtstag als 'MM-TT' (bewusst ohne Jahr) — im Kalender für alle nur mit eigenem Haken
      geburtstag        TEXT,
      geburtstag_zeigen INTEGER DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Web-Push. push_prefs: je Kategorie ein Schalter, fehlende Zeile = alles an (push.js, KATEGORIEN).
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      endpoint   TEXT NOT NULL UNIQUE,
      p256dh     TEXT NOT NULL,
      auth       TEXT NOT NULL,
      user_agent TEXT DEFAULT '',
      created_at TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS push_prefs (
      user_id     INTEGER PRIMARY KEY,
      bulletin    INTEGER DEFAULT 1,
      nachrichten INTEGER DEFAULT 1,
      termine     INTEGER DEFAULT 1,
      abwesenheit INTEGER DEFAULT 1,
      abholen     INTEGER DEFAULT 1,
      vorrat      INTEGER DEFAULT 1,
      tagesnotiz  INTEGER DEFAULT 1,
      notes       INTEGER DEFAULT 1,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Empfänger der verschlüsselten Sicherungen (nur ÖFFENTLICHE Schlüssel), siehe routes/backup.js
    CREATE TABLE IF NOT EXISTS backup_empfaenger (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT NOT NULL,
      pubkey       TEXT NOT NULL,
      created_at   TEXT DEFAULT (${JETZT}),
      created_by   INTEGER,
      geprueft_am  TEXT,
      geprueft_von INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_backup_empfaenger_name ON backup_empfaenger(LOWER(name));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_backup_empfaenger_key  ON backup_empfaenger(pubkey);

    -- ── Aushänge (Schwarzes Brett) ────────────────────────────────────────────────────────────
    -- art: 'info' oder 'krankheit' (Hinweis auf eine Erkrankung in der Gruppe, OHNE Namen).
    -- bestaetigen: 1 = die Eltern sollen „zur Kenntnis genommen" antippen.
    -- nur_team: 1 = Eltern sehen ihn nicht.
    CREATE TABLE IF NOT EXISTS bulletin_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_by INTEGER NOT NULL,
      title TEXT NOT NULL,
      text TEXT DEFAULT '',
      art TEXT NOT NULL DEFAULT 'info',
      bestaetigen INTEGER DEFAULT 0,
      nur_team INTEGER DEFAULT 0,
      event_date TEXT,
      auto_delete_date TEXT,
      created_at TEXT DEFAULT (${JETZT}),
      updated_at TEXT DEFAULT (${JETZT}),
      updated_by INTEGER,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );
    -- Wer hat einen Aushang gesehen bzw. bestätigt. Zählt nur, wenn der Zeitpunkt NACH der letzten
    -- inhaltlichen Änderung liegt (updated_at) — ein geänderter Aushang gilt wieder als ungelesen.
    CREATE TABLE IF NOT EXISTS bulletin_gelesen (
      entry_id     INTEGER NOT NULL,
      user_id      INTEGER NOT NULL,
      gelesen_am   TEXT,
      bestaetigt_am TEXT,
      PRIMARY KEY (entry_id, user_id),
      FOREIGN KEY (entry_id) REFERENCES bulletin_entries(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- ── Notizen (nur Team): gemeinsames Dokument, Freigaben, Gäste, Erinnerungen ──────────────
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      title TEXT NOT NULL,
      body TEXT DEFAULT '',
      body_delta TEXT,
      ydoc BLOB,
      created_at TEXT DEFAULT (${JETZT}),
      updated_at TEXT DEFAULT (${JETZT}),
      updated_by INTEGER,
      updated_by_gast TEXT,
      editing_by INTEGER,
      editing_since TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS note_shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      permission TEXT NOT NULL DEFAULT 'read',
      created_at TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(note_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS note_offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id INTEGER NOT NULL,
      from_user_id INTEGER NOT NULL,
      to_user_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
      FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(note_id, to_user_id)
    );
    CREATE TABLE IF NOT EXISTS note_gesehen (
      user_id INTEGER NOT NULL, note_id INTEGER NOT NULL, gesehen_am TEXT NOT NULL,
      PRIMARY KEY (user_id, note_id)
    );
    CREATE TABLE IF NOT EXISTS note_gaeste (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      permission TEXT NOT NULL DEFAULT 'read',
      token TEXT NOT NULL UNIQUE,
      pw_hash TEXT NOT NULL,
      pw_stand INTEGER NOT NULL DEFAULT 1,
      ablauf TEXT,
      fehlversuche INTEGER NOT NULL DEFAULT 0,
      gesperrt_bis INTEGER,
      zuletzt_da TEXT,
      created_by INTEGER,
      created_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_note_gaeste_note ON note_gaeste(note_id);
    CREATE TABLE IF NOT EXISTS notiz_erinnerungen (${SPALTEN_SQL('note_id')},
      FOREIGN KEY (note_id) REFERENCES notes(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_notiz_erinnerungen_stand ON notiz_erinnerungen(stand, um);
    CREATE INDEX IF NOT EXISTS idx_notiz_erinnerungen_wer ON notiz_erinnerungen(user_id, note_id);

    -- ── Dokumente ─────────────────────────────────────────────────────────────────────────────
    -- fuer_eltern: 1 = Eltern sehen diesen Ordner (und alles darunter). Sonst nur das Team.
    CREATE TABLE IF NOT EXISTS doc_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      parent_id INTEGER,
      fuer_eltern INTEGER DEFAULT 0,
      created_by INTEGER,
      created_at TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (parent_id) REFERENCES doc_folders(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_id INTEGER,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime TEXT DEFAULT '',
      size INTEGER DEFAULT 0,
      title TEXT DEFAULT '',
      uploaded_by INTEGER,
      uploaded_at TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (folder_id) REFERENCES doc_folders(id) ON DELETE CASCADE,
      FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
    );

    -- ── Familien und Kinder ───────────────────────────────────────────────────────────────────
    -- Eine Familie bündelt Kinder und Elternkonten. Sie ist die Einheit für den Nachrichten-Faden,
    -- die Lesebestätigung eines Aushangs und die Zusage zu einem Termin.
    -- deleted_at: im Papierkorb (wiederherstellbar) — Kinder und Elternkonten ruhen dann mit.
    CREATE TABLE IF NOT EXISTS familien (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      notiz TEXT DEFAULT '',
      created_at TEXT DEFAULT (${JETZT}),
      deleted_at TEXT,
      deleted_by INTEGER
    );

    -- zeiten: gebuchte Betreuungszeit je Wochentag als JSON, { "1": ["08:00","15:00"], … } (1 = Montag).
    --         Leer = keine festen Zeiten hinterlegt (dann gilt jeder Werktag als Betreuungstag).
    -- einwilligungen: JSON-Liste der erteilten Einwilligungen (Texte aus den Einstellungen).
    -- betreuung_von / betreuung_bis: erster und letzter Betreuungstag; außerhalb zählt das Kind nicht mit.
    -- geburtstag_zeigen: Die ELTERN haben freigegeben, dass der Geburtstag ihres Kindes im Kalender für alle steht
    --   (andere Familien, Bezugspersonen). Ohne Freigabe sehen ihn nur die Eltern selbst und das Team.
    CREATE TABLE IF NOT EXISTS kinder (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      familie_id INTEGER NOT NULL,
      vorname TEXT NOT NULL,
      nachname TEXT DEFAULT '',
      geburtsdatum TEXT,
      betreuung_von TEXT,
      betreuung_bis TEXT,
      zeiten TEXT DEFAULT '',
      allergien TEXT DEFAULT '',
      hinweise TEXT DEFAULT '',
      arzt TEXT DEFAULT '',
      einwilligungen TEXT DEFAULT '',
      geburtstag_zeigen INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (${JETZT}),
      updated_at TEXT DEFAULT (${JETZT}),
      deleted_at TEXT,
      deleted_by INTEGER,
      FOREIGN KEY (familie_id) REFERENCES familien(id)
    );
    CREATE INDEX IF NOT EXISTS idx_kinder_familie ON kinder(familie_id);

    -- Bezugspersonen einer Familie: Oma, Onkel, Nachbarin, Freund der Familie — wer das Kind abholen darf
    -- oder im Notfall angerufen wird. MIT oder OHNE Zugang zur App:
    --   user_id NULL  = nur ein Eintrag (Name, Telefon, „darf abholen");
    --   user_id gesetzt = dieses Konto ist mit der Familie verbunden und darf dort, was angehakt ist.
    -- Ein Konto kann so zu MEHREREN Familien gehören (Eltern in der einen — users.familie_id —, Bezugsperson
    -- in anderen). Eltern dürfen in ihrer Familie alles; für Bezugspersonen gelten die Haken r_* (vergibt das Team).
    -- „gesundheit" — sieht Allergien, Hinweise, Kinderarzt — ist KEIN Recht vom Team, sondern eine Freigabe der
    -- Eltern (wie „abholen" und „notfall" ihre Auskunft); Vorgabe nein.
    -- Die Regeln dazu stehen in rechte.js (verbindungen, BEZUG_RECHTE, BEZUG_FREIGABEN).
    CREATE TABLE IF NOT EXISTS bezugspersonen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      familie_id INTEGER NOT NULL,
      user_id INTEGER,
      name TEXT NOT NULL DEFAULT '',
      beziehung TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      notiz TEXT DEFAULT '',
      abholen INTEGER DEFAULT 1,
      notfall INTEGER DEFAULT 0,
      gesundheit INTEGER DEFAULT 0,
      r_kalender INTEGER DEFAULT 1,
      r_aushang INTEGER DEFAULT 1,
      r_melden INTEGER DEFAULT 0,
      r_nachrichten INTEGER DEFAULT 0,
      r_tagesnotiz INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (${JETZT}),
      created_by INTEGER,
      updated_at TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (familie_id) REFERENCES familien(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bezug_familie ON bezugspersonen(familie_id);
    CREATE INDEX IF NOT EXISTS idx_bezug_user ON bezugspersonen(user_id);

    -- Krank / Urlaub / sonstiges je Kind. Eine MITTEILUNG, kein Antrag: Es gibt nichts zu genehmigen.
    -- gesehen_am/_von: das Team hat sie zur Kenntnis genommen (Zähler am Menü).
    CREATE TABLE IF NOT EXISTS kind_abwesenheit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind_id INTEGER NOT NULL,
      art TEXT NOT NULL CHECK(art IN ('krank', 'urlaub', 'sonstiges')),
      von TEXT NOT NULL,
      bis TEXT NOT NULL,
      kommentar TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT DEFAULT (${JETZT}),
      updated_at TEXT DEFAULT (${JETZT}),
      updated_by INTEGER,
      gesehen_am TEXT,
      gesehen_von INTEGER,
      deleted_at TEXT,
      deleted_by INTEGER,
      FOREIGN KEY (kind_id) REFERENCES kinder(id)
    );
    CREATE INDEX IF NOT EXISTS idx_kind_abwesenheit_kind ON kind_abwesenheit(kind_id, von, bis);

    -- ── Kalender ──────────────────────────────────────────────────────────────────────────────
    -- art: termin | ausflug | fest | elternabend | geschlossen (Schließtag, Urlaub, Ausfall der Betreuung)
    -- bis_datum: letzter Tag bei mehrtägigen Terminen (sonst NULL). von_zeit/bis_zeit NULL = ganztägig.
    -- mitbringen: was die Kinder dabeihaben sollen (eine Zeile je Ding) — erscheint auf der Startseite
    --             und in der Erinnerung am Vorabend.
    -- zusage: 1 = die Familien sollen zu- oder absagen (termin_zusagen), optional bis zusage_bis.
    -- erinnern: 1 = Push am Vorabend an alle, die den Termin sehen.
    -- serie_id: Vorkommen eines Serientermins (termin_serien); jedes Vorkommen ist eine eigene Zeile.
    CREATE TABLE IF NOT EXISTS termine (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titel TEXT NOT NULL,
      beschreibung TEXT DEFAULT '',
      ort TEXT DEFAULT '',
      datum TEXT NOT NULL,
      bis_datum TEXT,
      von_zeit TEXT,
      bis_zeit TEXT,
      art TEXT NOT NULL DEFAULT 'termin',
      nur_team INTEGER DEFAULT 0,
      mitbringen TEXT DEFAULT '',
      zusage INTEGER DEFAULT 0,
      zusage_bis TEXT,
      erinnern INTEGER DEFAULT 1,
      serie_id TEXT,
      created_by INTEGER,
      created_at TEXT DEFAULT (${JETZT}),
      updated_at TEXT DEFAULT (${JETZT}),
      updated_by INTEGER,
      deleted_at TEXT,
      deleted_by INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_termine_datum ON termine(datum);
    CREATE INDEX IF NOT EXISTS idx_termine_serie ON termine(serie_id);

    -- Regel eines Serientermins. vorlage = die Felder eines Vorkommens als JSON; erzeugt_bis = bis zu
    -- welchem Tag die Vorkommen schon als Zeilen in termine stehen (der Tageslauf zieht nach).
    CREATE TABLE IF NOT EXISTS termin_serien (
      serie_id TEXT PRIMARY KEY,
      freq TEXT NOT NULL,
      anchor_date TEXT NOT NULL,
      interval_weeks INTEGER DEFAULT 1,
      end_type TEXT DEFAULT 'never',
      end_count INTEGER,
      end_until TEXT,
      vorlage TEXT DEFAULT '{}',
      erzeugt_bis TEXT,
      aktiv INTEGER DEFAULT 1,
      created_by INTEGER,
      created_at TEXT DEFAULT (${JETZT})
    );

    -- Zu- oder Absage einer Familie; personen = mit wie vielen sie kommt.
    CREATE TABLE IF NOT EXISTS termin_zusagen (
      termin_id INTEGER NOT NULL,
      familie_id INTEGER NOT NULL,
      antwort TEXT NOT NULL CHECK(antwort IN ('ja', 'nein')),
      personen INTEGER,
      kommentar TEXT DEFAULT '',
      user_id INTEGER,
      geaendert TEXT DEFAULT (${JETZT}),
      PRIMARY KEY (termin_id, familie_id),
      FOREIGN KEY (termin_id) REFERENCES termine(id) ON DELETE CASCADE,
      FOREIGN KEY (familie_id) REFERENCES familien(id) ON DELETE CASCADE
    );

    -- „Wer bringt was": Das Team gibt Posten vor (familie_id NULL = noch frei), eine Familie übernimmt
    -- einen — oder trägt selbst etwas ein.
    CREATE TABLE IF NOT EXISTS termin_beitraege (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      termin_id INTEGER NOT NULL,
      text TEXT NOT NULL,
      familie_id INTEGER,
      user_id INTEGER,
      vom_team INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (${JETZT}),
      FOREIGN KEY (termin_id) REFERENCES termine(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_termin_beitraege_termin ON termin_beitraege(termin_id);

    -- Diese Erinnerung ist für diesen Termin schon verschickt (kein Doppelversand).
    -- art: 'vorabend' (morgen ist der Termin) | 'zusage' (morgen endet die Frist für die Zusage)
    CREATE TABLE IF NOT EXISTS termin_erinnert (
      termin_id INTEGER NOT NULL,
      art TEXT NOT NULL DEFAULT 'vorabend',
      gesendet_am TEXT DEFAULT (${JETZT}),
      PRIMARY KEY (termin_id, art),
      FOREIGN KEY (termin_id) REFERENCES termine(id) ON DELETE CASCADE
    );

    -- ── Nachrichten: ein Faden je Familie, zwischen den Eltern und dem Team ───────────────────
    -- von_name: Name zum Zeitpunkt — bleibt lesbar, wenn das Konto später gelöscht wird.
    CREATE TABLE IF NOT EXISTS nachrichten (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      familie_id INTEGER NOT NULL,
      von_user INTEGER,
      von_name TEXT DEFAULT '',
      vom_team INTEGER DEFAULT 0,
      text TEXT NOT NULL,
      created_at TEXT DEFAULT (${JETZT}),
      deleted_at TEXT,
      deleted_by INTEGER,
      FOREIGN KEY (familie_id) REFERENCES familien(id)
    );
    CREATE INDEX IF NOT EXISTS idx_nachrichten_familie ON nachrichten(familie_id, created_at);
    CREATE TABLE IF NOT EXISTS nachricht_gelesen (
      user_id INTEGER NOT NULL,
      familie_id INTEGER NOT NULL,
      gelesen_bis TEXT NOT NULL,
      PRIMARY KEY (user_id, familie_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (familie_id) REFERENCES familien(id) ON DELETE CASCADE
    );

    -- ── Der Betreuungstag ─────────────────────────────────────────────────────────────────────
    -- „Heute holt Oma ab": je Kind und Tag EINE Zeile. Zwei Zustände:
    --   status 'fest'  = es steht fest, wer kommt (von den Eltern mitgeteilt oder von jemandem übernommen);
    --   status 'offen' = eine ANFRAGE: „Wer kann abholen?" — ging an alle der Familie, die abholen dürfen;
    --                    wer zuerst übernimmt, steht danach in der Spalte wer (uebernommen_von = sein Konto).
    -- vom_team: die Betreuung hat angefragt („Emma hat Fieber, bitte abholen") — diese Meldung kommt immer an.
    -- erinnert_am: die eine Erinnerung, wenn niemand reagiert (Zeitplaner).
    CREATE TABLE IF NOT EXISTS abholungen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind_id INTEGER NOT NULL,
      datum TEXT NOT NULL,
      wer TEXT NOT NULL,
      uhrzeit TEXT,
      kommentar TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT DEFAULT (${JETZT}),
      gesehen_am TEXT,
      gesehen_von INTEGER,
      status TEXT NOT NULL DEFAULT 'fest',
      vom_team INTEGER DEFAULT 0,
      uebernommen_von INTEGER,
      uebernommen_am TEXT,
      erinnert_am TEXT,
      FOREIGN KEY (kind_id) REFERENCES kinder(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_abholungen_tag ON abholungen(datum, kind_id);

    -- Bring- und Abholzeit je Kind und Tag — Grundlage des Stundennachweises.
    CREATE TABLE IF NOT EXISTS anwesenheit (
      kind_id INTEGER NOT NULL,
      datum TEXT NOT NULL,
      gebracht TEXT,
      abgeholt TEXT,
      abgeholt_von TEXT DEFAULT '',
      notiz TEXT DEFAULT '',
      geaendert_von INTEGER,
      geaendert_am TEXT DEFAULT (${JETZT}),
      PRIMARY KEY (kind_id, datum),
      FOREIGN KEY (kind_id) REFERENCES kinder(id) ON DELETE CASCADE
    );

    -- Kurzer Bericht für die Eltern: gegessen, geschlafen, Stimmung, ein paar Zeilen.
    -- gemeldet: die Push an die Eltern ist für diesen Tag schon raus (einmal je Kind und Tag).
    CREATE TABLE IF NOT EXISTS tagesnotizen (
      kind_id INTEGER NOT NULL,
      datum TEXT NOT NULL,
      essen TEXT DEFAULT '',
      schlaf_von TEXT,
      schlaf_bis TEXT,
      stimmung TEXT DEFAULT '',
      text TEXT DEFAULT '',
      gemeldet INTEGER DEFAULT 0,
      created_by INTEGER,
      created_at TEXT DEFAULT (${JETZT}),
      updated_at TEXT DEFAULT (${JETZT}),
      updated_by INTEGER,
      PRIMARY KEY (kind_id, datum),
      FOREIGN KEY (kind_id) REFERENCES kinder(id) ON DELETE CASCADE
    );

    -- „Windeln gehen zur Neige": Das Team bittet, die Eltern haken „gebracht" ab.
    -- status: offen → gebracht (Eltern) → erledigt (Team); das Team darf auch direkt erledigen.
    CREATE TABLE IF NOT EXISTS vorrat (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind_id INTEGER NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'offen' CHECK(status IN ('offen', 'gebracht', 'erledigt')),
      created_by INTEGER,
      created_at TEXT DEFAULT (${JETZT}),
      updated_at TEXT DEFAULT (${JETZT}),
      updated_by INTEGER,
      gebracht_von INTEGER,
      gebracht_am TEXT,
      erledigt_von INTEGER,
      erledigt_am TEXT,
      FOREIGN KEY (kind_id) REFERENCES kinder(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_vorrat_kind ON vorrat(kind_id, status);
  `);

  // Spalten, die nach dem ersten Stand dazugekommen sind — hier nachziehen (siehe Kopf).
  spalteSichern(targetDb, 'push_prefs', 'abholen', 'INTEGER DEFAULT 1');
  spalteSichern(targetDb, 'abholungen', 'status', "TEXT NOT NULL DEFAULT 'fest'");
  spalteSichern(targetDb, 'abholungen', 'vom_team', 'INTEGER DEFAULT 0');
  spalteSichern(targetDb, 'abholungen', 'uebernommen_von', 'INTEGER');
  spalteSichern(targetDb, 'abholungen', 'uebernommen_am', 'TEXT');
  spalteSichern(targetDb, 'abholungen', 'erinnert_am', 'TEXT');
  spalteSichern(targetDb, 'kinder', 'geburtstag_zeigen', 'INTEGER DEFAULT 0');
  spalteSichern(targetDb, 'kontakt_profil', 'geburtstag', 'TEXT');
  spalteSichern(targetDb, 'kontakt_profil', 'geburtstag_zeigen', 'INTEGER DEFAULT 0');
  // Allergien und Hinweise sehen: seit 15.12.2026 eine Freigabe der ELTERN (bezugspersonen.gesundheit, Vorgabe nein).
  // Kurz davor war es ein Recht, das das Team vergab (r_gesundheit, Vorgabe ja). Ein solcher Haken ist keine Freigabe
  // der Eltern und wird deshalb NICHT übernommen: Die alte Spalte geht, die neue beginnt bei allen mit „nein".
  spalteSichern(targetDb, 'bezugspersonen', 'gesundheit', 'INTEGER DEFAULT 0');
  spalteEntfernen(targetDb, 'bezugspersonen', 'r_gesundheit');
  kontakteUmziehen(targetDb);
}

// Bis Dezember 2026 standen Abholberechtigte und Notfallkontakte JE KIND (Tabelle kind_kontakte). Jetzt gehören
// sie als Bezugspersonen zur FAMILIE — dieselbe Oma gilt für beide Geschwister, und sie kann einen Zugang bekommen.
// Ein älterer Stand (auch eine alte Sicherung beim Zurückspielen) wird hier umgezogen: je Familie und Name ein
// Eintrag; „darf abholen" und „Notfall" gelten, sobald sie bei EINEM der Kinder gesetzt waren. Danach ist die
// alte Tabelle weg — sonst gäbe es zwei Listen, und nur eine würde gepflegt.
function kontakteUmziehen(targetDb) {
  const da = targetDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kind_kontakte'").get();
  if (!da) return 0;
  const alt = targetDb.prepare(`SELECT kk.name, kk.beziehung, kk.telefon, kk.abholberechtigt, kk.notfall, kk.notiz, k.familie_id
    FROM kind_kontakte kk JOIN kinder k ON k.id = kk.kind_id ORDER BY kk.id`).all();
  const je = new Map();
  for (const z of alt) {
    const name = String(z.name || '').trim();
    if (!name || !z.familie_id) continue;
    const schluessel = z.familie_id + '|' + name.toLowerCase();
    const e = je.get(schluessel) || { familie_id: z.familie_id, name, beziehung: '', telefon: '', notiz: '', abholen: 0, notfall: 0 };
    e.beziehung = e.beziehung || z.beziehung || '';
    e.telefon = e.telefon || z.telefon || '';
    e.notiz = e.notiz || z.notiz || '';
    e.abholen = e.abholen || (z.abholberechtigt ? 1 : 0);
    e.notfall = e.notfall || (z.notfall ? 1 : 0);
    je.set(schluessel, e);
  }
  const vorhanden = targetDb.prepare('SELECT 1 FROM bezugspersonen WHERE familie_id = ? AND name = ? COLLATE NOCASE');
  const neu = targetDb.prepare('INSERT INTO bezugspersonen (familie_id, name, beziehung, telefon, notiz, abholen, notfall) VALUES (?, ?, ?, ?, ?, ?, ?)');
  let n = 0;
  for (const e of je.values()) {
    if (vorhanden.get(e.familie_id, e.name)) continue;
    neu.run(e.familie_id, e.name, e.beziehung, e.telefon, e.notiz, e.abholen, e.notfall);
    n++;
  }
  targetDb.exec('DROP TABLE kind_kontakte');
  if (n) console.log(`Schema: ${n} Kontakte aus den Steckbriefen sind jetzt Bezugspersonen ihrer Familien.`);
  return n;
}

// Vorgabewerte der Einstellungen — nur, was FEHLT, wird ergänzt (ein gespeicherter Wert bleibt).
const VORGABEN = [
  ['app_name', 'Betreuung'],
  ['app_short_name', 'Betreuung'],
  ['theme_color', '#0e7c86'],
  ['background_color', '#ffffff'],
  ['company_name', 'Meine Kindertagespflege'],
  ['company_logo', ''],
  // Übliche Betreuungszeit — Vorbelegung beim Anlegen eines Kindes
  ['betreuung_von', '07:30'],
  ['betreuung_bis', '15:00'],
  // Wann die Erinnerung am Vorabend eines Termins kommt
  ['erinnerung_uhrzeit', '18:00'],
  // „Wer holt ab?" — nach so vielen Minuten ohne Antwort gibt es EINE Erinnerung an die Familie
  ['abholanfrage_erinnerung_min', '15'],
  // Feiertage im Kalender: Kürzel des Bundeslands (leer = nur die bundesweiten)
  ['bundesland', ''],
  // Auswahl im Kind-Steckbrief (eine Zeile je Einwilligung)
  ['einwilligungen_liste', ['Sonnencreme auftragen', 'Zecken entfernen', 'Pflaster und Kühlpack bei kleinen Verletzungen',
    'Ausflüge in die Umgebung', 'Fotos für die Eltern der Gruppe'].join('\n')],
  // Schnellauswahl bei „Bitte mitbringen" (eine Zeile je Vorschlag)
  ['vorrat_vorschlaege', ['Windeln', 'Feuchttücher', 'Wechselwäsche', 'Wundcreme', 'Sonnencreme', 'Hausschuhe',
    'Matschhose', 'Gummistiefel', 'Schlafsack', 'Schnuller'].join('\n')],
];

function vorgabenSichern(targetDb) {
  const da = targetDb.prepare('SELECT 1 FROM settings WHERE key = ?');
  const neu = targetDb.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of VORGABEN) if (!da.get(k)) neu.run(k, v);
}

async function initDatabase() {
  SQL = await initSqlJs();

  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const rawDb = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  db = wrapDb(rawDb);
  // Fremdschlüssel-Schutz bewusst AUS: sql.js schaltet ihn beim Speichern (export) ohnehin ab — er gälte
  // nur bis zum ersten Autosave, das Verhalten hinge an der Uhrzeit. Was beim Löschen mit abhängigen
  // Zeilen geschieht, regelt reste.js — „ON DELETE CASCADE" im Schema wirkt nicht, es dokumentiert nur.
  db.pragma('foreign_keys = OFF');

  schemaSichern(db);
  vorgabenSichern(db);

  // Erstbefüllung, nur wenn es noch kein Konto gibt: ein Administrator und die Leitung.
  // Die Passwörter sind zufällig und stehen NUR JETZT im Protokoll.
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
    const anlegen = db.prepare('INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, ?)');
    const zugaenge = [];
    for (const [username, name, role] of [['admin', 'Administrator', 'admin'], ['leitung', 'Leitung', 'leitung']]) {
      const password = crypto.randomBytes(9).toString('base64url');
      anlegen.run(username, bcrypt.hashSync(password, 10), name, role);
      zugaenge.push({ username, password });
    }
    console.log('');
    console.log('+--------------------------------------------------------+');
    console.log('| ERST-INIT: Zufällige Passwörter generiert              |');
    console.log('| ! Werden NUR JETZT ausgegeben - bitte notieren !       |');
    console.log('+--------------------------------------------------------+');
    for (const z of zugaenge) console.log('  ' + z.username.padEnd(12) + ' -> ' + z.password);
    console.log('+--------------------------------------------------------+');
    console.log('');
    saveToFile();
    console.log('Datenbank neu angelegt.');
  }

  require('../reste').aufraeumen(db, 'Start');
}

// Eine Datenbank aus einem Puffer betriebsbereit machen — geöffnet und auf den aktuellen Stand
// gebracht —, OHNE sie einzusetzen. Das Zurückspielen (routes/backup.js) macht damit ALLES, was
// scheitern kann, bevor es den Bestand anfasst; das Einsetzen selbst ist dann nur noch setDb().
function datenbankVorbereiten(buffer) {
  const neu = wrapDb(new SQL.Database(buffer));
  neu.pragma('foreign_keys = OFF'); // bewusst, s. initDatabase
  schemaSichern(neu);
  vorgabenSichern(neu);
  // Eine Sicherung kann Reste enthalten (älterer Stand, von Hand bearbeitet). Hier aufräumen, bevor sie
  // eingesetzt wird — der Start tut dasselbe für den laufenden Bestand.
  require('../reste').aufraeumen(neu, 'Zurückspielen');
  return neu;
}

function reloadFromFile(filePath) {
  db = datenbankVorbereiten(fs.readFileSync(filePath || DB_PATH));
}

module.exports = { getDb, closeDb, setDb, initDatabase, saveToFile, reloadFromFile, datenbankVorbereiten, writeFileAtomic,
  schemaSichern, spalteSichern, ROLLEN, DB_PATH, get SQL() { return SQL; } };
