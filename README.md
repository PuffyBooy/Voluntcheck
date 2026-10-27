# Volontärs-Alarm · campus a college

**Auto-Claim:** Sobald in der Artikelverwaltung ein neuer **ausstehender** Text einer **Volontärin oder eines
Volontärs** liegt (**Version 1–3**, Typ egal – auch Honorar/Sachpreis), ruft die App die Bearbeiten-Seite auf. Damit ist
der Text **eine Stunde für dich reserviert**. Danach kommt eine Nachricht aufs Handy:
„✅ Geclaimt: <Titel>“ – oder „⚠️ Nicht geclaimt: <Titel>“ mit Grund (z. B. jemand anders bearbeitet ihn gerade).

| Was | Woher |
|---|---|
| Ausstehende Texte | Artikelverwaltung `/artikel`, Status „Ausstehend“ (Login nötig) |
| Volontär*in? | Rang in der Spalte Autor (sonst öffentliches Profil) |
| Version | Titel-Spalte („… \| Version 2“) – ab Version 4 wird nicht geclaimt |
| Typ | Spalte Typ – wird nur angezeigt, nicht gefiltert |

Nicht geclaimt werden: Redakteur*innen, Version 4+, Personen in `ignored-authors.txt`, unbekannter Rang.
Jede Version eines Texts wird höchstens einmal geclaimt.

- **Höchstens 3 gleichzeitig reserviert** (einstellbar 1–5 in der Steuerzentrale bzw. Actions → Bot-Einstellung; gilt ab
  dem nächsten Lauf). Das ist eine Grenze für gleichzeitig, nicht pro Tag: Ein Platz wird frei, wenn die Stunde um ist oder
  der Text nicht mehr „Ausstehend“ ist. Passende Texte ohne freien Platz melden sich einmal mit „⏳ Wartet“ und werden geclaimt, sobald ein
  Platz frei wird (falls sie dann noch ausstehen).
- **Zufällige Wartezeit (derzeit aus):** Pro neuem Text kann einmal eine Wartezeit gewürfelt werden; geclaimt wird im
  ersten Lauf danach. Einschalten: Repo-Variable `CLAIM_DELAY_MAX` = Höchstwartezeit in Minuten (z. B. `20`). Leer oder
  `0` = aus, es wird sofort geclaimt.
- **Zufällige Reihenfolge**, wenn mehrere Texte gleichzeitig dran sind.

### ⚡ Turbo (auf Knopfdruck)

Für eine Weile (Standard 10 Min., wählbar 5 bis 120 Min.) prüft der Bot **alle 30 Sekunden** und claimt **sofort jeden** passenden
Text – **ohne Gleichzeitig-Limit** (höchstens 10 pro Turbo). Regeln sonst wie immer (Volontär*in, bis Version 3, Ausschlussliste).
Du bekommst „⚡ Turbo an“ und am Ende „⚡ Turbo aus – N geclaimt“. Läuft auch außerhalb von 8–22 Uhr.
Kostet so viele GitHub-Minuten, wie er läuft (60 Min. Turbo ≈ 60 Minuten vom Kontingent – die normalen Prüfungen brauchen
schon gut 2.500 der 3.000 Minuten im Monat). **Während Turbo läuft, warten andere Läufe** (Freigabe, Bot-Schalter, Einstellung,
normale Prüfung) – sie starten, wenn er fertig ist. In der Steuerzentrale gibt es dafür **⏹ Turbo stoppen**. Schlagen 10
Runden in Folge fehl (≈ 5 Min., z. B. Login abgelaufen), bricht er von selbst ab und meldet es.

Starten – eine der drei Möglichkeiten:
- **GitHub-App am Handy:** Repo → Actions → Volontärs-Check → Run workflow → **Turbo** anhaken (Test egal) → Run.
- **cron-job.org:** zweiten Cronjob anlegen, gleich wie der normale (URL, Headers, POST), aber Zeitplan deaktiviert und
  Body `{"ref":"main","inputs":{"test":"false","turbo":"true","turbo_minuten":"10"}}`. Turbo starten = bei diesem Job
  **Test run** drücken.
- **Kurzbefehl am iPhone/Mac** („Inhalt von URL abrufen“, Methode POST, dieselbe URL, Headers und derselbe Body wie oben) –
  dann reicht ein Tipp auf dem Home-Bildschirm.

**Beim Einschalten** werden die gerade wartenden Texte **nicht** geclaimt (die könnte schon jemand bearbeiten) – du
bekommst nur eine Liste. Ab dann wird jeder neue passende Text geclaimt.

