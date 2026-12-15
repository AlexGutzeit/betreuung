# Tests

Jeder Test **startet sich seinen eigenen Server** (oder lädt die App in den eigenen Prozess) und legt seine
eigene Datenbank unter `/tmp` an; danach räumt er beides wieder weg. Es muss also **nichts vorbereitet
werden** — ein einzelner Test läuft so:

```bash
node tests/termine.js
```

Exit-Code 0 heißt bestanden. Alles auf einmal:

```bash
npm test            # = scripts/suite.sh; Protokoll unter /tmp/betreuung-suite.log
```

Die Suite läuft die Tests nacheinander (feste Ports) und sperrt sich gegen einen zweiten gleichzeitigen Lauf.

## Drei Sorten

**Fach-Tests am Server** — `familien-kinder`, `betreuungstag`, `abwesenheit`, `termine`, `nachrichten`,
`aushang-lesestand`, `konten`, `rechte-eltern`, `nachweis`, `kontakte-dokumente`, `start-zaehler-zeitplaner`,
`bausteine`. Sie nutzen `tests/hilfen/app.js`: die echte App im selben Prozess, frische Datenbank, Push
abgefangen. `t.gemeldet()` zeigt, wer welche Meldung bekommen hätte.

**Oberflächentests der Betreuung** — `ui-seiten` (jede Seite für jede Rolle, Rechner und Handy),
`ui-eltern` und `ui-team` (die Abläufe, durchgeklickt und am Server nachgeprüft), `ui-live` (mehrere Menschen
gleichzeitig). Sie nutzen `tests/hilfen/browser.js`: eigener Server mit den Beispieldaten aus
`scripts/demo-daten.js`, echter Browser ohne Fenster. Konsolen- und Skriptfehler werden mitgelesen;
`t.fehlerfrei()` macht daraus eine Prüfung.

**Tests des Unterbaus** — Anmeldung, Sitzungen, Zwei-Faktor, Sicherung und Zurückspielen, Profilbild, Push,
Notizen, Rechtstexte, Härtung des Servers, Barrierefreiheit … Sie stammen aus der Vorlage, sind auf diese App
angepasst und starten sich ihren Server selbst. Brauchen sie ein gewöhnliches Konto ohne besondere Rechte,
legt `tests/hilfen/beispielkonto.js` es an (die App selbst legt beim ersten Start nur `admin` und `leitung` an).

Dazu einige **Wächter**, die keinen Server brauchen und den Quelltext lesen: `audit-beschriftungen` (jede
protokollierte Aktion hat eine Beschriftung), `umlaute-in-texten`, `keine-geheimnisse`,
`deploy-vollstaendigkeit`, `testliste-vollstaendigkeit`, `reste` (jeder Fremdschlüssel ist eingeordnet).

## Gewohnheiten

- **Gegenprobe.** Nach einem neuen Test die geprüfte Stelle kurz absichtlich kaputt machen: Wird er rot?
  Ein Test, der dabei grün bleibt, prüft nichts.
- **Nachsehen, was ankommt.** Oberflächentests fragen nach jedem Klick den Server, was gespeichert ist.
- **Relative Daten.** „Heute + 9, nächster Werktag" altert nicht; ein festes Datum in der Zukunft wird
  irgendwann Vergangenheit und macht den Test aus dem falschen Grund rot.
- **Erwartete Fehler benennen.** Löst ein Oberflächentest absichtlich eine Ablehnung aus (409 bei doppelter
  Meldung), hakt er sie mit `t.erwartet(/409/)` ab — alles andere in der Konsole bleibt ein Fehler.
- Die erste Kommentarzeile eines Tests ist seine Beschreibung in der Liste unten.

## Vollständige Liste

<!-- TESTLISTE:START — erzeugt von scripts/generate-test-index.js, nicht von Hand ändern -->

**100 Tests.** Die Beschreibung ist jeweils die erste Kommentarzeile der Datei.

