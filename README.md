# Volontärs-Alarm · campus a college

**Auto-Claim:** Sobald in der Artikelverwaltung ein neuer **ausstehender** Text einer **Volontärin oder eines
Volontärs** liegt (**Version 1–2**, Typ egal – auch Honorar/Sachpreis), ruft die App die Bearbeiten-Seite auf. Damit ist
der Text **eine Stunde für dich reserviert**. Danach kommt eine Nachricht aufs Handy:
„✅ Geclaimt: <Titel>“ – oder „⚠️ Nicht geclaimt: <Titel>“ mit Grund (z. B. jemand anders bearbeitet ihn gerade).

| Was | Woher |
|---|---|
| Ausstehende Texte | Artikelverwaltung `/artikel`, Status „Ausstehend“ (Login nötig) |
| Volontär*in? | Rang in der Spalte Autor (sonst öffentliches Profil) |
| Version | Titel-Spalte („… \| Version 2“) – ab Version 6 wird nicht geclaimt (Kontrollregeln: Version 1 bis einschließlich 5; Umgebungsvariable `MAX_VERSION` ändert das) |
| Typ | Spalte Typ – wird nur angezeigt, nicht gefiltert |

Nicht geclaimt werden: Redakteur*innen, Version 3+, Personen in `ignored-authors.txt`, unbekannter Rang und
**Goldstern-Autor*innen** (Redaktionsansage 30.10.2026 – Goldsterne aus dem öffentlichen Profil, 3 Tage gemerkt; ist das
Profil nicht lesbar, claimt der Bot trotzdem und die Textkontrolle weist darauf hin).
Texte von Schulen in `ignored-schools.txt` (Schulkolleg*innen, derzeit Sacré Cœur) claimt der Bot für niemanden – auch nicht
im Turbo und nicht fürs Team – und meldet sie auch nicht.
Jede Version eines Texts wird höchstens einmal geclaimt.

- **Höchstens 3 gleichzeitig reserviert** (einstellbar 1–5 in der Steuerzentrale im Geldfass bzw. Actions →
  Bot-Einstellung; gilt ab dem nächsten Lauf). Das ist eine Grenze für gleichzeitig, nicht pro Tag: Ein Platz wird frei, wenn die Stunde um ist oder
  der Text nicht mehr „Ausstehend“ ist. Passende Texte ohne freien Platz melden sich einmal mit „⏳ Wartet“ und werden geclaimt, sobald ein
  Platz frei wird (falls sie dann noch ausstehen).
- **Zufällige Wartezeit (derzeit aus):** Pro neuem Text kann einmal eine Wartezeit gewürfelt werden; geclaimt wird im
  ersten Lauf danach. Einschalten: Repo-Variable `CLAIM_DELAY_MAX` = Höchstwartezeit in Minuten (z. B. `20`). Leer oder
  `0` = aus, es wird sofort geclaimt.
- **Zufällige Reihenfolge**, wenn mehrere Texte gleichzeitig dran sind.
- **Wer claimt?** Claimen für dich und fürs Team lässt sich getrennt ausschalten (siehe „🙋 Wer claimt?“ unten).

### ⚡ Turbo (auf Knopfdruck)

Für eine Weile (Standard 10 Min., wählbar 5 bis 120 Min.) prüft der Bot **alle 30 Sekunden** und claimt **sofort jeden** passenden
Text – **ohne Gleichzeitig-Limit** (höchstens 10 pro Turbo). Regeln sonst wie immer (Volontär*in, bis Version 2, Ausschlüsse).
Du bekommst „⚡ Turbo an“ und am Ende „⚡ Turbo aus – N geclaimt“. Läuft auch außerhalb des Zeitfensters und unabhängig
vom Prüf-Takt (siehe „⏱️ Prüf-Takt“).
Kostet so viele GitHub-Minuten, wie er läuft (60 Min. Turbo ≈ 60 Minuten vom Kontingent – die normalen Prüfungen alle
10 Min. von 8 bis 22 Uhr brauchen schon gut 2.500 der 3.000 Minuten im Monat). **Während Turbo läuft, warten andere
Läufe** (Freigabe, Bot-Schalter, Einstellung, normale Prüfung) – sie starten, wenn er fertig ist. In der Steuerzentrale gibt es dafür **⏹ Turbo stoppen**. Schlagen 10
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

**Einrichten:** Deinen Claude-API-Key (`sk-ant-…`) am einfachsten im Geldfass eintragen: **Steuerzentrale →
Einstellungen → Textkontrolle** (verschlüsselt gespeichert, nur „gesetzt am …“, mit Prüf-Knopf). Ohne Eintrag dort nimmt
der Bot das Secret `ANTHROPIC_API_KEY` (GitHub → Settings → Secrets and variables → Actions). Ohne beides wird nur
ausgelesen und gespeichert, nicht geprüft. Ein- und ausschalten über den **Bot-Schalter** (Modus `korrigieren` bzw.
`claimen`, siehe unten).

**Von Hand prüfen:** Actions → **Textkontrolle** → Run workflow. Leer = wartende Texte; mit Artikel-ID = diesen Text
(neueste gespeicherte Version) noch einmal prüfen, z. B. nachdem du die Richtlinien geändert hast.

- **Einstellungen** in der Steuerzentrale (Einstellungen → Textkontrolle): Modell, Aufwand, max. Websuchen pro Text,
  max. Texte pro Lauf, Dollar-Limit pro Monat. Was dort gesetzt ist, gilt vor `config.json` (dort die Standardwerte:
  `claude-opus-5-5`, `high`, 8 Suchen, 3 Texte, 50 $, dazu Minuten-Limit und Med-Uni-Themen). Modelle (`lib/modelle.js`,
  gleiche Liste wie im Geldfass; $ pro Mio. Tokens Input/Output): Opus 5.5 (Standard, 4/20), Sonnet 5.5 (2/10), Haiku
  5.5 (0,10/0,50 – billig, aber schwächer; nutzt die ältere Websuche `web_search_20250305`), Fable 5.2 (8/40 – teuer,
  am stärksten). Aufwand `low`/`medium`/`high`/`xhigh`/`max`. Unbekannte Werte → Standard.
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