**Ausschalten:** GitHub → Settings → Secrets and variables → Actions → Reiter **Variables** → `AUTO_CLAIM` = `false`.
Dann kommen wieder nur Benachrichtigungen (Volontär*innen ohne Honorar/Sachpreis), ohne Claimen. Variable löschen = wieder an.

Variante B (eigener Server, unten) arbeitet noch mit veröffentlichten Artikeln und der Tag-Sperrliste `blocked-tags.txt`.

## 📝 Textkontrolle (Dry-Run)

Nach jedem Claim liest der Bot die Bearbeiten-Seite aus (Titel, Vorspann, Fließtext mit Zwischenüberschriften/Fett/
Kursiv/Links, Kategorie, Typ, Bilder mit Bildtitel/Bildtext/Copyright, Tags, Co-Autor-Vorschläge, Schule mit
Bundesland) und speichert die Version im Branch `state` unter `texte/<artikel-id>/v<version>.json`. Danach lässt ein
zweiter Schritt im selben Lauf den Text von Claude prüfen – mit Websuche für den Faktencheck, nach den Richtlinien in
`prompts/` – und legt das Ergebnis unter `pruefungen/<artikel-id>-v<version>.md` (zum Lesen) und `.json` ab. Du bekommst
eine ntfy-Nachricht „📝 Dry-Run: Zurückweisen/Veröffentlichen – <Titel>“ mit Link zur Prüfung.
**Im Dry-Run wird nichts eingetragen und nichts geklickt.** Freigeben und Ausführen kommt im nächsten Schritt.

**Einrichten:** GitHub → Settings → Secrets and variables → Actions → Secret `ANTHROPIC_API_KEY` anlegen. Ohne Key wird
nur ausgelesen und gespeichert, nicht geprüft. Ein- und ausschalten über den **Bot-Schalter** (Modus `korrigieren` bzw.
`claimen`, siehe unten).

**Von Hand prüfen:** Actions → **Textkontrolle** → Run workflow. Leer = wartende Texte; mit Artikel-ID = diesen Text
(neueste gespeicherte Version) noch einmal prüfen, z. B. nachdem du die Richtlinien geändert hast.

- **Einstellungen** in `config.json`: Modell (`claude-opus-5-5`), Aufwand, max. Texte pro Lauf (3), Med-Uni-Themen.
  Die Aufgabe für Claude steht in `prompts/aufgabe-textkontrolle.md`, die Richtlinien daneben – Änderungen dort wirken
  ab dem nächsten Lauf. Blockliste bleibt `ignored-authors.txt`.
- **Kosten** pro Monat: `pruefungen/kosten.json` im Branch `state` (Texte, Dollar, Suchen, Tokens, Actions-Minuten).
- **Monatslimit** in `config.json`: `maxDollarProMonat` (Standard 50 $) und `maxMinutenProMonat` (Standard 300
  Actions-Minuten für die Prüfungen). Ist eines erreicht, wird bis Monatsende nur noch geclaimt (Nachricht „⏸️
  Textkontrolle pausiert“) – so bleibt das Actions-Kontingent für das Claimen. Von Hand mit Artikel-ID geht trotzdem.
- **Med Uni Innsbruck:** Bundesland über die Postleitzahl der Schule (Tirol 6000–6699 + 99xx, Vorarlberg 6700–6999).
  Nicht teilnahmeberechtigt → eigene Nachricht „🚫 Med Uni …“, nichts wird gelöscht.
- **Goldstern-Kandidaten** (nie bei Honorartexten): eigene Nachricht „⭐ …“ mit Link und Empfehlungstext.
- **Fehlt etwas auf der Seite** (Seite geändert), wird der Text nicht geprüft; die Meldung nennt das fehlende Element.
  Alle Stellen, an denen gelesen wird, stehen in `lib/selectors.js`.
- Texte werden nach 180 Tagen aus `texte/` gelöscht. Erstversionen werden vor Folgeversionen geclaimt.

### 📱 Steuerzentrale (GitHub Pages)

`https://puffybooy.github.io/Voluntcheck/` (Einrichtung unten bei „Einmal einrichten“). Drei Reiter:

- **Übersicht** – Bot-Modus umschalten (korrigieren / claimen / benachrichtigen / aus), **Gleichzeitig claimen** (1–5
  Texte), **⚡ Turbo** (5–20 Min.),
  **▶️ Jetzt prüfen**, **🧪 Test-Lauf**, **📝 Wartende prüfen**, **📄 Seite erfassen**; dazu Status: reservierte Texte
  mit Restzeit, Warteschlange, Kosten und Actions-Minuten im Monat, was gerade läuft, letzte Läufe mit Log-Link und
  die zuletzt gefundenen Texte.
