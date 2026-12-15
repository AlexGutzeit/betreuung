# Werkstattbuch

Wie die App gedacht ist — für alle, die daran weiterbauen. Was sie kann, steht im [README](README.md); hier
steht, **warum** sie so gebaut ist und worauf man beim Ändern achten muss.

## Grundentscheidungen

**Das Kind ist ein Eintrag, kein Konto.** Konten haben nur Erwachsene. Eltern hängen an einer *Familie*, Kinder
auch — so sehen beide Elternteile dasselbe, Geschwister erscheinen gemeinsam, und eine Lesebestätigung oder
Zusage gilt *je Familie*, nicht je Person.

**Vier Rollen, eine Regelstelle.** `admin`, `leitung`, `betreuer`, `eltern`. Wer was darf, steht in
[`rechte.js`](rechte.js) — und nur dort. Die Oberfläche hat einen Spiegel davon (`istTeam()`, `darfTermine()` …
in `public/js/app-1-core.js`), der aber nur entscheidet, was *angezeigt* wird. Geprüft wird immer am Server.

**Eltern sehen nur die eigene Familie.** Jede Route, die ein Kind berührt, holt es über
`rechte.kindFuer(db, user, id)` bzw. `rechte.kinderVon(db, user)`. Ein fremdes Kind ist für Eltern „nicht
gefunden" (404), nicht „verboten" — so verrät die Antwort nicht einmal, dass es existiert.
`tests/rechte-eltern.js` läuft dafür alle Routen mit einem Elternkonto ab.

**Mitteilen statt genehmigen.** Krank- und Urlaubsmeldungen der Eltern sind Mitteilungen. Das Team hakt sie
als *gesehen* ab; abgelehnt wird nichts.

**Was das Team selbst einträgt, hat es gesehen.** Zähler und „neu"-Marken entstehen nur durch das, was von der
jeweils anderen Seite kommt.

**Keine Fotos.** Bewusst zurückgestellt, bis Einwilligungen und Speicherort geklärt sind.

## Aufbau

```
server.js            Start, Sicherheits-Kopfzeilen, Schranken, Einhängen der Routen
rechte.js            wer darf was — die einzige Regelstelle
betreuung.js         Fachregeln ohne Datenbankwissen: Kalendertage, gebuchte Zeiten, Schließtage, Texte
feiertage.js         gesetzliche Feiertage je Bundesland
scheduler.js         Minutenlauf (Erinnerungen) und Tageslauf (Aufräumen, Serien nachziehen)
push.js              Web-Push: Kategorien, wer bekommt was
sse.js               Live-Signale an offene Browser
reste.js             was beim Löschen mitgehen muss (siehe „Löschen")
konto-loeschen.js    Konto, Kind, Familie endgültig entfernen — mit Vorschau
database/init.js     Schema und Erstkonten
routes/              je Thema eine Datei
public/              Oberfläche (ohne Bauschritt)
tests/               je Datei ein eigenständiges Prüfprogramm
```

### Daten