### 📱 Steuerzentrale (Geldfass → Admin → Bot)

Die Steuerzentrale ist Teil des **Geldfass**: `https://campus-a-larp.company/admin/bot` (Einrichtung unten bei „Einmal
einrichten“). Sehen und bedienen kann sie nur der **Bot-Besitzer** (`BOT_OWNER` in der `.env` des Geldfass, sonst der
Admin aus `ADMIN_USERNAME`) – andere Admins sehen den Reiter „Bot“ gar nicht. Der GitHub-Token liegt nur auf dem Server
des Geldfass (`BOT_GITHUB_TOKEN`), nicht mehr im Browser. Vier Reiter:

- **Übersicht** – Bot-Modus umschalten (korrigieren / claimen / benachrichtigen / aus), **Prüf-Takt** (wie oft und
  wann geprüft wird – siehe „⏱️ Prüf-Takt“), **Wer claimt?** (du, alle anderen, jede Person einzeln, dazu
  **Gleichzeitig claimen** 1–5 Texte – siehe „🙋 Wer claimt?“), **Wo läuft der Bot?** (GitHub/Server), **⚡ Turbo**
  (5 Min. bis 2 Std.), **▶️ Jetzt prüfen** (sofort, ohne Rücksicht auf Zeitfenster und Takt), **🧪 Test-Lauf**,
  **📝 Wartende prüfen**, **📄 Seite erfassen**; dazu Status: reservierte Texte mit Restzeit (auch „– für <Name>“),
  Warteschlange, Kosten und Actions-Minuten im Monat, was gerade läuft, letzte Läufe mit Log-Link und die zuletzt gefundenen Texte.
- **Freigabe** – alle Prüfungen, offene zuerst (siehe unten).
- **Honorarnote** – die Monatstabellen aus `honorarnote/honorarnote-textbearbeitung.md`, mit **Export**: pro Monat
  „📄 PDF“ (Druckansicht mit Summe, im Druckdialog „Als PDF sichern“; optional mit deinem Namen) und „📊 Excel“ (CSV, öffnet
  sich in Excel mit Umlauten richtig), oder alle Monate auf einmal als CSV.
- **Team** – Rechte vergeben und entziehen (siehe „👥 Team“).

Die frühere Seite auf GitHub Pages (`docs/index.html`) zeigt nur noch einen Umzugs-Hinweis und löscht einen dort
gespeicherten Token aus dem Browser. Solange Pages noch an ist, leitet sie alte Links weiter: der Knopf **Freigeben**
in älteren ntfy-Nachrichten (`…/?id=18182-v1`) öffnet direkt die Prüfung im Geldfass, `?seite=freigabe` /
`?seite=honorar` den passenden Reiter. Pages kann abgeschaltet werden (siehe „Einmal einrichten“) – danach gehen nur
diese alten Links nicht mehr.

### 📋 Kontrollregeln (Stand 15.11.2026)

Die Textkontrolle prüft nach `prompts/kontrollregeln.md` (alle Kontroll-, Feedback- und Arbeitsregeln; gehen den älteren
Richtlinien vor) und `prompts/perfekter-text-campus-a-college.md` (Goldstern-Checkliste). Neu dabei: hohe Schwelle fürs
Zurückweisen, KI-Nutzung im Feedback nie ansprechen, Vetmeduni-Podcast-Pflicht, Lieblings-Ding nur mit Selfie. Die
Prüfung schlägt zusätzlich weitere Tags vor (`atbo`, „Das solltet ihr lesen“, „Topstory“) und markiert
**Aufmacher-Kandidaten** – dafür kommt eine eigene ntfy-Nachricht „📰 Aufmacher-Kandidat“ (Betreff: Aufmacher, Link an die
Redaktion schicken). Ausgelassen werden Goldstern-Autor*innen, Michelle Schuh und das Sacré Coeur (siehe oben).

**Abrechnung:** Nach jedem ausgeführten Zurückweisen/Veröffentlichen meldet der Bot den Artikel bei
campus-a-anerkennung.at (`/api/redigiertMelden`, 2 € je Bearbeitung, jeder Artikel zählt pro Monat einmal) und schreibt
das Ergebnis in die Bestätigung aufs Handy. Den persönlichen Schlüssel (campus-a-anerkennung.at → Profil → Schlüssel
für die Chrome-Erweiterung, `hn_…`) trägst du am einfachsten im Geldfass ein: **Steuerzentrale → Einstellungen →
Abrechnung** (wird verschlüsselt gespeichert, nur „gesetzt am …“). Ohne Eintrag dort nimmt der Bot das **Secret
`ANERKENNUNG_SCHLUESSEL`** (GitHub → Settings → Secrets and variables → Actions); ohne beides wird nichts gemeldet.
Der Schlüssel steht nie im Code oder Log. Mitglieder mit Kontrollieren melden mit ihrem eigenen Schlüssel (siehe
„🔎 Kontrollieren fürs Team“).

### ✅ Freigabe per Knopf (Zurückweisen / Veröffentlichen)

Jede ntfy-Nachricht „📝 Dry-Run …“ hat einen Knopf **Freigeben**. Er öffnet die Prüfung in der Steuerzentrale
(Geldfass → Admin → Bot → Freigabe):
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

**Einmal einrichten (Steuerzentrale im Geldfass):**
1. github.com → Settings → Developer settings → **Fine-grained tokens** → Generate: nur Repository `Voluntcheck`,
   Rechte **Contents: Read**, **Actions: Read and write** und **Variables: Read and write** (für den Schalter
   GitHub/Server).