- **Freigabe** – alle Prüfungen, offene zuerst (siehe unten).
- **Honorarnote** – die Monatstabellen aus `honorarnote/honorarnote-textbearbeitung.md`, mit **Export**: pro Monat
  „📄 PDF“ (Druckansicht mit Summe, im Druckdialog „Als PDF sichern“; optional mit deinem Namen) und „📊 Excel“ (CSV, öffnet
  sich in Excel mit Umlauten richtig), oder alle Monate auf einmal als CSV.

### ✅ Freigabe per Knopf (Zurückweisen / Veröffentlichen)

Jede ntfy-Nachricht „📝 Dry-Run …“ hat einen Knopf **Freigeben**. Er öffnet die Freigabe-Seite mit der Prüfung:
Begründung, Feedback (änderbar), kleine Korrekturen (abwählbar), Faktencheck – und nur die Knöpfe, die zum
Vorschlag der Prüfung passen (jeder mit seinem eigenen Feedback darüber):

| Vorschlag der Prüfung | Knöpfe |
|---|---|
| Zurückweisen | **↩️ Zurückweisen** |
| Veröffentlichen | **✅ Veröffentlichen** |
| Veröffentlichen, aber mit Goldstern-Potenzial | **✅ Veröffentlichen** oder **☆ Zurückweisen mit Goldstern-Tipps** |
| Goldstern-Kandidat | **⭐ Veröffentlichen + Goldstern** |

- **Zurückweisen** trägt das Feedback als Zurückweisungsgrund ein und weist zurück.
- **Veröffentlichen** baut die angehakten kleinen Korrekturen ein, löscht Notizen am Textende, setzt bei
  herausragenden Texten den Tag „Best of campus a college“, trägt das Feedback als Kommentar ein und veröffentlicht.
- Neben jedem Knopf: **🧪 Probelauf** – macht alles bis kurz vor dem Absenden, schickt aber nichts ab.

Willst du einmal anders entscheiden als vorgeschlagen, geht das auf der Plattform selbst oder unter
Actions → Freigabe → Run workflow (Aktion frei wählbar).

**Goldstern:** Der Bot vergibt nie selbst einen Goldstern. Bei einem **Goldstern-Kandidaten** steht oben eine goldene
Karte mit der Checkliste (sieben Kriterien aus „Der perfekte Text“, je ✓/✗ mit Beleg aus dem Text) und dem
Empfehlungstext an die Redaktion (Knopf „Empfehlung kopieren“). „⭐ Veröffentlichen + Goldstern“ trägt ein Feedback ein,
das den Text lobt und sagt, dass er für einen Goldstern empfohlen wurde; danach kommt die Empfehlung mit Link aufs
Handy, damit du sie an die Redaktion schicken kannst, und in der Honorarnote steht „Goldstern-Empfehlung“.
Hat ein Text **Goldstern-Potenzial**, zeigt die Seite „☆ Goldstern-Potenzial“ mit dem, was fehlt. Ist er trotzdem
schon veröffentlichungsreif, gibt es zwei Knöpfe: veröffentlichen – oder **„☆ Zurückweisen mit Goldstern-Tipps“**:
Feedback, das sagt, dass der Text schon gut ist, und konkret nennt, womit er einen Goldstern bekommen könnte (in der
Honorarnote steht „mit Goldstern-Tipps“). Honorartexte bekommen nie einen Goldstern-Vorschlag.

Der Bot bedient dafür die echte Bearbeiten-Seite in einem unsichtbaren Browser (wie ein Klick von dir). Er **bricht
ab und meldet es**, statt zu raten, wenn: der Text nicht mehr „Ausstehend“ ist (schon veröffentlicht oder
zurückgewiesen), seit der Prüfung geändert wurde, jemand anders ihn gerade bearbeitet, der Editor den Text nicht richtig
geladen hat, eine Korrektur nicht eindeutig im Text steht, Co-Autor*innen noch eingetragen werden müssen, oder die Seite
das Formular nicht annimmt. Klappt nach dem Abschicken die Kontrolle nicht, heißt es „Abgeschickt, aber nicht
bestätigt – bitte nachsehen“; ein zweiter Klick schickt nichts doppelt. Kategorie und Goldsterne fasst er nie an, das Feld „Alternativer Titel“ bleibt leer.
Nach jedem Klick kommt eine Zeile in `honorarnote/honorarnote-textbearbeitung.md` (Branch `state`), und eine
Nachricht „✅ Veröffentlicht …“ bzw. „↩️ Zurückgewiesen …“ aufs Handy.

