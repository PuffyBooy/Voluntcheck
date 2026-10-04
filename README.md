# Volontärs-Alarm · campus a college

Benachrichtigung aufs Handy, sobald in der Artikelverwaltung von campus a college ein neuer **ausstehender**
(eingereichter, noch nicht veröffentlichter) Text einer **Volontärin oder eines Volontärs** liegt, der **kein Honorar-
oder Sachpreistext** ist.

| Was | Woher |
|---|---|
| Ausstehende Texte | Artikelverwaltung `/artikel`, Status „Ausstehend“ (Login nötig, nur lesend) |
| Honorar/Sachpreis? | Spalte **Typ** der Artikelliste |
| Volontär*in? | Rang auf dem öffentlichen Profil der Autorin/des Autors („Volontär*in · 17 Jahre · Schule“) |

Beim ersten Lauf (und bei jedem Test) kommt eine Zusammenfassung aller gerade ausstehenden Treffer, danach eine Nachricht
pro neuem Text. Ist der Rang oder der Typ nicht feststellbar, wird trotzdem gemeldet – mit Hinweis „Rang unbekannt“ bzw.
„Typ unklar“ –, damit nichts verloren geht.

Variante B (eigener Server, unten) arbeitet noch mit veröffentlichten Artikeln und der Tag-Sperrliste `blocked-tags.txt`.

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

**Test:** Beim Starten von Hand ist „Testnachricht schicken …“ angehakt. Dann kommt sofort eine Nachricht „Test vom
Volontärs-Alarm“: Login-Ergebnis, Zahl der ausstehenden Texte und alle aktuellen Treffer. Im Log des Laufs stehen
außerdem alle ausstehenden Texte mit Rang und Typ und drei Beispielzeilen der Liste (zur Kontrolle der Spalten).
Kommt nichts: Themenname in App und Secret vergleichen (Groß-/Kleinschreibung!) oder `https://ntfy.sh/<thema>` im
Browser öffnen – dort stehen die Nachrichten der letzten 12 Stunden. Meldet der Lauf „Tageslimit erreicht“: kostenloses
Konto auf ntfy.sh anlegen, unter Account → Access tokens einen Token erzeugen und als Secret `NTFY_TOKEN` eintragen.

Danach läuft es von selbst: **alle 20 Minuten zwischen 7 und 24 Uhr**, nachts Pause. Was in der Nacht eingereicht wird, kommt
um 7 Uhr gesammelt.

**Wichtig:** GitHub garantiert geplante Läufe nicht – bei diesem Repo kamen sie praktisch gar nicht. Deshalb startet
**cron-job.org** die Prüfung (siehe „Pünktlich starten mit cron-job.org“ unten). Der GitHub-Zeitplan bleibt als Reserve;
doppelte Läufe schaden nicht, jeder Text wird nur einmal gemeldet.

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
- **Kosten:** Das Repo ist privat → 2.000 Gratis-Minuten/Monat; jeder Lauf zählt als 1 Minute, ca. 54 Läufe/Tag ≈ 1.620 Min.
  Öfter prüfen (`*/10` in `.github/workflows/check.yml`) nur, wenn das Repo öffentlich ist (öffentliche Repos sind gratis).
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
     - Zeitplan „Custom“: Minuten `0, 20, 40`, Stunden `7`–`23`, alle Tage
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
- `lib/scraper.js` – liest Sitemap und Artikelseiten; Schnelltest: `node lib/scraper.js <artikel-url>`
- `public/` – die Web-App (PWA) mit Service Worker
- `data/` – Zustand von Variante B (wird automatisch angelegt)

## Wenn die Seite umgebaut wird

Die Erkennung hängt am HTML von campus-a-college.at. Ändert sich das Layout, zeigt die App oben einen Fehler oder
bei Artikeln „Rang nicht erkennbar“. Dann in `lib/scraper.js` die Muster in `parseArticle` anpassen.