2. Geldfass: in die `.env` `BOT_GITHUB_TOKEN=github_pat_…` (der Token) und `BOT_OWNER=<dein Benutzername im Geldfass>`
   eintragen (ohne `BOT_OWNER` gilt der Admin aus `ADMIN_USERNAME`; `BOT_GITHUB_REPO` nur, wenn das Repo nicht
   `PuffyBooy/Voluntcheck` heißt), dann das Geldfass **neu starten**. Der Token bleibt auf dem Server, der Browser
   bekommt ihn nie zu sehen. Ohne Token zeigen Übersicht, Freigabe und Honorarnote eine Einrichtungs-Karte, der Reiter
   Team geht trotzdem.
3. Die Knöpfe **Freigeben** in den ntfy-Nachrichten führen auf `<TEAM_API_URL>/admin/bot/freigabe/<id>` (Repo-Variable
   `TEAM_API_URL`, siehe „👥 Team“). Optional, falls die Steuerzentrale unter einer anderen Adresse liegt: Repo-Variable
   `STEUERZENTRALE_URL` = Adresse bis `/admin/bot`, z. B. `https://campus-a-larp.company/admin/bot`. Fehlen beide,
   zeigt der Knopf noch auf die alte Pages-Seite.
4. **GitHub Pages abschalten:** GitHub → Repo → **Settings → Pages** → unter „Build and deployment“ bei **Branch**
   statt `main` **None** wählen → Save. Den alten Token der Pages-Seite auf github.com löschen (Developer settings →
   Fine-grained tokens) – er wird nicht mehr gebraucht.

Ohne Steuerzentrale geht es auch in der GitHub-App: **Actions → Freigabe → Run workflow** (Artikel-ID wie `18182-v1`, Aktion,
optional eigenes Feedback, Probelauf).

**Seite erfassen** (für Anpassungen am Auslesen): Actions → **Seite erfassen** → Run workflow. Ohne Link nimmt er die
Texte, die der Bot gerade reserviert hat; Download unter **Artifacts** (1 Tag). Sicherheits-Token sind entfernt, der
Inhalt nicht – nur an Claude weitergeben.

## 👥 Team: andere bekommen Benachrichtigungen oder Claims

Kolleg*innen mit eigenem campus-a-college-Konto können Rechte bekommen – und du nimmst sie jederzeit wieder weg.
Vergeben wird im **Geldfass** unter **Admin → Bot → Team**:

- **Benachrichtigungen:** Nachricht aufs Handy (ntfy, eigenes Thema), wenn ein passender Volontär*innen-Text wartet,
  den der Bot nicht schon für jemanden geclaimt hat – dieselbe Nachricht wie dein „Volontärs-Alarm“, pro Text einmal.
- **Claimen mit eigenem Login:** Der Bot reserviert Texte für ihr campus-Konto. **Du zuerst** (bis dein
  Gleichzeitig-Limit voll ist), danach **reihum** an die anderen mit freiem Platz. Das Limit pro Person (1–5) legst du
  fest. Sie bekommen „✅ Für dich geclaimt: …“. Ein- und ausschalten unter „🙋 Wer claimt?“.

Der **Bot-Modus gilt für alle**: `benachrichtigen` = nur Benachrichtigungen (auch fürs Team); `claimen`/`korrigieren` =
Claimen (wer Benachrichtigungen hat, bekommt die Texte gemeldet, die dabei übrig bleiben); `aus` = auch fürs Team
nichts. **Turbo** claimt nur für dich. Texte, die für andere geclaimt werden, werden weder ausgelesen noch geprüft –
außer die Person hat **Kontrollieren** (siehe unten).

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

**Rechte vergeben und entziehen:** Geldfass → Admin → Bot → **Team** → „Recht vergeben“: Person wählen,
Benachrichtigungen und/oder Claimen erlauben, höchstens 1–5 gleichzeitig; pro Person änderbar. **Rechte entziehen**
löscht den Eintrag samt gespeicherter Zugangsdaten – ab dem nächsten Bot-Lauf ist die Person raus (schon reservierte
Texte laufen nach der Stunde ab). Nur kurz aussetzen: Übersicht → Wer claimt? → Schalter bei der Person.

**Was Mitglieder sehen („Mein Bot“):** im Geldfass unter **Bot** nur ihre eigenen Daten und Einstellungen – ntfy-Thema
(Abo-Anleitung, Test-Nachricht), fürs Claimen campus-Benutzername und -Passwort (werden nie wieder angezeigt, nur
„gespeichert ✓“), das Häkchen für die Zustimmung, den letzten Status vom Bot („Login ok“ / „Login fehlgeschlagen“;
„Eigenes Bot-Konto – übersprungen“ siehst nur du), ihre aktuellen Reservierungen (Titel, „frei um …“, Link), wie viele
Texte der Bot diesen Monat und insgesamt für sie geclaimt hat, und wann der Bot zuletzt geprüft hat. Selbst einstellen
können sie (innerhalb dessen, was du erlaubt hast):
- **Benachrichtigungen:** an/aus, was kommt (neue Texte · „Für dich geclaimt“ · Login-Probleme), auch Folgeversionen
  (Runde 2/3) ja/nein, Lautstärke (leise bis dringend) und eine Ruhezeit (z. B. 22–7 Uhr: leise oder gar nichts –
  Login-Warnungen kommen dann leise).
- **Claimen:** höchstens so viele gleichzeitig (bis zu deinem Limit), nur zu bestimmten Uhrzeiten, auch Folgeversionen
  ja/nein, Pause bis zu einem Datum (Urlaub).

Ruhezeit, Pause und Uhrzeiten rechnet das Geldfass beim Abruf der Team-Liste aus; der Bot wertet nur die Felder aus
(fehlen sie – älteres Geldfass –, bleibt alles wie bisher). Nichts von dir oder den anderen, keine Prüfungen, keine
Steuerzentrale. In deiner Steuerzentrale stehen ihre Reservierungen unter „Reserviert“ mit „– für <Name>“ und unter
„Wer claimt?“ bei der Person, samt den eigenen Einstellungen, die das Claimen bremsen („Pause bis …“, „claimt 8–18 Uhr“,
„eigenes Limit 1“, „nur Erstversionen“); sie zählen nicht zu deinem Limit.