**Einmal einrichten:**
1. GitHub → Repo → **Settings → Pages** → Source „Deploy from a branch“ → Branch `main`, Ordner `/docs` → Save.
   Die Seite liegt dann unter `https://puffybooy.github.io/Voluntcheck/` (enthält keine Daten, nur die Knöpfe).
2. github.com → Settings → Developer settings → **Fine-grained tokens** → Generate: nur Repository `Voluntcheck`,
   Rechte **Contents: Read**, **Actions: Read and write** und **Variables: Read and write** (nur für den Schalter
   GitHub/Server). Den Token beim ersten Öffnen der Seite einfügen – er
   bleibt nur in deinem Browser gespeichert.

Ohne Seite geht es auch in der GitHub-App: **Actions → Freigabe → Run workflow** (Artikel-ID wie `18182-v1`, Aktion,
optional eigenes Feedback, Probelauf).

**Seite erfassen** (für Anpassungen am Auslesen): Actions → **Seite erfassen** → Run workflow. Ohne Link nimmt er die
Texte, die der Bot gerade reserviert hat; Download unter **Artifacts** (1 Tag). Sicherheits-Token sind entfernt, der
Inhalt nicht – nur an Claude weitergeben.

## 👥 Team: andere bekommen Benachrichtigungen oder Claims

Kolleg*innen mit eigenem campus-a-college-Konto können Rechte bekommen – und du nimmst sie jederzeit wieder weg.
Vergeben wird im **Geldfass** unter **Admin → Bot**:

- **Benachrichtigungen:** Nachricht aufs Handy (ntfy, eigenes Thema), wenn ein passender Volontär*innen-Text wartet,
  den der Bot nicht schon für jemanden geclaimt hat – dieselbe Nachricht wie dein „Volontärs-Alarm“, pro Text einmal.
- **Claimen mit eigenem Login:** Der Bot reserviert Texte für ihr campus-Konto. **Du zuerst** (bis dein
  Gleichzeitig-Limit voll ist), danach **reihum** an die anderen mit freiem Platz. Das Limit pro Person (1–5) legst du
  fest. Sie bekommen „✅ Für dich geclaimt: …“.

Der **Bot-Modus gilt für alle**: `benachrichtigen` = nur Benachrichtigungen (auch fürs Team); `claimen`/`korrigieren` =
Claimen (wer Benachrichtigungen hat, bekommt die Texte gemeldet, die dabei übrig bleiben); `aus` = auch fürs Team
nichts. **Turbo** claimt nur für dich. Texte, die für andere geclaimt werden, werden weder ausgelesen noch geprüft –
Textkontrolle und Freigabe gibt es nur für dich.

**Einmal einrichten:**
1. Am eigenen Rechner im Repo `node scripts/team-schluessel.js` starten. Es gibt ein neues Schlüsselpaar und ein
   API-Token aus (mit derselben Anleitung) und speichert nichts.
2. GitHub → Repo → **Settings → Secrets and variables → Actions**: Secrets `TEAM_PRIVATE_KEY` (der private Schlüssel,
   alle Zeilen mit BEGIN/END) und `TEAM_API_TOKEN` (das Token); Reiter Variables: `TEAM_API_URL` = Adresse des
   Geldfass, z. B. `https://campus-a-larp.company`.
3. Geldfass: in die `.env` `BOT_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n…"` (eine Zeile, `\n` als Zeilenumbruch – genau
   wie vom Skript ausgegeben) und `BOT_API_TOKEN` (dasselbe Token) eintragen, dann das Geldfass **neu starten**.
4. Zur Kontrolle einen **🧪 Test-Lauf** starten: Im Log steht „Team: N Person(en) …“; klappt das Laden nicht, steht der
   Grund in der Test-Nachricht. Im Test wird auch fürs Team nichts geclaimt und nichts gemeldet.

Fehlt einer der drei Werte, läuft der Bot genau wie bisher.

**Rechte vergeben und entziehen:** Geldfass → Admin → **Bot** → „Recht vergeben“: Person wählen, Benachrichtigungen
und/oder Claimen erlauben, höchstens 1–5 gleichzeitig; pro Person änderbar. **Rechte entziehen** löscht den Eintrag
samt gespeicherter Zugangsdaten – ab dem nächsten Bot-Lauf ist die Person raus (schon reservierte Texte laufen nach
der Stunde ab).