| Test | prüft |
|---|---|
| `abholanfrage.js` | „Wer holt ab?" — die Abholanfrage: Eltern oder die Betreuung fragen, alle mit „darf abholen" bekommen die Meldung, |
| `absturzschutz.js` | Absturz-Schutz: Ein Fehler in einer Route darf den Server nicht beenden. |
| `abwesenheit.js` | Krank- und Urlaubsmeldungen: wer meldet, wer erfährt es, was Eltern an Vergangenem dürfen. |
| `alle-abmelden-ui.js` | „Auf allen Geräten abmelden" — der Knopf darf einen NICHT selbst hinauswerfen (Alex, 23.08.2026). |
| `anmelde-bremse-ui.js` | Anmeldemaske: Ist ein Konto gebremst, sagt die Maske, wie lange — und danach kommt der Richtige hinein. |
| `anmelde-bremse.js` | Anmelde-Bremsen: nach 10 Fehlversuchen kommt 429 mit deutscher Meldung — Login je Adresse, Code-Bestätigung je Konto. |
| `anmeldung-eingang.js` | Anmelde-Eingang: Eingaben müssen Text sein, der Name kommt gekürzt ins Protokoll, und viele Fehlversuche auf EIN Konto werden gebremst, nicht gesperrt. |
| `audit-beschriftungen.js` | Jede protokollierte Aktion braucht eine Beschriftung (Alex, 26.08.2026) |
| `audit-events.js` | Audit-Events-Test: prüft, dass login_success, logout (manuell), session_expired (abgelaufenes |
| `aushang-lesestand.js` | Aushänge: wer sie sieht, wer gemeldet bekommt — und der Lesestand je Familie mit Bestätigung. |
| `auth-active-guard.js` | API-Test (B1): Ein bereits ausgegebenes Token wird sofort abgelehnt (401), sobald das Konto gesperrt ist — |
| `avatar-api.js` | Profilbilder: Hochladen, Ausliefern, Entfernen — und vor allem, wer sie NICHT sehen darf. |
| `avatar-fehlt-ui.js` | Profilbild fehlt auf der Platte: keine hängenden Verbindungen, ein Abruf je Person, nicht dauernd neu fragen. |
| `avatar-ui.js` | Profilbilder in der Oberfläche: hochladen, in der Kopfzeile sehen, wieder entfernen. |
| `avatar-zuschnitt-ui.js` | Das Zuschnitt-Fenster im Browser: schieben, zoomen, mit dem Finger bedienen (Alex, 23.08.2026). |
| `avatar-zuschnitt.js` | Der Nutzer bestimmt den Ausschnitt seines Profilbilds (Alex, 23.08.2026). |
| `backup-einspielen-ui.js` | Eine verschlüsselte Sicherung über die Oberfläche einspielen (Alex, 24.08.2026). |
| `backup-empfaenger-ui.js` | Die Empfängerliste, geklickt statt aufgerufen (Alex, 25.08.2026). |
| `backup-empfaenger.js` | Wer darf Sicherungen öffnen? — die Liste in der Backup-Karte (Alex, 25.08.2026) |
| `backup-entschluesseln-ui.js` | Das Hilfsprogramm für den Ernstfall — geöffnet wie durch einen Doppelklick. |
| `backup-krypto.js` | Der Container für verschlüsselte Sicherungen (Alex, 24.08.2026). |
| `backup-naechtlich.js` | Die nächtliche Sicherung: verschlüsselt sie, und was packt sie ein? |
| `backup-restore.js` | Backup-Round-Trip + dynamisches Restore-Limit: Backup herunterladen → wieder einspielen (200), |
| `backup-verschluesselt.js` | Die Sicherung verlässt den Server verschlüsselt — und der Server kann sie nicht öffnen. |
| `barrierefrei-ui.js` | Puppeteer-Test (B8b): Bedienung per Tastatur und mit Screenreader. |
| `bausteine.js` | Reine Rechenbausteine: Feiertage, Kalendertage, gebuchte Zeiten, Alter — ohne Server, ohne Datenbank. |
| `betreuungstag.js` | Der Betreuungstag: Tagesübersicht, Bring- und Abholzeiten, Abholmeldungen, Tagesnotizen, Vorrat. |
| `bezugspersonen.js` | Bezugspersonen: Oma, Onkel, Freundin der Familie — mit oder ohne eigenen Zugang, je Person eigene Haken. |
| `csv-formeln.js` | CSV-Exporte: Zellen, die wie eine Formel beginnen, kommen entschärft in die Datei — Zahlen bleiben Zahlen. |
| `deploy-vollstaendigkeit.js` | Probe: Überträgt deploy.sh WIRKLICH alles, was der Server zum Starten braucht? |
| `doc-limits.js` | Dokument-Limits-Test: kombinierter /limits-Endpunkt (Validierung + Pro-Datei≤Gesamt) und das |
| `express5-routen.js` | Express 5: Zahlen-Routen, Rückfall auf index.html, DELETE ohne Body, Startfehler und Absturz-Wächter verhalten sich wie vorher. |
| `familien-kinder.js` | Familien, Kinder und Steckbrief: anlegen, ändern, Papierkorb — und was Eltern am Steckbrief dürfen. |
| `geburtstage.js` | Geburtstage nur mit Freigabe — „jeder für sich und sein Kind". |
| `geheimnis-krypto.js` | Verschlüsselung der TOTP-Geheimnisse und der Notfall-Schalter (geheimnis.js). |
| `keine-geheimnisse.js` | Keine Geheimnisse im Repo (Alex, 01.10.2026). |
| `kollab-buendel.js` | Das Bündel für die gemeinsamen Notizen (Etappe A, Schritt 2 — 26.09.2026). |
| `kontakte-dokumente.js` | Kontaktliste (wer sieht wen und was), Profilbilder (wessen Gesicht Eltern sehen) und Dokumentenablage (welche Äste Eltern sehen). |
| `kontakte-umzug.js` | Umzug eines älteren Stands: Bis Dezember 2026 standen Abholberechtigte und Notfallkontakte JE KIND |
| `konten.js` | Konten: wer wen anlegen, ändern, sperren und löschen darf — Team und Eltern. |
| `legal-pages-ui.js` | Puppeteer-UI-Test: Impressum/Datenschutz — Admin füllt in Einstellungen, Links auf Login-Seite (pre-login) |
| `legal-pages.js` | API-Test: Impressum/Datenschutz als admin/chef-konfigurierbare Settings + öffentlicher Endpunkt. |
| `logo-upload.js` | Firmenlogo: Der Server legt nie die hochgeladene Datei ab, sondern ein Bild, das er selbst daraus neu schreibt. |
| `nachrichten.js` | Nachrichten: ein Faden je Familie zwischen Eltern und Team — wer liest mit, wer bekommt die Meldung, |
| `nachweis.js` | Stundennachweis: Summen aus Bring- und Abholzeiten, Vermerke, PDF. |
| `neuzeichnen-ui.js` | Neu zeichnen nur auf der eigenen Seite (R23, 29.09.2026). |
| `note-leave.js` | API-Test „Freigabe verlassen": Empfänger entfernt sich selbst aus einer geteilten Notiz; beim |
| `notiz-erinnerungen-ui.js` | Persönliche Erinnerungen an Notizen — Oberfläche und echter Zeitplaner (Alex, 02.10.2026). |
| `notiz-erinnerungen.js` | Persönliche Erinnerungen an Notizen — Server und Zeitplaner (Alex, 02.10.2026). |
| `notiz-formate-ui.js` | Schriftfarbe, Schriftgröße und Durchstreichen in Notizen — Oberfläche (24.11.2026). |
| `notiz-formate.js` | Schriftfarbe, Schriftgröße und Durchstreichen in Notizen — Server und Dateien (24.11.2026). |
| `notiz-freigabe-datum.js` | Neue Freigabe leuchtet nur beim NEUEN Empfänger auf — nicht bei allen bisherigen (27.09.2026). |
| `notiz-gaeste-ui.js` | Gäste in Notizen — Oberfläche (Etappe C, 27.09.2026). |
| `notiz-gaeste.js` | Gäste in Notizen — Server (Etappe C, 27.09.2026). |
| `notiz-zeichnen-ui.js` | Zeichenflächen in Notizen — Oberfläche (24.11.2026). |
| `notiz-zeichnen.js` | Zeichenflächen in Notizen — Server, Prüfung und Dateien (24.11.2026). |
| `notizen-export-ui.js` | Drucken und „Speichern als" in der geöffneten Notiz — Oberfläche (Etappe B, 27.09.2026). |
| `notizen-export.js` | Notiz als PDF, Word, OpenDocument und „Stand als eigene Notiz" — Server (Etappe B, 27.09.2026). |
| `notizen-live-ui.js` | Live-Notizen in der Oberfläche: Vorschau, Öffnen, gemeinsam schreiben, Cursor, Fertig (Etappe A, Schritt 4). |
| `notizen-live-zurueckspielen.js` | Live-Notizen und das Zurückspielen einer Sicherung: Der offene Stand im Speicher darf die zurückgespielte Notiz nicht überschreiben. |
| `notizen-live.js` | Live-Notizen auf dem Server: mehrere bearbeiten gleichzeitig, Rechte, Rauswurf, Speichern (Etappe A, Schritt 3). |
| `notizen-marken-ui.js` | Marken „neu" und „bearbeitet" in der Notizen-Übersicht (Alex, 02.10.2026: „wie bei den Meldungen"). |
| `password-policy-ui.js` | UI-Test (Puppeteer): Passwort-Policy im Anlege-Formular — Live-Checkliste (✓/✗), Feld-Einfärbung (rot/grün), |
| `password-policy.js` | API-Test (B3): Passwort-Policy beim Anlegen + Zurücksetzen. |
| `passwort-selbst-aendern.js` | Jeder darf sein eigenes Passwort ändern (PUT /api/auth/password). |
| `passwortwechsel-abmelden-ui.js` | Passwort im Browser gewechselt — DIESES Gerät bleibt drin, das andere fliegt hinaus. |
| `planning-recurrence.js` | Unit-Tests der Serien-Engine (rein, ohne Server/DB). Start: node tests/planning-recurrence.js |
| `push-api.js` | Push-API-Test: startet einen echten Server (Kind-Prozess), meldet sich an und prueft |
| `push-sw.js` | Service-Worker-Push-Test: lädt public/sw.js in einer Sandbox (kein Browser nötig) und prüft die |
| `rechte-eltern.js` | DIE zentrale Probe der Rechte: Was kommt bei Eltern an — und was bei jemandem ohne Anmeldung? |
| `reste.js` | Reste beim Löschen. |
| `rueckspielen-abbruch.js` | Zurückspielen, das mittendrin scheitert: danach gilt eindeutig der alte Stand (R3, 25.09.2026). |
| `seite-laden-ui.js` | Seiten laden: Fehleranzeige und Veraltet-Waechter auf JEDER Seite (R4 + R5, 25.09.2026). |
| `server-haertung.js` | Härtung des Servers selbst: wo er lauscht, was er über sich verrät, was er auf unbekannte Adressen antwortet. |
| `sitzung-gleitend.js` | Gleitende Sitzung (R1, Alex 24.09.2026): 3 Tage ohne Aktivitaet, hoechstens 30 Tage. |
| `sitzung-widerruf.js` | Passwort gewechselt — und der Mitleser ist wirklich draußen? Auch aus dem Live-Kanal? |
| `start-zaehler-zeitplaner.js` | Startseite (was Eltern und Team beim Öffnen sehen), Zähler am Menü, Tageslauf des Zeitplaners. |
| `sw-aktualisieren-ui.js` | „Jetzt aktualisieren" — der Weg auf eine neue Fassung, einmal wirklich durchgespielt. |
| `termine.js` | Kalender: Termine, Schließtage, Serien, Zusagen, „wer bringt was", Erinnerung am Vorabend. |
| `testliste-vollstaendigkeit.js` | Wächter über die Testliste in tests/README.md. |
| `token-haertung.js` | Sonder-Token dürfen keine Zugangs-Token sein — und was heute funktioniert, muss weiter gehen. |
| `totp-rfc.js` | TOTP-Kern gegen die NORM prüfen, nicht gegen sich selbst (RFC 6238 / RFC 4226 / RFC 4648). |
| `twofa-anmeldung.js` | Der ganze Weg: Authenticator einrichten, damit anmelden, Gerät merken, Einrichtung erzwingen. |
| `twofa-eigenes-intervall.js` | Wer sich FREIWILLIG absichert, bestimmt selbst, wie oft ein Code verlangt wird |
| `twofa-konto-ui.js` | Die Oberfläche: Seite „Mein Konto", Code-Abfrage beim Anmelden, Einrichtungs-Zwang. |
| `twofa-regeln.js` | Die Regeln der Zwei-Faktor-Anmeldung: Wer muss wie oft einen Code eingeben? |
| `twofa-scharfschalten.js` | Scharfschalten nur mit gültigem Code (Alex, 23.08.2026). |
| `twofa-schema.js` | Die 2FA-Tabellen müssen auf JEDEM Altstand crashfrei nachwachsen — und zwar auf BEIDEN Wegen. |
| `twofa-schluessel-bestand.js` | Der Schlüssel muss alle Umschaltungen überleben (Alex, 22.08.2026). |
| `ui-bezug.js` | Bezugspersonen und „Wer holt ab?" in der Oberfläche — im echten Browser, mit mehreren Menschen gleichzeitig. |
| `ui-eltern.js` | Was Eltern in der App TUN — durchgeklickt am Handy, und jedes Mal nachgesehen, ob es beim Server angekommen ist. |
| `ui-leer.js` | Der allererste Tag: frische, LEERE Datenbank — jede Seite steht ohne Daten, und die ersten Schritte gelingen. |
| `ui-live.js` | Zwei Menschen gleichzeitig in der App: Was die eine tut, sieht die andere OHNE neu zu laden. |
| `ui-seiten.js` | Jede Seite der App, im echten Browser, für jede Rolle: Sie muss ohne Skriptfehler stehen, zeigen, was sie |
| `ui-team.js` | Was das Team in der App TUT — durchgeklickt, und jedes Mal nachgesehen, ob es beim Server angekommen ist. |
| `umlaute-in-texten.js` | Umlaute in Texten: kein „fuer", „geloescht", „Geraet" in dem, was Menschen lesen (R10, 25.09.2026). |
| `upload-robust.js` | Uploads: kaputte Anfragen bringen den Server nicht zu Fall, und das App-Icon prüft Größe, Typ und Mindestmaß. |
| `user-role-guard.js` | API-Test (B1): Rollen-Absicherung von POST/PUT /api/users. |
| `zeitzonen.js` | Eine Zeitzone im ganzen Servercode (Alex, 06.09.2026: „Nicht dass noch irgendwo Zeiten um |
| `zurueck-dialog-ui.js` | Zurück schließt den Dialog (R28, 29.09.2026). |

<!-- TESTLISTE:ENDE -->

## Browser für die Oberflächentests

Die Tests brauchen einmalig `chrome-headless-shell` in der Version, die das installierte Puppeteer erwartet:

```bash
# Variante A: über Puppeteer (braucht 'unzip' im PATH)
npx puppeteer browsers install chrome-headless-shell

# Variante B: von Hand (falls unzip fehlt) — Zip laden und mit 7z/bsdtar entpacken
VER=$(node -p "require('puppeteer').PUPPETEER_REVISIONS['chrome-headless-shell']")
curl -sL -o /tmp/chs.zip "https://storage.googleapis.com/chrome-for-testing-public/$VER/linux64/chrome-headless-shell-linux64.zip"
DEST=~/.cache/puppeteer/chrome-headless-shell/linux-$VER
mkdir -p "$DEST" && 7z x /tmp/chs.zip -o"$DEST" -y
chmod +x "$DEST/chrome-headless-shell-linux64/chrome-headless-shell"
```

Den Pfad liefert `tests/hilfen/chrome.js`. Nach einem Puppeteer-Update also nur den neuen Browser laden, an den
Tests ändert sich nichts. Fehlt er, scheitert der Test laut („Browser was not found"), statt sich zu überspringen.
Ein anderer Browser geht über `CHROME_BIN`:

```bash
CHROME_BIN=/pfad/zu/chrome-headless-shell node tests/ui-seiten.js
```

Puppeteer ist eine **devDependency** und kommt nie auf den Server (`npm install --omit=dev`).

## Hinweis zu Profilbild-Tests

Einige Tests des Unterbaus (`avatar-*`, `backup-restore`, `rueckspielen-abbruch`) arbeiten im Ordner
`storage/` des Projekts und leeren `storage/avatare`. In einem Entwicklungsordner ist das unbedenklich —
**nie in einem Ordner mit echten Daten laufen lassen.**