Nach jedem normalen Lauf (nicht Test, nicht Turbo) meldet der Bot dem Geldfass (`POST /api/bot/status`) neben dem
Login-Status je Person ihre Reservierungen (Titel, Bearbeiten-Link, frei um – nur solange reserviert) und wie viele
Texte er in diesem Lauf für sie geclaimt hat, dazu den **Bot-Puls** (Start der Prüfung, Prüf-Takt, Zeitfenster, Modus).
Ein älteres Geldfass nimmt davon einfach nur den Login-Status.

**Sicherheit:**
- Zugangsdaten werden im Geldfass sofort mit dem **öffentlichen** Schlüssel verschlüsselt (RSA-OAEP, SHA-256). Lesen
  kann sie nur der Bot mit dem privaten Schlüssel im GitHub-Secret – ein Leck der Geldfass-Datenbank verrät keine
  Passwörter. Der Bot entschlüsselt sie erst beim Login und schreibt sie nirgends hin (kein Log, keine Nachricht, kein
  Zustand).
- Pro Lauf höchstens **ein** Login-Versuch je Person. Schlägt er fehl, geht der Text an die nächste Person, die Person
  bekommt einmal „⚠️ Login fehlgeschlagen – bitte im Geldfass die Zugangsdaten prüfen“ und wird pausiert, bis sie neue
  Zugangsdaten speichert (spätestens nach 6 Std. ein neuer Versuch) – so wird kein Konto gesperrt.
- Claimen nur mit ausdrücklicher Zustimmung der Person (Häkchen im Geldfass, Zeitpunkt gespeichert).
- Mit dem campus-Konto des Bots meldet er sich fürs Team nie an (Selbst-Sperre, siehe „🙋 Wer claimt?“) – geprüft wird
  nur durch Entschlüsseln des Benutzernamens, ohne Login und ohne ihn zu loggen.
- Die Bot-API des Geldfass (`/api/bot/team`, `/api/bot/status`) braucht das Token; ohne Token im Geldfass ist sie zu.
- Ans Geldfass gehen von Texten nur Titel und Bearbeiten-Link der Reservierungen einer Person (für ihre Seite), nichts
  aus dem Text selbst. Die Selbst-Sperre bleibt auch mit den eigenen Einstellungen unsichtbar: ohne Login-Warnungen,
  mit eigener Lautstärke usw. verhält sie sich genau wie ein falsches Passwort.
- Mitglieder bekommen nie deine Nachrichten (Claims für dich, Probleme, Textkontrolle) und du nicht ihre. Ihre
  Nachrichten gehen über denselben ntfy-Server und `NTFY_TOKEN` wie deine.
- Ist das Geldfass nicht erreichbar oder das Token falsch, läuft der Bot ohne Team weiter und meldet es als Problem
  (höchstens einmal am Tag).
- Neues Schlüsselpaar = alle Mitglieder müssen ihre Zugangsdaten im Geldfass neu speichern.

### 🔎 Kontrollieren fürs Team (eigener Claude-Key)

Mit dem dritten Recht **Kontrollieren** (Steuerzentrale → Team, nur zusammen mit Claimen) bekommen Mitglieder für ihre
Claims dieselbe Textkontrolle und Freigabe wie du – **auf eigene Kosten**: Unter „Mein Bot → Kontrollieren“ tragen sie
ihren **Claude-API-Key** (`sk-ant-…`) und ihren **Abrechnungs-Schlüssel** (`hn_…`) ein und schalten es ein. Das
Geldfass schickt dann `korrigieren: true` und beide Schlüssel nur verschlüsselt (wie die Zugangsdaten).

- **Im Modus `korrigieren`** liest der Bot ihre Claims aus und merkt sie zur Prüfung vor (`texte/offen.json` mit
  `owner`). Die Textkontrolle prüft sie mit **ihrem** Key (eigener Client, Key erst direkt davor entschlüsselt), legt
  die Prüfung mit `owner`/`ownerName` ab und schickt „📝 Dry-Run …“ **nur an ihr ntfy-Thema** – der Knopf
  „Freigeben“ führt auf ihre Seite im Geldfass (`/bot/freigabe/<artikel>-v<n>`), dort sehen sie nur ihre Prüfungen.
- **Eigene Kontroll-Richtlinien:** `prompts/kontrollregeln.md` und `perfekter-text-…` sind deine Regeln – Mitglieder
  werden NIE danach geprüft. Kontrollieren lässt sich im Geldfass nur einschalten, wenn die Person unter „Mein Bot →
  Kontrollieren“ eigene Richtlinien (mind. 200 Zeichen, `tkPrompt`) gespeichert hat. Der Systemprompt für ihre Texte ist
  nur dieser Text + der neutrale `prompts/aufgabe-format.md` (Aufgabe und Ausgabeformat ohne deine Regeln). Ohne eigene
  Richtlinien (z. B. älteres Geldfass) werden ihre Claims nicht ausgelesen und wartende Texte verworfen.
- **Modell, Aufwand, Monatslimit** wählt jede Person selbst (gleiche Liste wie oben, sonst Standard). Ist ihr Limit
  (`maxDollarProMonat`, ihre Kosten in `personen`) erreicht, werden ihre Texte bis Monatsende nicht geprüft – einmal
  Hinweis „⏸️ Textkontrolle pausiert (dein Monatslimit)“ an ihr Thema.
- **Kosten** stehen getrennt in `pruefungen/kosten.json` unter `personen: { <id>: { texte, dollar } }` und zählen nicht
  gegen dein `maxDollarProMonat`. Das **Minuten-Limit** gilt für alle (es ist dein Runner): ist es erreicht, pausieren
  auch die Prüfungen fürs Team.