**Was Mitglieder sehen:** im Geldfass unter **Bot** nur ihre eigenen Einstellungen – Benachrichtigungen an/aus mit
eigenem ntfy-Thema (Abo-Anleitung, Test-Nachricht), fürs Claimen campus-Benutzername und -Passwort (werden nie wieder
angezeigt, nur „gespeichert ✓“), das Häkchen für die Zustimmung, ihr Limit und den letzten Status vom Bot („Login ok“ /
„Login fehlgeschlagen“). Nichts von dir oder den anderen, keine Prüfungen, keine Steuerzentrale. In deiner
Steuerzentrale stehen ihre Reservierungen unter „Reserviert“ mit „– für <Name>“; sie zählen nicht zu deinem Limit.

**Sicherheit:**
- Zugangsdaten werden im Geldfass sofort mit dem **öffentlichen** Schlüssel verschlüsselt (RSA-OAEP, SHA-256). Lesen
  kann sie nur der Bot mit dem privaten Schlüssel im GitHub-Secret – ein Leck der Geldfass-Datenbank verrät keine
  Passwörter. Der Bot entschlüsselt sie erst beim Login und schreibt sie nirgends hin (kein Log, keine Nachricht, kein
  Zustand).
- Pro Lauf höchstens **ein** Login-Versuch je Person. Schlägt er fehl, geht der Text an die nächste Person, die Person
  bekommt einmal „⚠️ Login fehlgeschlagen – bitte im Geldfass die Zugangsdaten prüfen“ und wird pausiert, bis sie neue
  Zugangsdaten speichert (spätestens nach 6 Std. ein neuer Versuch) – so wird kein Konto gesperrt.
- Claimen nur mit ausdrücklicher Zustimmung der Person (Häkchen im Geldfass, Zeitpunkt gespeichert).
- Die Bot-API des Geldfass (`/api/bot/team`, `/api/bot/status`) braucht das Token; ohne Token im Geldfass ist sie zu.
- Mitglieder bekommen nie deine Nachrichten (Claims für dich, Probleme, Textkontrolle) und du nicht ihre. Ihre
  Nachrichten gehen über denselben ntfy-Server und `NTFY_TOKEN` wie deine.
- Ist das Geldfass nicht erreichbar oder das Token falsch, läuft der Bot ohne Team weiter und meldet es als Problem
  (höchstens einmal am Tag).
- Neues Schlüsselpaar = alle Mitglieder müssen ihre Zugangsdaten im Geldfass neu speichern.

Es gibt zwei Betriebsarten. **Variante A braucht keinen Server** und ist die einfachste.

## Variante A: GitHub Actions + ntfy-App (ohne Server)

GitHub prüft die Artikelverwaltung automatisch, die Nachricht kommt über die kostenlose App **ntfy**.

1. **ntfy-App installieren** (Android: Play Store/F-Droid, iPhone: App Store) → **+** → ein Thema abonnieren.
   Nimm einen langen, nicht erratbaren Namen, z. B. `cac-volontaer-8f3k29xq` – wer den Namen kennt, kann mitlesen.
2. Im GitHub-Repo: **Settings → Secrets and variables → Actions → New repository secret**
   Name `NTFY_TOPIC`, Wert = derselbe Themenname.
3. Für die Typ-Prüfung zwei weitere Secrets anlegen: `CAC_USER` (E-Mail des Logins) und `CAC_PASSWORD`.
4. **Actions → Volontärs-Check → Run workflow** einmal von Hand starten.
   Am Handy kommt „Volontärs-Alarm läuft“ mit allen gerade ausstehenden Treffern (oder der Fehler, falls nicht).
   Ab dann meldet es jeden neuen ausstehenden Volontärs-Text ohne Honorar/Sachpreis.

**Test:** Beim Starten von Hand ist „Test …“ angehakt. Dann kommt sofort eine Nachricht „Test: Auto-Claim“: Login-Ergebnis,
Zahl der ausstehenden Texte und welche geclaimt würden – **im Test wird nichts geclaimt**. Im Log des Laufs stehen
außerdem alle ausstehenden Texte mit Rang und Typ und drei Beispielzeilen der Liste (zur Kontrolle der Spalten).
Kommt nichts: Themenname in App und Secret vergleichen (Groß-/Kleinschreibung!) oder `https://ntfy.sh/<thema>` im
Browser öffnen – dort stehen die Nachrichten der letzten 12 Stunden. Meldet der Lauf „Tageslimit erreicht“: kostenloses
Konto auf ntfy.sh anlegen, unter Account → Access tokens einen Token erzeugen und als Secret `NTFY_TOKEN` eintragen.

Danach läuft es von selbst: **alle 10 Minuten zwischen 8 und 22 Uhr** (gestartet von cron-job.org, siehe unten).
Außerhalb dieser Zeit beendet sich jeder Lauf sofort. Was abends/nachts eingereicht wird, wird ab 8 Uhr geclaimt.