- `familien` → `kinder`; `users.familie_id` nennt die Familie, in der ein Konto **Eltern** ist (höchstens eine).
- `bezugspersonen`: Menschen rund um eine Familie (n:m zwischen Familie und Person). `user_id` ist freiwillig —
  ohne ist es nur ein Eintrag („darf abholen", „im Notfall anrufen"), mit ist es eine **Verbindung** dieses
  Kontos zu dieser Familie, mit eigenen Haken (`abholen`, `r_kalender`, `r_aushang`, `r_melden`,
  `r_nachrichten`, `r_tagesnotiz` — vergibt das Team) und der Freigabe `gesundheit` (geben nur die Eltern,
  siehe „Freigaben"). Bis Dezember 2026 standen Kontakte je Kind (`kind_kontakte`);
  `kontakteUmziehen()` zieht einen älteren Stand beim Start um.
- Je Kind und Tag: `anwesenheit` (gebracht/abgeholt), `tagesnotizen`, `abholungen` — EINE Zeile je Kind und Tag:
  entweder steht fest, wer kommt (`status = 'fest'`), oder es läuft eine Anfrage (`'offen'`).
- `kind_abwesenheit` (krank, Urlaub, sonst), `vorrat` (Bitten), `termine` mit `termin_serien`,
  `termin_zusagen` und `termin_beitraege` (wer bringt was), `nachrichten` mit `nachricht_gelesen`,
  `bulletin_entries` mit `bulletin_gelesen`.
- Das Schema steht **einmal** in `schemaSichern()`; neue Spalten kommen über `spalteSichern()` dazu, damit
  eine ältere Datenbank beim Start ohne Handarbeit nachzieht.

**Kalendertage sind Text** (`'2026-12-24'`), Uhrzeiten auch (`'07:30'`), beides in deutscher Ortszeit. Gerechnet
wird über `betreuung.tagPlus()` und Verwandte, nie mit `+ 86400000`: An den Tagen der Zeitumstellung ist ein
Tag 23 oder 25 Stunden lang. Zeitstempel der Datenbank (`created_at` …) sind dagegen UTC.

**sql.js hält die Datenbank im Arbeitsspeicher** und schreibt sie im Takt in die Datei. Daraus folgt: Es darf
nie ein zweiter Prozess dieselbe Datei beschreiben — der letzte Schreiber gewinnt und überschreibt den anderen.
Hilfsskripte arbeiten deshalb auf einer Kopie oder bei gestopptem Server.

### Verbindungen: Eltern und Bezugspersonen

Die Rolle `eltern` meint die ganze **Familienseite** — Eltern wie Bezugspersonen. Was ein solches Konto darf,
hängt nicht an der Rolle, sondern an seinen **Verbindungen** (`rechte.verbindungen(db, user)`): als Eltern
einer Familie (alles) und/oder als Bezugsperson anderer Familien (je Haken). Daraus folgt für jede Route:

- **Nie „die Familie des Kontos"** annehmen — es kann mehrere geben. Immer fragen: *in welcher Familie* und
  *mit welchem Recht* — `kinderVon(db, user, recht)`, `kindFuer(db, user, kindId, recht)`,
  `darfFamilie(db, user, familieId, recht)`.
- Was **für die Familie** gilt (Aushang bestätigen, zum Fest zusagen, Mitbring-Liste, Vorrat, Steckbrief und
  Bezugspersonen pflegen, „Wer kann abholen?" fragen), tun nur die **Eltern**: `istElternIn()` /
  `elternFamilien()`. Eine Bezugsperson liest dort mit.
- Meldungen an „die Familie" gehen an `familieKontoIds(db, familieId, recht)` — Eltern und die Bezugspersonen
  mit diesem Haken. Tut eine Bezugsperson etwas für die Familie (krank melden, Nachricht schreiben), erfahren
  es zusätzlich die Eltern.
- Ein Konto **ohne Verbindung zu einer laufenden Familie ruht** (`kontoRuht`): keine Anmeldung, laufende
  Sitzungen enden. Das trifft Eltern einer Familie im Papierkorb genauso wie eine Bezugsperson, deren Eintrag
  die Eltern entfernt haben.
- Die Oberfläche bekommt mit Anmeldung und `/api/auth/me` eine Kurzfassung (`ist_eltern`, `f_rechte`) für Menü
  und Seitenwahl, und je Kind `art` und `rechte`. Ändert sich an den Familien etwas, holt sie sich das neu
  (Signal `familien`). **Geprüft wird trotzdem am Server** — die Oberfläche blendet nur aus.
- Rechte und Zugänge vergibt nur das Team; die Eltern pflegen Namen, Telefon, „darf abholen" und „Notfall".

**Abholanfrage.** `POST /api/abholungen/anfrage` legt die offene Zeile an und meldet an alle mit `abholen`;
`…/:id/uebernehmen` setzt sie mit `WHERE status = 'offen'` auf „fest" — wer zu spät kommt, ändert nichts und
bekommt 409 mit dem Namen des Schnelleren. `…/freigeben` macht sie wieder offen. Fragt das **Team**, geht die
Meldung ohne Kategorie raus (kommt also immer an). Der Zeitplaner erinnert einmal
(`abholanfragenErinnern`, Einstellung `abholanfrage_erinnerung_min`, 0 = aus).

### Freigaben: jeder für sich und sein Kind

Was über einen Menschen Auskunft gibt und nicht zur Arbeit der Betreuung gebraucht wird, sehen andere nur, wenn
**derjenige selbst** es freigegeben hat — für ein Kind seine Eltern. Das Team setzt solche Freigaben nicht
stellvertretend, auch nicht die Leitung.

- **Geburtstag eines Kindes** (`kinder.geburtstag_zeigen`): Team und Eltern sehen ihn immer, alle anderen — andere
  Familien und auch die eigenen Bezugspersonen — nur mit Freigabe (`rechte.siehtGeburtstag`). Das gilt für
  Kalender und Startseite (`termine.geburtstageIm`), für Geburtsdatum und Alter im Steckbrief und für „geboren am"
  im Stundennachweis. Die Route nimmt das Feld nur von den Eltern an (`NUR_ELTERN` in `routes/familien.js`); ein
  neues Kind beginnt ohne Freigabe.
- **Geburtstag eines Erwachsenen** (`kontakt_profil.geburtstag` als `MM-TT`, bewusst ohne Jahr, dazu
  `geburtstag_zeigen`): steht für niemanden im Kalender, auch nicht fürs Team, solange der Haken fehlt.
- **Allergien, Hinweise, Kinderarzt** (`bezugspersonen.gesundheit`): Team und Eltern sehen sie immer — das Team
  braucht sie zur Arbeit. Eine Bezugsperson mit Zugang sieht sie nur, wenn die Eltern es **für diese Person**
  freigegeben haben (Karte „Gesundheit und Hinweise" im Steckbrief; gilt für alle Kinder der Familie). Der Haken
  steht in `rechte.BEZUG_RECHTE` neben den Rechten des Teams, damit `verbindungen()` ihn wie die anderen
  ausliefert — setzen können ihn aber nur Eltern dieser Familie (`rechte.BEZUG_FREIGABEN`, `bezugFelder` in
  `routes/familien.js`); was das Team dazu schickt, wird überlesen. Am 15.12.2026 war das für wenige Stunden ein
  Recht vom Team mit Vorgabe „ja" (`r_gesundheit`): Diese Spalte wird beim Start entfernt und **nicht**
  übernommen — ein Haken des Teams ist keine Freigabe der Eltern.
- **Kontaktdaten** (`kontakt_profil`): Telefon und E-Mail sieht die Betreuung, andere nur mit Haken. Eltern stehen
  mit Familie und den Vornamen ihrer Kinder in der Kontaktliste — eine Bezugsperson gibt nur *sich* frei, also
  ohne Familie und Kinder. Ihre selbst eingetragene Nummer erscheint in der Liste der Bezugspersonen als
  `telefon_profil` und geht der vor, die die Familie eingetragen hat.
- Im Protokoll steht, **wer** freigegeben hat, nie der Inhalt (kein Datum, keine Nummer).

Neue Angaben dieser Art bekommen denselben Zuschnitt: Vorgabe „nein", ein Haken beim Betroffenen, eine Stelle
am Server, die entscheidet, was das Haus verlässt.

### Löschen

Was aufbewahrt werden muss, hängt hier am **Kind** und an der **Familie** (Anwesenheit, Stundennachweis,
Abwesenheiten) — nicht am Konto. Daraus folgt, wer wie gelöscht wird:

1. **Familien, Kinder, Termine, Abwesenheiten, Nachrichten: Papierkorb** (`deleted_at`). Rückholbar durch die
   Leitung. Die Elternkonten einer Familie im Papierkorb *ruhen* (`rechte.kontoRuht`) — sie kommen nicht mehr
   in die App, sind nach dem Wiederherstellen aber unverändert da. Endgültig aus dem Papierkorb entfernt nur
   der Administrator; `konto-loeschen.js` zeigt vorher, was mitgeht. **Die Zugänge gehen dabei nicht mit:**
   Elternkonten verlieren nur die Familie (`familie_id = NULL`), Bezugspersonen nur diese Verbindung. Wer danach
   zu keiner Familie gehört, steht unter „Familien" als „Zugang ohne Familie" und lässt sich neu zuordnen.
   Verlässt ein Elternkonto seine Familie, gehen seine Lesevermerke an den Aushängen mit der alten Familie
   (`familieVerlassen`) — sonst gälte die neue Familie als „hat bestätigt".
2. **Konten: einfach löschen** (Leitung und Administrator, `DELETE /api/users/:id`). An einem Zugang hängt
   nichts, was bleiben müsste: Die eigenen Notizen gehen mit, Aushänge, Nachrichten und Termine bleiben stehen,
   die Kinder sowieso. Der **Eintrag** einer Bezugsperson bleibt, wenn ihr Zugang gelöscht wird — sie darf ja
   weiter abholen. In einer Zeiterfassung wäre das anders — dort hängen die gearbeiteten Stunden am Konto.
3. **Sperren** eines Kontos ist nur für „vorübergehend nicht": kein Zugang, nichts wird gelöscht, jederzeit
   aufhebbar. (Im Code heißt das `active = 0` und `/deactivate`.)

Der Fremdschlüssel-Schutz von SQLite ist bewusst **aus**: sql.js schaltet ihn beim Speichern ohnehin ab, er
gälte also nur bis zum ersten Schreiben in die Datei — das Verhalten hinge an der Uhrzeit. Was an einem
Datensatz hängt, zählt darum [`reste.js`](reste.js) auf. **Wer eine
Tabelle anlegt, die auf Kinder, Familien oder Konten verweist, trägt sie dort ein** — `tests/reste.js` findet
Tabellen, die fehlen.

### Live, Zähler, Push

**Live-Signale tragen keine Daten.** `broadcast('termine')` sagt nur: „an den Terminen hat sich etwas getan".
Die offene Seite holt sich daraufhin frisch, was *sie* sehen darf — so kann ein Signal nie etwas verraten.
Welche Seite auf welches Signal hört, steht in der Tabelle `LIVE` (`app-2-auth-layout.js`).
Wer gerade in der Seite tippt, dem wird sie nicht neu aufgebaut; ein offener Nachrichten-Faden wird nur ergänzt.

**Zähler am Menü** gibt es in zwei Sorten ([`routes/badges.js`](routes/badges.js)):

- *seit dem letzten Besuch* (Aushänge, Notizen, Tagesnotiz) — fällt beim Öffnen der Seite auf null;
- *solange offen* (Nachrichten, Krankmeldungen, Abholmeldungen, Vorrat, unbestätigte Aushänge) — verschwindet
  erst, wenn die Sache erledigt ist.

Die Regel dahinter: **Ein Zähler steht an dem Menüpunkt, auf dessen Seite man ihn loswird.** Sonst bleibt er
stehen und niemand weiß, warum.

**Push** hat Kategorien, die jeder für sich abschalten kann (`push.js → KATEGORIEN`). Ausnahme sind Meldungen
**ohne Kategorie** — „Betreuung fällt aus" und die Abholbitte der Betreuung kommen immer an. (`dringend: true`
betrifft nur die Zustellung: sofort statt akkuschonend.)

### Zeitplaner

`scheduler.js` kennt zwei Takte: jede Minute `erinnerungenPruefen` (Termin-Erinnerung am Vorabend zur
eingestellten Uhrzeit, Notiz-Erinnerungen) und einmal am Tag das Aufräumen (abgelaufene Aushänge, alter
Papierkorb, Serien in die Zukunft nachziehen). Was verschickt wurde, merkt sich `termin_erinnert` — ein
Neustart schickt nichts doppelt. Lief der Server zur Uhrzeit nicht, holt der nächste Lauf am selben Abend es
nach; am nächsten Morgen verfällt die Erinnerung.

**Serien** sind ausgeschriebene Einzeltermine mit gemeinsamer `serie_id`, keine Regel, die beim Anzeigen
berechnet wird. Das macht „nur diesen Termin ändern" trivial und hält Zusagen am einzelnen Termin.

## Oberfläche

Klassische Skripte ohne Module, in fester Reihenfolge von `index.html` geladen; alles ist global. Das ist
gewollt schlicht — kein Bauschritt, jede Datei direkt lesbar.

- **Eine Seite = eine Funktion** `async function renderX()`: Rahmen zeichnen, `seiteLaden()` holt die Daten,
  dann Inhalt und Ereignisse. Die Adresse (`#/kalender`) wählt sie in `seiteWaehlen()` aus.
- **Seitenwache:** Eine Seitenfunktion zeichnet nur, wenn ihre Adresse noch die aktuelle ist. Wer aus einer
  Seite heraus eine *andere* zeigen will, wechselt die Adresse (`navigate()`), statt deren Funktion zu rufen.
- **Dialoge:** `formDialog()` aus `bausteine.js` für alles mit Feldern (liefert das Ergebnis oder `null`;
  `return false` in `beiOk` hält ihn offen, `box.fehler()` zeigt den Grund), `confirmModal()` und
  `choiceModal()` für Rückfragen. „Zurück" am Handy schließt den Dialog, nicht die Seite.
- **Texte aus der Datenbank** gehen immer durch `esc()` bzw. `textHtml()` ins HTML.
- Nach jeder Änderung an Dateien unter `public/`: `CACHE_VERSION` in `sw.js` und das `?v=` in `index.html`
  hochzählen — sonst sieht ein installiertes Handy weiter den alten Stand.

**Eine neue Seite** braucht: die Funktion (eigene Datei `seite-….js`, in `index.html` eintragen), einen Eintrag
in `SEITEN` und `seiteWaehlen()` (`app-1-core.js`), einen Menüpunkt in `menuePunkte()` und — wenn sie live
mitlaufen soll — eine Zeile in `LIVE`. Dann eine Zeile in `tests/ui-seiten.js`.

## Tests

Jede Datei unter `tests/` läuft allein: `node tests/<name>.js`. Ende mit Exit-Code 0 heißt bestanden.

- **Server-Tests** nutzen `tests/hilfen/app.js`: die echte App im selben Prozess, frische Datenbank, Push
  abgefangen (`t.gemeldet()` zeigt, wer welche Meldung bekommen hätte).
- **Oberflächentests** (`ui-*.js`) nutzen `tests/hilfen/browser.js`: eigener Server mit Beispieldaten, echter
  Browser ohne Fenster, mehrere Menschen gleichzeitig. Konsolen- und Skriptfehler werden mitgelesen —
  `t.fehlerfrei()` macht daraus eine Prüfung.
- Die übrigen Tests stammen aus dem Unterbau und starten sich ihren Server selbst.

Zwei Gewohnheiten, die sich bewährt haben:

**Gegenprobe.** Ein grüner Test beweist nur etwas, wenn er rot wird, sobald die Regel fehlt. Nach einem neuen
Test die geprüfte Stelle kurz absichtlich kaputt machen und nachsehen, ob er es merkt. Mehrfach war die
Antwort zunächst „nein".

**Nachsehen, was ankommt.** Oberflächentests prüfen nach jedem Klick am Server nach, was gespeichert ist —
nicht nur, was die Seite danach anzeigt.

**Zeitfallen:** Tests rechnen mit „heute" in deutscher Ortszeit und mit Wochentagen. Feste Daten in der Zukunft
werden irgendwann Vergangenheit; relative Daten (`heute + 9, nächster Werktag`) altern nicht.

## Was aus der Vorlage stammt

Anmeldung mit gleitender Sitzung und Bremse gegen Durchprobieren, Zwei-Faktor (TOTP), Profilbild, Web-Push,
verschlüsselte Sicherungen und Zurückspielen, Protokoll, Rechtstexte, Erscheinungsbild (Farbe, Logo, Icon),
Notizen mit Live-Bearbeitung und Zeichnungen, Dokumente. Dort ist viel Erfahrung eingeflossen — die Kommentare
an den jeweiligen Stellen erzählen sie. Zwei innere Kennungen der Verschlüsselung tragen deshalb noch den
alten Namen (`arbeitsdoku-sicherung-v1`, `arbeitsdoku-2fa-v1`); sie zu ändern, brächte nichts außer
Unverträglichkeit.

## Offen

- Datenschutz: Texte, Einwilligungsbogen, Löschfristen (z. B. Anwesenheit nach Vertragsende).
- Wo die App laufen soll; danach `deploy.sh` und die Sicherung auf einen zweiten Rechner einrichten.
- Fotos — erst mit geklärter Einwilligung.
- Ideen: Essensplan der Woche, Kalender-Abo (iCal), Übergabe-Unterschrift beim Abholen, mehrere Gruppen.