- **Freigabe:** Das Geldfass startet `freigabe.yml` mit `person` = ihre id. `ausfuehren.js` führt nur Prüfungen aus,
  deren `owner` genau diese id ist (sonst „Prüfung gehört jemand anderem“ – ohne `person` nur deine eigenen), meldet
  sich mit **ihren** campus-Zugangsdaten an, rechnet mit **ihrem** Abrechnungs-Schlüssel ab (ohne Schlüssel: Hinweis,
  nie mit deinem), schickt die Bestätigung an **ihr** Thema und schreibt nichts in deine Honorarnote.
- Recht entzogen, ausgeschaltet oder Key gelöscht: wartende Texte der Person werden verworfen (Hinweis im Log).
  Geldfass nicht erreichbar: sie bleiben liegen bis zum nächsten Lauf. „Textkontrolle von Hand“ mit Artikel-ID prüft
  immer mit deinem Key (die Prüfung gehört dann dir).
- Dafür brauchen die Schritte „Texte prüfen“ (`check.yml`, `textkontrolle.yml`) und „Ausführen“ (`freigabe.yml`) die
  Team-Werte (`TEAM_API_URL`, `TEAM_API_TOKEN`, `TEAM_PRIVATE_KEY`) – schon eingetragen. Ohne Kontrollieren-Recht im
  Geldfass (oder mit einem älteren Geldfass) ändert sich nichts.

### 🙋 Wer claimt?

In der Steuerzentrale (Übersicht → **Wer claimt?**) stellst du ein, für wen der Bot claimt – gilt ab dem nächsten Lauf:

| Schalter | an (Standard) | aus |
|---|---|---|
| **Ich** | Der Bot claimt zuerst für dich, bis dein Gleichzeitig-Limit voll ist | Für dich wird nichts geclaimt. Die Texte gehen reihum an das Team (wenn „Alle anderen“ an ist); für jeden passenden Text, den dabei niemand bekommt, kommt bei dir einmal der normale „Volontärs-Alarm“. Ohne eigene Claims gibt es auch keine Textkontrolle. **Turbo claimt trotzdem für dich.** |
| **Alle anderen** | Was du nicht bekommst, geht reihum an die Personen mit Claimen | Für niemanden aus dem Team wird geclaimt („nur du“); Benachrichtigungen ans Team laufen weiter |
| **jede Person** | wie unter Team erlaubt | Die Person ist pausiert: kein Claimen, Benachrichtigungen bleiben. Zugangsdaten, Zustimmung und Limit bleiben gespeichert – „an“ stellt alles wieder her |

Beide aus = niemand claimt, du und das Team bekommen die passenden Texte als Alarm. Im Modus `benachrichtigen` oder
`aus` claimt ohnehin niemand. „Ich“, „Alle anderen“ und „Gleichzeitig“ speichert der Workflow **Bot-Einstellung**
(`einstellungen.json` im Branch `state`, Bestätigung aufs Handy, z. B. „Bot-Einstellung: Claimen für dich aus“). Ohne
Geldfass: **Actions → Bot-Einstellung → Run workflow** → `ich_claimen` / `team_claimen` / `gleichzeitig` wählen
(`unverändert` lässt den Wert, wie er ist). Die Schalter für einzelne Personen speichert das Geldfass selbst.

Zwei Sperren, damit nichts doppelt passiert:
- Hat ein Mitglied **dieselben campus-Zugangsdaten wie der Bot** (Benutzername wie `CAC_USER`, Groß/Klein egal), meldet
  sich der Bot damit nie ein zweites Mal an: Das Mitglied wird fürs Claimen übersprungen, in deiner Steuerzentrale
  steht „Eigenes Bot-Konto – übersprungen“. Für die Person selbst sieht das genau aus wie ein falsches Passwort (gleiche
  Warnung „⚠️ Login fehlgeschlagen …“, gleiche Pause, auf `/bot` „Login nicht möglich“ mit derselben Meldung) – sonst
  ließe sich mit geratenen Benutzernamen herausfinden, mit welchem Konto der Bot sich anmeldet. Dich selbst steuerst du
  über „Ich“, nicht über ein Team-Recht.
- Hat ein Mitglied **dein ntfy-Thema** (`NTFY_TOPIC`), bekommt es keine Team-Nachrichten – sonst kämen Alarme bei dir
  doppelt an und „Für dich geclaimt“ für Texte, die gar nicht für dich reserviert sind.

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

Danach läuft es von selbst: standardmäßig **alle 10 Minuten zwischen 8 und 22 Uhr, jeden Tag** (gestartet vom
Start-Takt – Server-Timer oder cron-job.org, siehe „⏰ Start-Takt“ unten; Intervall, Zeitfenster und Wochentage stellst du
in der Steuerzentrale ein, siehe „⏱️ Prüf-Takt“). Außerhalb des
Zeitfensters beendet sich jeder Lauf nach Sekunden. Was abends/nachts eingereicht wird, wird ab Beginn des Fensters
geclaimt.

**Wichtig:** GitHub garantiert geplante Läufe nicht – bei diesem Repo kamen sie praktisch gar nicht. Deshalb startet
ausschließlich der **Start-Takt** die Prüfung: ein Timer auf dem eigenen Server oder cron-job.org (siehe „⏰ Start-Takt“
unten).

- **Zugriff auf die Artikelverwaltung** (`lib/admin.js`): meldet sich an, ruft die Artikelliste ab – genau die Abfrage,
  die die Seite `/artikel` beim Filtern selbst macht – und meldet sich wieder ab. Sonst wird nichts geklickt, gesendet
  oder geändert. Höchstens **ein** Login-Versuch pro Lauf (keine Sperre durch Wiederholungen). Zugangsdaten stehen nur
  verschlüsselt in den GitHub-Secrets und erscheinen nie im Log. Klappt die Prüfung nicht, kommt höchstens einmal am Tag
  eine Warnung aufs Handy.
- **Personen ausschließen:** Namen in `ignored-authors.txt` eintragen (direkt auf GitHub, geht auch am Handy) – deren
  Texte lösen keine Nachricht aus. Reihenfolge von Vor-/Nachname egal. Wirkt ab dem nächsten Lauf.