**Wichtig:** GitHub garantiert geplante Läufe nicht – bei diesem Repo kamen sie praktisch gar nicht. Deshalb startet
ausschließlich **cron-job.org** die Prüfung (siehe „Pünktlich starten mit cron-job.org“ unten).

- **Zugriff auf die Artikelverwaltung** (`lib/admin.js`): meldet sich an, ruft die Artikelliste ab – genau die Abfrage,
  die die Seite `/artikel` beim Filtern selbst macht – und meldet sich wieder ab. Sonst wird nichts geklickt, gesendet
  oder geändert. Höchstens **ein** Login-Versuch pro Lauf (keine Sperre durch Wiederholungen). Zugangsdaten stehen nur
  verschlüsselt in den GitHub-Secrets und erscheinen nie im Log. Klappt die Prüfung nicht, kommt höchstens einmal am Tag
  eine Warnung aufs Handy.
- **Personen ausschließen:** Namen in `ignored-authors.txt` eintragen (direkt auf GitHub, geht auch am Handy) – deren
  Texte lösen keine Nachricht aus. Reihenfolge von Vor-/Nachname egal. Wirkt ab dem nächsten Lauf.
- **Rang:** wird über das öffentliche Profil nachgeschlagen (Link in der Spalte Autor) und 14 Tage gemerkt.
- **Warum wurde etwas (nicht) gemeldet?** Im Branch `state` steht in `check-state.json` unter `articles` jeder neue Text
  mit Begründung, außerdem im Log jedes Actions-Laufs.
- **Kosten:** GitHub Pro (über GitHub Education) → 3.000 Minuten/Monat für private Repos; jeder Lauf zählt als 1 Minute.
  8–22 Uhr alle 10 Min. = 84 Läufe/Tag ≈ 2.520 Min./Monat. Öfter (z. B. alle 5 Min.) reicht das Kontingent nicht.
- **Nachrichten:** Titel „Volontärs-Alarm: 3 neue Texte (1/3)“ mit 🚨 und campus-Logo; darunter Titel, Name · Rang ·
  Ressort · Schule und ein Knopf „In der Verwaltung öffnen“.

### Pünktlich starten mit cron-job.org

cron-job.org drückt per Internet-Aufruf den „Run workflow“-Knopf – alle 20 Minuten, pünktlich.

1. **GitHub-Token:** github.com → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** →
   Generate new token.
   - Repository access: **Only select repositories** → `Voluntcheck` (erst danach erscheinen die Rechte).
   - Permissions: **Add permissions** → **Actions** anhaken → im Menü daneben **Read and write** wählen.
     (Metadata: Read-only kommt automatisch dazu.)
   - Das Token kann nur Läufe in diesem Repo starten, sonst nichts.
2. **cron-job.org** (kostenloses Konto) → Cronjobs → **Create cronjob**:
   - Reiter **COMMON**
     - URL: `https://api.github.com/repos/PuffyBooy/Voluntcheck/actions/workflows/check.yml/dispatches`
     - Zeitplan „Custom“: Minuten `0, 10, 20, 30, 40, 50`, Stunden `8`–`21`, alle Tage
   - Reiter **ADVANCED**
     - Headers (+ ADD):
       | Key | Value |
       |---|---|
       | `Authorization` | `Bearer <Token>` |
       | `Accept` | `application/vnd.github+json` |
       | `Content-Type` | `application/json` |
     - Request method: **POST**
     - Request body: `{"ref":"main","inputs":{"test":"false"}}` – das `"test":"false"` ist wichtig, sonst kommt alle
       20 Minuten eine Testnachricht.
     - Time zone: **Europe/Vienna**
3. Speichern → **Test run**. Antwort **204** = alles gut; unter Actions erscheint ein neuer Lauf.

**Wenn es nicht mehr geht:** cron-job.org zeigt dann eine andere Antwort statt 204 und schickt meist eine E-Mail.
- **401** – Token abgelaufen oder falsch: neues Token wie oben anlegen und im Header `Authorization` ersetzen.
- **403** – Token hat nicht „Actions: Read and write“ für `Voluntcheck`.
- **404** – URL vertippt, oder das Token hat keinen Zugriff auf das Repo.
- **422** – Request body fehlerhaft, oder der Workflow ist in GitHub deaktiviert (Actions → Volontärs-Check → Enable).

### Bot-Modus (Bot-Schalter)

In der GitHub-App (oder im Browser): **Actions → Bot-Schalter → Run workflow** und den Modus wählen:

- **korrigieren** – passende Texte werden geclaimt, gemeldet und von Claude geprüft (Textkontrolle, derzeit Dry-Run:
  nichts wird eingetragen oder geklickt). Braucht das Secret `ANTHROPIC_API_KEY` – fehlt es, wird nur geclaimt.
- **claimen** – passende Texte werden geclaimt und gemeldet, ohne Textkontrolle (kostet keine API-Gebühren).
- **benachrichtigen** – nichts wird geclaimt, du bekommst nur Benachrichtigungen über passende Texte.
- **aus** – der Bot macht gar nichts mehr (Test-Läufe, Turbo und Textkontrolle von Hand funktionieren trotzdem).

Der Modus wird als `mode.json` im Branch `state` gespeichert und gilt ab dem nächsten Lauf; du bekommst
eine Bestätigung aufs Handy. Hinweis: Auch bei „aus“ startet cron-job.org weiter Läufe (je ca. 1 Actions-Minute).
Wer länger pausiert, kann zusätzlich den Cronjob bei cron-job.org deaktivieren.

### 🖥️ Auf eigenem Server laufen lassen (spart Actions-Minuten)

Jeder Lauf bei GitHub zählt als volle Minute – die Prüfungen alle 10 Minuten brauchen so schon gut 2.500 der 3.000
Minuten im Monat. Auf einem eigenen Ubuntu-Server (ohne Desktop reicht) laufen dieselben Workflows ohne Actions-Minuten;
Steuerzentrale, cron-job.org, Freigabe und ntfy bleiben genau gleich.

1. GitHub → Repo → **Settings → Actions → Runners → New self-hosted runner → Linux**. Das dort angezeigte Token
   (`--token …`, gilt 1 Stunde) kopieren – die übrigen Befehle der Seite braucht es nicht.
2. Am Server das Skript `scripts/server-runner.sh` holen und starten (fragt nach dem Token). Das Repo ist privat:
   `git clone` fragt nach deinem GitHub-Benutzernamen und als Passwort nach einem Token – oder du kopierst nur die eine
   Datei hinüber (z. B. `scp scripts/server-runner.sh server:`).
   ```bash
   git clone https://github.com/PuffyBooy/Voluntcheck && cd Voluntcheck
   sudo bash scripts/server-runner.sh
   ```
   Es installiert git, jq, curl und Google Chrome (für die Freigabe, läuft unsichtbar), legt einen eigenen Benutzer
   `voluntbot` ohne sudo-Rechte an, meldet den Runner mit dem Label `voluntcheck` an und startet ihn als Dienst
   (auch nach einem Neustart). Node bringt jeder Lauf selbst mit – das Node des Servers bleibt unberührt.
3. In der Steuerzentrale unter **„Wo läuft der Bot?“** auf **🖥️ Server** tippen (setzt die Repo-Variable
   `RUNNER` = `voluntcheck`; der Token braucht dafür „Variables: Read and write“). Ohne Seite: Repo → Settings →
   Secrets and variables → Actions → Variables → `RUNNER` = `voluntcheck`.

Ab dann laufen alle Bot-Läufe auf dem Server. **Zurück zu GitHub:** in der Steuerzentrale **☁️ GitHub** (löscht die
Variable und bricht Läufe ab, die noch auf den Server warten – die blockieren sonst die Reihe). **cron-job.org bleibt
unverändert** – es startet die Läufe, der Schalter bestimmt nur, wo sie laufen.

Gut zu wissen:
- Der Server muss durchlaufen und online sein. Ist er aus, bleiben die Läufe hängen – der erste wartet bis zu 24 Std. auf
  den Server und hält alle anderen auf (auch Freigaben). Die Steuerzentrale warnt, wenn ein Lauf länger als 3 Minuten auf
  einen Runner wartet: dann auf **☁️ GitHub** umschalten (bricht die wartenden Läufe ab) oder **⏹ Wartende Läufe
  abbrechen**. Ohne Seite: unter Actions die Läufe mit „Queued“ öffnen → Cancel workflow.
- Während eines Laufs liegen campus-Passwort, API-Key und Texte auf dem Server (im Benutzer `voluntbot`). Das Repo muss
  privat bleiben, solange ein eigener Runner angemeldet ist.
- Eigene Runner sind bei GitHub derzeit kostenlos (eine angekündigte Gebühr von 0,2 Cent/Minute wurde verschoben).

### Am Mac

ntfy hat eine Web-App, die sich wie ein Programm verhält:

