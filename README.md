# Betreuung

Eine kleine Web-App für die **Kindertagespflege**: Tagesmutter oder Tagesvater, ihr Team und die Eltern
organisieren darin den Alltag — Aushänge, Nachrichten, Kalender, Krank- und Urlaubsmeldungen, „was bitte
mitbringen", Bring- und Abholzeiten.

Sie läuft im Browser und lässt sich auf dem Handy wie eine App installieren (PWA), mit Benachrichtigungen auch
bei geschlossener App. Ein einzelner Node-Prozess mit einer SQLite-Datei — kein Datenbankserver, keine Cloud.

> **Stand:** erste lauffähige Fassung. Vor dem Einsatz mit echten Familien gehören Datenschutz (Einwilligungen,
> Auftragsverarbeitung, Rechtstexte) und der Ort des Betriebs geklärt — siehe [Vor dem Echtbetrieb](#vor-dem-echtbetrieb).

## Was die App kann

**Für die Eltern**

- **Startseite je Kind:** was heute und morgen ansteht, was mitzubringen ist, ob die Betreuung geschlossen hat.
- **Krank oder Urlaub melden** — eine Mitteilung, keine Genehmigung. Das Team bekommt sofort eine Meldung.
- **„Wer holt ab?"** — heute holt Oma ab; wer abholen darf, steht zur Auswahl. Steht es noch nicht fest:
  **„Alle fragen"** schickt die Frage an alle der Familie, die abholen dürfen — wer zuerst „Ich hole ab"
  tippt, hat es, und alle (auch die Betreuung) sehen es sofort. Klappt es doch nicht: „Kann doch nicht",
  und die Frage ist wieder offen.
- **Aushänge** lesen und, wenn erbeten, mit einem Tipp bestätigen („zur Kenntnis genommen").
- **Nachrichten** an die Betreuung: ein Faden je Familie. Eltern untereinander schreiben sich hier nicht.
- **Kalender** mit Terminen, Schließtagen, Feiertagen und Geburtstagen; zu Festen zu- oder absagen und
  eintragen, was man mitbringt („Kuchen bringen wir").
- **Bitte mitbringen:** Windeln, Wechselwäsche … — abhaken, wenn es gebracht ist.
- **Tagesnotiz:** wie das Kind gegessen und geschlafen hat, ein paar Zeilen vom Tag.
- **Steckbrief** des eigenen Kindes ansehen; Allergien, Hinweise und Kinderarzt selbst aktuell halten.
- **Geburtstage nur mit Freigabe:** Den Geburtstag ihres Kindes sehen außer den Eltern und der Betreuung nur die,
  für die ihn die Eltern freigeben — ein Haken im Steckbrief, dann steht er bei allen im Kalender. Den eigenen
  Geburtstag (Tag und Monat, ohne Jahr) gibt jeder selbst unter „Mein Konto" frei. Jeder für sich und sein Kind.
- **Allergien und Hinweise nur mit Freigabe:** Allergien, Hinweise und Kinderarzt sehen die Eltern und die
  Betreuung. Hat eine Bezugsperson einen Zugang zur App, entscheiden die Eltern für jede einzeln, ob sie das
  auch sieht — Haken im Steckbrief unter „Gesundheit und Hinweise", Vorgabe „nein". Die Betreuung kann das
  nicht für sie anhaken.
- **Eigene Kontaktdaten** (Telefon, E-Mail, ein paar Zeilen) trägt jeder unter „Mein Konto" ein: Die Betreuung
  sieht sie immer, andere Familien nur mit Haken.
- **Bezugspersonen** der Familie pflegen: Großeltern, Onkel, Nachbarn, Freunde — wer abholen darf und wen die
  Betreuung im Notfall anruft. Die Liste gilt für alle Kinder der Familie.
- **Stundennachweis** je Monat, auch als PDF.

**Für Bezugspersonen** (Oma, Onkel, Freundin der Familie — wenn sie einen eigenen Zugang bekommen)

- Sehen die Kinder der Familie, mit der sie verbunden sind, und bekommen die Frage **„Wer kann abholen?"** —
  ein Tipp auf „Ich hole ab" genügt. Sie können auch von sich aus sagen, dass sie kommen.
- Alles Weitere nur, wenn die Leitung es für diese Person anhakt: Kalender, Aushänge und Dokumente,
  krank melden, Nachrichten, Tagesnotiz und Stundennachweis.
- **Allergien, Hinweise und Kinderarzt** sehen sie nur, wenn die Eltern es für sie freigegeben haben — das
  entscheiden die Eltern, nicht die Leitung.
- Eine Bezugsperson braucht keinen Zugang: Ohne steht sie einfach in der Liste „darf abholen".
- Mit Zugang trägt sie ihre Telefonnummer selbst ein — die Betreuung hat dann immer die aktuelle. Geburtstag und
  Alter der Kinder sieht auch sie nur, wenn die Eltern den Geburtstag freigegeben haben.

**Für das Team**

- **Heute:** wer wird erwartet, wer ist da, wer fehlt. „Ist da" und „Abgeholt" mit einem Tipp, mit Rückgängig.
- **Abholen lassen:** Ein Kind hat Fieber — ein Tipp benachrichtigt alle der Familie, die abholen dürfen.
  Diese Meldung kommt immer an, auch wenn jemand die Abhol-Meldungen sonst abgeschaltet hat. Reagiert
  niemand, erinnert die App nach einer einstellbaren Zeit (Vorgabe 15 Minuten) noch einmal.
- **Krank-/Urlaubsmeldungen** der Eltern sehen und abhaken; Monatsübersicht „wer fehlt wann".
- **Kalender** pflegen: Termine, Serien, „was sollen die Kinder mitbringen" (Erinnerung am Vorabend),
  Zusagen einsammeln. **„Betreuung fällt aus"** benachrichtigt sofort alle.
- **Aushänge** schreiben — auch nur fürs Team, mit Lesestand je Familie. Für „Krankheit in der Gruppe" gibt es
  eine Vorlage **ohne Namen**.
- **Familien, Kinder und Zugänge** verwalten; Steckbrief mit gebuchten Zeiten, Allergien und Einwilligungen.
  Je Familie: Eltern, Kinder und **Bezugspersonen** — mit oder ohne Zugang, je Person eigene Haken.
- **Vorrat:** Eltern um etwas bitten, Gebrachtes abhaken.
- **Notizen** (gemeinsam und live bearbeitbar, mit Zeichnungen), **Dokumente** (einzelne Ordner lassen sich
  für Eltern freigeben), **Kontakte**.

**Verwaltung (Leitung und Administrator)**

- Name, Farbe, Logo und App-Icon der Einrichtung, Rechtstexte (Impressum, Datenschutz).
- Übliche Betreuungszeit, Bundesland für die Feiertage, Listen für Einwilligungen und Vorrat.
- Zwei-Faktor-Anmeldung (TOTP), wahlweise je Rolle verpflichtend.
- Sicherungen — auf Wunsch so verschlüsselt, dass der Server selbst sie nicht lesen kann —, Zurückspielen.
- Papierkorb für Familien, Kinder, Termine und Abwesenheiten; Protokoll aller Änderungen.

Bewusst **nicht** enthalten: Fotos (erst, wenn Einwilligungen und Speicherort geklärt sind), Abrechnung,
Chat der Eltern untereinander.

## Rollen

| Rolle | Wer | Darf |
|---|---|---|
| **Administrator** | Technik | alles, dazu Protokoll, endgültiges Leeren des Papierkorbs, Sicherungen |
| **Leitung** | Tagesmutter / Tagesvater | alles Fachliche: Familien, Konten (anlegen, sperren, löschen), Einstellungen, Papierkorb |
| **Betreuer/in** | Mitarbeitende, Vertretung | den Betreuungstag (Anwesenheit, Tagesnotiz, Vorrat, Nachrichten, Krankmeldungen); einzeln zuschaltbar: Aushänge, Kalender, Dokumente, Kinder und Familien |
| **Eltern** | je Elternteil ein Zugang | sehen nur die Kinder der eigenen Familie — dort alles |
| **Bezugsperson** | Oma, Onkel, Freundin der Familie | sieht die Kinder der Familie, mit der sie verbunden ist, und darf abholen; alles Weitere je Haken |

Kinder sind Einträge, keine Konten. Die Regeln stehen an einer Stelle: [`rechte.js`](rechte.js).

**Familien und Verbindungen.** Zu einer Familie gehören 1–n Eltern, 1–n Kinder und 0–n Bezugspersonen.
Ein Zugang kann **mehrere Verbindungen** haben: Die Eltern des einen Kindes können Bezugsperson eines anderen
sein — ein Konto, eine Anmeldung, auf der Startseite stehen alle Kinder mit dem Vermerk, wozu sie gehören.
Wird eine Familie endgültig gelöscht, **bleiben ihre Zugänge bestehen**; sie gehören dann zu keiner Familie,
kommen so lange nicht in die App und lassen sich unter „Familien" neu zuordnen (oder löschen).

## Loslegen

Voraussetzung: [Node.js](https://nodejs.org) ab Version 22.

```bash
git clone git@github.com:AlexGutzeit/betreuung.git
cd betreuung
npm install
cp .env.example .env        # darin mindestens JWT_SECRET setzen:  openssl rand -base64 48
npm start
```

Beim **ersten** Start legt der Server die Datenbank an und schreibt die Zugangsdaten der beiden Erstkonten
`admin` und `leitung` in seine Ausgabe — **nur dieses eine Mal**, also notieren. Danach unter
<http://localhost:3000> anmelden, das Passwort ändern und unter *Familien* die erste Familie anlegen.

**Zum Ausprobieren** gibt es Beispieldaten — eine kleine Tagespflege mit erfundenen Familien:

```bash
DB_PATH=./data/demo.db node scripts/demo-daten.js
DB_PATH=./data/demo.db PORT=3001 JWT_SECRET=nur-zum-ausprobieren-mindestens-32-zeichen npm start
```

Alle Beispielkonten haben das Passwort `Demo-1234!`: `leitung`, `jana` (Betreuerin), `maria.sommer`,
`peter.sommer`, `wilma.winter`, `tom.berger` (Eltern) und `admin`. Das Skript weigert sich, in eine Datenbank
zu schreiben, in der es schon Familien gibt.

**Benachrichtigungen** (Web-Push) brauchen ein Schlüsselpaar in der `.env` und eine Adresse mit HTTPS; ohne
bleibt Push einfach aus. Alle Schalter sind in [`.env.example`](.env.example) beschrieben.

## Betrieb

- Empfohlen: hinter einem Proxy mit HTTPS (Caddy, nginx) auf demselben Rechner; die App lauscht dann nur auf
  `127.0.0.1`.
- [`deploy.sh`](deploy.sh) überträgt den Stand per `rsync` auf einen Server und prüft danach, ob der Dienst
  antwortet. Ziel und Dienstname kommen aus Umgebungsvariablen oder einer lokalen `.env.deploy`.
- Sicherungen: *Einstellungen → Backup*, nächtlich automatisch nach `backups/`. Mit `BACKUP_EMPFAENGER` in der
  `.env` werden sie verschlüsselt (`.adbk`); zum Entschlüsseln ohne die App liegt
  [`werkzeuge/sicherung-entschluesseln.html`](werkzeuge/sicherung-entschluesseln.html) bei.

## Vor dem Echtbetrieb

Die App verarbeitet Daten von Kindern, darunter Gesundheitsangaben (Allergien, Krankmeldungen). Das ist
rechtlich besonders geschützt. Vor dem ersten echten Einsatz:

- **Einwilligungen** der Eltern einholen und im Steckbrief anhaken — die Liste ist in den Einstellungen
  anpassbar.
- **Datenschutzerklärung und Impressum** in den Einstellungen hinterlegen.
- **Wo läuft die App?** Bei fremdem Hosting gehört ein Vertrag zur Auftragsverarbeitung dazu.
- **Zwei-Faktor-Anmeldung** mindestens für Leitung und Administrator einschalten.
- **Sicherungen** verschlüsseln und das Zurückspielen einmal üben.

Dieser Abschnitt ist eine Merkliste, keine Rechtsberatung.

## Technik

- **Server:** Node.js, Express 5, sql.js (SQLite im Arbeitsspeicher, wird laufend in eine Datei geschrieben),
  JWT-Sitzungen, Web-Push, Server-Sent Events für Live-Aktualisierung, pdfkit.
- **Oberfläche:** HTML, CSS und JavaScript ohne Framework und ohne Bauschritt; Service Worker für die
  Installation und für Push.
- **Aufbau:** `server.js` (Start, Schranken), `routes/` (je Thema eine Datei), `rechte.js` (wer darf was),
  `betreuung.js` (Fachregeln: Kalendertage, gebuchte Zeiten, Schließtage), `scheduler.js` (Erinnerungen,
  nächtliche Aufgaben), `database/init.js` (Schema), `public/` (Oberfläche).

Mehr dazu, wie der Code gedacht ist: [`ENTWICKLUNG.md`](ENTWICKLUNG.md).

## Tests

```bash
npm test                      # alle, nacheinander (dauert)
node tests/termine.js         # einer allein
```

Jede Datei unter `tests/` ist ein eigenständiges Programm: Sie startet sich einen Server mit frischer
Datenbank, prüft und räumt auf. Die `ui-*.js`-Tests klicken die App in einem echten (unsichtbaren) Browser
durch — als Leitung, Betreuerin und Eltern gleichzeitig. Übersicht: [`tests/README.md`](tests/README.md).

## Herkunft und Lizenz

Der Unterbau — Anmeldung, Zwei-Faktor, Sicherungen, Push, Notizen, Dokumente, Erscheinungsbild — stammt aus
der App *Arbeitsdoku* desselben Autors. Der Fachteil für die Kinderbetreuung ist neu.

[MIT-Lizenz](LICENSE) © 2026 Alex Gutzeit