- **Schulen ausschließen:** Schule in `ignored-schools.txt` eintragen – ein Teil des Namens genügt,
  Akzente und Groß-/Kleinschreibung egal. Diese Texte claimt und meldet der Bot für niemanden.
- **Rang:** wird über das öffentliche Profil nachgeschlagen (Link in der Spalte Autor) und 14 Tage gemerkt.
- **Warum wurde etwas (nicht) gemeldet?** Im Branch `state` steht in `check-state.json` unter `articles` jeder neue Text
  mit Begründung, außerdem im Log jedes Actions-Laufs.
- **Kosten:** GitHub Pro (über GitHub Education) → 3.000 Minuten/Monat für private Repos; jeder Lauf zählt als 1 Minute
  – auch einer, den der Prüf-Takt nach Sekunden überspringt. 8–22 Uhr alle 10 Min. = 84 Läufe/Tag ≈ 2.520 Min./Monat.
  Öfter (z. B. alle 5 Min.) reicht das Kontingent nicht – das geht nur auf dem eigenen Server (siehe unten).
- **Nachrichten:** Titel „Volontärs-Alarm: 3 neue Texte (1/3)“ mit 🚨 und campus-Logo; darunter Titel, Name · Rang ·
  Ressort · Schule und ein Knopf „In der Verwaltung öffnen“.

### ⏰ Start-Takt (wer den Bot startet)

Der Start-Takt drückt per Internet-Aufruf den „Run workflow“-Knopf von **Volontärs-Check** – pünktlich alle 5 Minuten,
rund um die Uhr. Wann davon wirklich geprüft wird, entscheidet der Prüf-Takt (siehe unten): der Start-Takt gibt nur vor,
wie oft der Bot höchstens nachsehen kann. Zwei Möglichkeiten – **nur eine davon aktiv lassen** (beide zugleich schaden
nicht, der Prüf-Takt überspringt den zweiten Start, kosten aber Läufe):

#### Variante A: Timer auf dem eigenen Server (empfohlen)

Läuft der Bot ohnehin auf dem eigenen Server (siehe „🖥️ Auf eigenem Server laufen lassen“), startet ihn dort ein
systemd-Timer – ohne fremden Dienst, ohne E-Mail-Konto, ohne Zeitzonen-Einstellung.

1. **GitHub-Token** anlegen wie unten bei Variante B, Schritt 1 (Fine-grained, nur `Voluntcheck`, „Actions: Read and
   write“) – ein vorhandenes cron-job.org-Token geht auch.
2. Am Server:
   ```bash
   cd Voluntcheck && git pull
   sudo bash scripts/server-takt.sh
   ```
   Das Skript fragt einmal nach dem Token (Eingabe unsichtbar) und speichert es nur für root lesbar in
   `/etc/voluntbot/takt.env`. Es legt `voluntbot-takt.service` (startet `check.yml` über die GitHub-API mit
   `{"ref":"main","inputs":{"test":"false"}}`, läuft als eigener, rechteloser Benutzer) und `voluntbot-takt.timer`
   (jede Minute, `OnCalendar=*:*:00`) an, schaltet den Timer ein und startet einmal sofort zum Test – „Volontärs-Check
   gestartet (HTTP 204)“ = alles gut.
3. **Bei cron-job.org den Cronjob für den Volontärs-Check deaktivieren** (der Turbo-Cronjob ohne Zeitplan kann bleiben).

**Runner-Wache** (richtet dasselbe Skript mit ein): `voluntbot-wache.timer` schaut alle 2 Min. nach, ob ein Lauf seit über
4 Min. auf den Server wartet („queued“) und gerade nichts läuft – dann ist der GitHub-Runner nicht verbunden (z. B. nach
der nächtlichen Zwangstrennung des Internets) und sie startet den Runner-Dienst neu (höchstens alle 10 Min.). Der
Runner-Dienst bekommt außerdem `Restart=always` (startet nach einem Absturz von selbst). Solange ein Lauf wartet, startet
der Takt keinen weiteren – sonst stauen sich Hunderte Läufe, und GitHub meldet jeden neuen als „failed“ (Mail-Flut).
Die Wache löscht außerdem Runner-Protokolle (`_diag`) älter als 2 Tage – bei einem Start pro Minute läuft sonst
mit der Zeit die Platte voll („No space left on device“). Log: `journalctl -u voluntbot-wache.service`.

Mehrfach ausführbar ohne Schaden. Token erneuern: `sudo bash scripts/server-takt.sh --neuer-token`. Wieder entfernen
(Timer aus, Dateien weg): `sudo bash scripts/server-takt.sh --entfernen`. Log: `journalctl -u voluntbot-takt.service`,
nächste Starts: `systemctl list-timers voluntbot-takt.timer`. Die **Zeitumstellung** erledigt sich damit von selbst: der
Timer startet stur jede Minute, Zeitfenster und Wochentage rechnet der Bot in Wiener Zeit. Fehlermeldungen im Log
(HTTP 401/403/404/422) bedeuten dasselbe wie unten bei cron-job.org.

#### Variante B: cron-job.org

1. **GitHub-Token:** github.com → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** →
   Generate new token.
   - Repository access: **Only select repositories** → `Voluntcheck` (erst danach erscheinen die Rechte).
   - Permissions: **Add permissions** → **Actions** anhaken → im Menü daneben **Read and write** wählen.
     (Metadata: Read-only kommt automatisch dazu.)
   - Das Token kann nur Läufe in diesem Repo starten, sonst nichts.