1. In **Safari** `https://ntfy.sh/app` öffnen.
2. Links **Thema abonnieren** → denselben Themennamen wie am Handy eingeben.
3. Oben in den Einstellungen (Zahnrad) **Benachrichtigungen erlauben** und im Mac-Dialog zustimmen.
4. Menü **Ablage → Zum Dock hinzufügen** (macOS Sonoma oder neuer). Ab jetzt ist „ntfy“ eine eigene App im Dock
   und meldet neue Artikel auch, wenn das Fenster zu ist.

Mit Chrome geht es auch: Seite öffnen, abonnieren, dann ⋮ → **Streamen, speichern und teilen → Seite als App installieren**.
- Lokal ausprobieren: `NTFY_TOPIC=dein-thema node check.js` (ohne `npm install`).

## Variante B: Eigener Server mit Web-App

Mit Weboberfläche (Treffer-Liste, Tags per Antippen sperren) und Web-Push direkt im Browser.
Setzt du zusätzlich `NTFY_TOPIC`, kommt jede Meldung auch über die ntfy-App.

### Starten (lokal zum Ausprobieren)

```bash
npm install
APP_PASSWORD=meinpasswort npm start
# → http://localhost:3000
```

Beim ersten Start werden alle ~4.000 bestehenden Artikel als „bekannt“ markiert (keine Benachrichtigungsflut).
Ab dann meldet die App nur noch wirklich neue.

### Hosten

Die App braucht einen Rechner, der **dauerhaft läuft** (sonst wird nicht geprüft) und **HTTPS** (sonst gehen keine Push-Nachrichten).

**Mit Docker (eigener Server/VPS):**
```bash
docker build -t cac-alarm .
docker run -d --name cac-alarm --restart unless-stopped \
  -e APP_PASSWORD=meinpasswort -e VAPID_SUBJECT=mailto:du@example.com \
  -v cac-data:/data -p 3000:3000 cac-alarm
```
Davor einen Reverse-Proxy mit HTTPS, am einfachsten Caddy:
```
alarm.deine-domain.at {
    reverse_proxy localhost:3000
}
```

**Plattformen wie Render, Railway oder Fly.io:** gehen auch. Achte darauf, dass
- der Dienst nicht „einschläft“ (Gratis-Pläne pausieren oft nach Inaktivität → dann keine Abfragen),
- `data/` auf einem dauerhaften Speicher (Volume/Disk) liegt, oder du zumindest `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`
  als Umgebungsvariablen setzt (`npx web-push generate-vapid-keys`). Sonst musst du nach jedem Neustart die
  Benachrichtigungen am Handy neu aktivieren.

### Aufs Handy

- **Android (Chrome):** Seite öffnen, Passwort eingeben, **Aktivieren** tippen. Optional: Menü → „Zum Startbildschirm hinzufügen“.
- **iPhone (ab iOS 16.4):** Seite in Safari öffnen → **Teilen** → **Zum Home-Bildschirm**. Dann die App **vom Home-Bildschirm** öffnen,
  Passwort eingeben, **Aktivieren**. (Direkt in Safari erlaubt Apple keine Web-Push.)
- Mit **Test** prüfst du, ob alles ankommt.

### Einstellungen (Umgebungsvariablen)

Siehe `.env.example`. `APP_PASSWORD` ist Pflicht.

## Dateien

- `ignored-authors.txt` – Personen, die keine Nachricht auslösen
- `blocked-tags.txt` – Sperrliste (Honorar-/Sachpreis-Tags)
- `check.js` + `.github/workflows/check.yml` – Variante A (ausstehende Texte prüfen, ntfy)
- `server.js` – Variante B: Abfrage, Filter, Push, kleine API
- `lib/ntfy.js` – Versand über ntfy
- `lib/admin.js` – Artikelverwaltung lesen: Login, Liste der ausstehenden Texte, Typ-Spalte (nur Variante A)
- `lib/team.js` – Team aus dem Geldfass laden, Zugangsdaten entschlüsseln, Login-Status melden
- `scripts/team-schluessel.js` – Schlüsselpaar und API-Token für die Team-Funktion erzeugen
- `lib/scraper.js` – liest Sitemap und Artikelseiten; Schnelltest: `node lib/scraper.js <artikel-url>`
- `public/` – die Web-App (PWA) mit Service Worker
- `data/` – Zustand von Variante B (wird automatisch angelegt)

## Wenn die Seite umgebaut wird

Die Erkennung hängt am HTML von campus-a-college.at. Ändert sich das Layout, zeigt die App oben einen Fehler oder
bei Artikeln „Rang nicht erkennbar“. Dann in `lib/scraper.js` die Muster in `parseArticle` anpassen.