2. **cron-job.org** (kostenloses Konto) → Cronjobs → **Create cronjob**:
   - Reiter **COMMON**
     - URL: `https://api.github.com/repos/PuffyBooy/Voluntcheck/actions/workflows/check.yml/dispatches`
     - Zeitplan „Custom“:
       - **Bot auf dem eigenen Server:** **alle 5 Minuten, ganztägig** – Minuten `0, 5, 10, …, 55`, Stunden `0`–`23`,
         alle Tage. Dann steuert die Steuerzentrale alles (Intervall, Zeitfenster, Wochentage). Die Zeitzone ist dabei
         egal. (Auf dem eigenen Server geht es mit Variante A noch einfacher.)
       - **Bot auf GitHub-Rechnern:** gröber lassen, z. B. Minuten `0, 10, 20, 30, 40, 50`, Stunden `8`–`21` (jeder
         Start kostet ca. 1 Actions-Minute, auch wenn er übersprungen wird – siehe „⏱️ Prüf-Takt“).
   - Reiter **ADVANCED**
     - Headers (+ ADD):
       | Key | Value |
       |---|---|
       | `Authorization` | `Bearer <Token>` |
       | `Accept` | `application/vnd.github+json` |
       | `Content-Type` | `application/json` |
     - Request method: **POST**
     - Request body: `{"ref":"main","inputs":{"test":"false"}}` – das `"test":"false"` ist wichtig, sonst kommt bei
       jedem Start eine Testnachricht.
     - Time zone: **Europe/Vienna**
3. Speichern → **Test run**. Antwort **204** = alles gut; unter Actions erscheint ein neuer Lauf.

**Wenn es nicht mehr geht:** cron-job.org zeigt dann eine andere Antwort statt 204 und schickt meist eine E-Mail.
- **401** – Token abgelaufen oder falsch: neues Token wie oben anlegen und im Header `Authorization` ersetzen.
- **403** – Token hat nicht „Actions: Read and write“ für `Voluntcheck`.
- **404** – URL vertippt, oder das Token hat keinen Zugriff auf das Repo.
- **422** – Request body fehlerhaft, oder der Workflow ist in GitHub deaktiviert (Actions → Volontärs-Check → Enable).

### ⏱️ Prüf-Takt (wie oft und wann geprüft wird)

In der Steuerzentrale (Übersicht → **Prüf-Takt**) stellst du ein, **in welchem Intervall** (alle 1, 2, 3, 5, 10, 15, 20, 30, 45
oder 60 Min.; 1–3 Min. = Schnell-Takt, nur mit Server-Timer jede Minute), **an welchen Wochentagen** (Schalter Mo … So, Schnellwahl „täglich“ / „Mo–Fr“) und **in welchem
Zeitfenster** (von–bis Uhr, Wien; „bis“ zählt nicht mehr dazu, 0–24 = rund um die Uhr) der Bot prüft. Standard: alle
10 Min. von 8 bis 22 Uhr, jeden Tag. Gespeichert wird das wie „Wer claimt?“ vom Workflow **Bot-Einstellung**
(`einstellungen.json` im Branch `state`: `intervallMin`, `vonStunde`, `bisStunde`, `tage` = Liste der Wochentage
1 = Mo … 7 = So), mit Bestätigung aufs Handy („Bot-Einstellung: prüft alle 15 Min.“, „Bot-Einstellung: prüft 7–23 Uhr“,
„Bot-Einstellung: prüft Mo–Fr“). Ohne Geldfass: **Actions → Bot-Einstellung → Run workflow** → `intervall`, `von`,
`bis`, `tage` (`unverändert` lässt den Wert; „von“ muss vor „bis“ liegen, sonst wird nichts gespeichert; `tage` als
Ziffern, z. B. `12345` = Mo–Fr, `67` = Sa und So, `1234567` = täglich).

So wirkt es: der Start-Takt (Server-Timer oder cron-job.org) startet den Volontärs-Check weiter nach seinem Zeitplan.
Der erste Schritt **„Zeitfenster und Takt“** liest `einstellungen.json` und `lauf.json` über die GitHub-API (noch vor dem
Checkout – ein übersprungener Lauf dauert nur Sekunden) und überspringt den Lauf,
- wenn heute in Wien kein eingestellter Wochentag ist („Prüft nur Mo–Fr: in Wien ist heute Sa – Lauf übersprungen“),
- wenn es in Wien außerhalb des Zeitfensters ist, oder
- wenn die letzte echte Prüfung (`lauf.json`, schreibt `check.js` mit der Startzeit) weniger als Intervall − 30 s her ist
  („Takt: letzte Prüfung vor 4 Min., Intervall 10 Min. – übersprungen“). Die 30 s fangen kleine Verspätungen ab.

Test-Läufe, **Turbo** und **▶️ Jetzt prüfen** (Eingabe `sofort`) laufen immer. Fehlen die Dateien oder sind sie kaputt,
gilt der Standard; ist die GitHub-API gestört, wird lieber einmal zu viel geprüft. Test-Läufe und der Modus `aus`
zählen nicht als Prüfung.

**Start-Takt dafür:** Server-Timer **jede Minute, rund um die Uhr** (von selbst; nach einem Update einmal
`sudo bash scripts/server-takt.sh` neu ausführen – das Token bleibt) – dann steuert die Steuerzentrale alles, auch der
Schnell-Takt (1–3 Min.). Mit cron-job.org (alle 5 Min., Stunden 0–23) ist 5 Min. das kürzeste Intervall. Öfter als der Start-Takt startet,
kann der Bot nicht prüfen; die Steuerzentrale zeigt, wie oft er zurzeit gestartet wird, und warnt, wenn das Intervall
kürzer ist.

**Kosten:** Auf dem **eigenen Server** kosten übersprungene Läufe nichts (ein paar Sekunden). Bei **GitHub-Rechnern**
zählt jeder Lauf – auch ein übersprungener – als ca. 1 Actions-Minute: alle 5 Min. rund um die Uhr wären 288 Läufe am
Tag (≈ 8.600 Min. im Monat, fast das Dreifache des Kontingents). Dort cron-job.org gröber lassen (z. B. alle 10 Min. von
8 bis 22 Uhr, ggf. nur Mo–Fr) und im Prüf-Takt höchstens seltener prüfen lassen. Für schnelleres Prüfen auf Zeit bleibt **⚡ Turbo**.

### Bot-Modus (Bot-Schalter)

In der Steuerzentrale (Übersicht → Bot-Modus) oder in der GitHub-App: **Actions → Bot-Schalter → Run workflow** und
den Modus wählen:

- **korrigieren** – passende Texte werden geclaimt, gemeldet und von Claude geprüft (Textkontrolle, derzeit Dry-Run:
  nichts wird eingetragen oder geklickt). Braucht das Secret `ANTHROPIC_API_KEY` – fehlt es, wird nur geclaimt.
- **claimen** – passende Texte werden geclaimt und gemeldet, ohne Textkontrolle (kostet keine API-Gebühren).
- **benachrichtigen** – nichts wird geclaimt, du bekommst nur Benachrichtigungen über passende Texte.
- **aus** – der Bot macht gar nichts mehr (Test-Läufe, Turbo und Textkontrolle von Hand funktionieren trotzdem).

Der Modus wird als `mode.json` im Branch `state` gespeichert und gilt ab dem nächsten Lauf; du bekommst
eine Bestätigung aufs Handy. Hinweis: Auch bei „aus“ startet der Start-Takt weiter Läufe (bei GitHub-Rechnern je ca.
1 Actions-Minute). Wer länger pausiert, kann zusätzlich den Cronjob bei cron-job.org deaktivieren bzw. den Server-Timer
mit `sudo systemctl stop voluntbot-takt.timer` anhalten (`start` = wieder an; nach einem Neustart des Servers läuft er
von selbst wieder, ganz aus: `--entfernen`).

### 🖥️ Auf eigenem Server laufen lassen (spart Actions-Minuten)

Jeder Lauf bei GitHub zählt als volle Minute – die Prüfungen alle 10 Minuten brauchen so schon gut 2.500 der 3.000
Minuten im Monat. Auf einem eigenen Ubuntu-Server (ohne Desktop reicht) laufen dieselben Workflows ohne Actions-Minuten;
Steuerzentrale, Freigabe und ntfy bleiben genau gleich. Dort lohnt es sich, den Start-Takt auf **alle 5 Min. rund um
die Uhr** zu stellen – am einfachsten mit dem Server-Timer `scripts/server-takt.sh` (siehe „⏰ Start-Takt“, Variante A)
– und Intervall, Zeitfenster und Wochentage nur noch in der Steuerzentrale zu wählen (siehe „⏱️ Prüf-Takt“).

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
   `RUNNER` = `voluntcheck`; der `BOT_GITHUB_TOKEN` im Geldfass braucht dafür „Variables: Read and write“). Ohne
   Steuerzentrale: Repo → Settings → Secrets and variables → Actions → Variables → `RUNNER` = `voluntcheck`.

Ab dann laufen alle Bot-Läufe auf dem Server. **Zurück zu GitHub:** in der Steuerzentrale **☁️ GitHub** (löscht die
Variable und bricht Läufe ab, die noch auf den Server warten – die blockieren sonst die Reihe). **Der Start-Takt
(Server-Timer oder cron-job.org) startet die Läufe weiter**, der Schalter bestimmt nur, wo sie laufen – zurück auf GitHub
den Start-Takt wieder gröber stellen (jeder Start kostet dort Actions-Minuten): Server-Timer mit
`sudo bash scripts/server-takt.sh --entfernen` abschalten und cron-job.org gröber wieder aktivieren.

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
- `ignored-schools.txt` – Schulen, deren Texte für niemanden geclaimt oder gemeldet werden
- `blocked-tags.txt` – Sperrliste (Honorar-/Sachpreis-Tags)
- `check.js` + `.github/workflows/check.yml` – Variante A (ausstehende Texte prüfen, ntfy)
- `server.js` – Variante B: Abfrage, Filter, Push, kleine API
- `lib/ntfy.js` – Versand über ntfy
- `lib/admin.js` – Artikelverwaltung lesen: Login, Liste der ausstehenden Texte, Typ-Spalte (nur Variante A)
- `lib/team.js` – Team aus dem Geldfass laden (mit den „Mein Bot“-Einstellungen, eigenen Kontroll-Richtlinien und
  deinen Textkontrolle-Einstellungen), Zugangsdaten und Schlüssel (Claude-Key, Abrechnungs-Schlüssel – auch deine) erst
  bei Bedarf entschlüsseln,
  Selbst-Sperre, Login-Status, Reservierungen und Bot-Puls melden
- `.github/workflows/einstellung.yml` – Bot-Einstellung: gleichzeitig, Claimen für dich / fürs Team, Prüf-Takt
  (Intervall, Zeitfenster, Wochentage)
- `scripts/server-runner.sh` – eigenen GitHub-Runner auf einem Ubuntu-Server einrichten
- `scripts/server-takt.sh` – Start-Takt auf dem eigenen Server (systemd-Timer jede Minute, statt cron-job.org)
- `docs/index.html` – nur noch der Hinweis „Steuerzentrale umgezogen“ und die Weiterleitung alter Links (frühere
  GitHub-Pages-Seite)
- `scripts/team-schluessel.js` – Schlüsselpaar und API-Token für die Team-Funktion erzeugen
- `lib/review.js` + `lib/modelle.js` – Prüfung durch Claude; Modelle, Preise, Aufwand, Websuche-Tool je Modell
- `prompts/aufgabe-textkontrolle.md` (deine Aufgabe mit deinen Regeln) · `prompts/aufgabe-format.md` (neutrale Aufgabe
  + Ausgabeformat für Mitglieder mit eigenen Richtlinien)
- `lib/scraper.js` – liest Sitemap und Artikelseiten; Schnelltest: `node lib/scraper.js <artikel-url>`
- `public/` – die Web-App (PWA) mit Service Worker
- `data/` – Zustand von Variante B (wird automatisch angelegt)

## Wenn die Seite umgebaut wird

Die Erkennung hängt am HTML von campus-a-college.at. Ändert sich das Layout, zeigt die App oben einen Fehler oder
bei Artikeln „Rang nicht erkennbar“. Dann in `lib/scraper.js` die Muster in `parseArticle` anpassen.
