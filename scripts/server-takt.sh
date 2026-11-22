#!/usr/bin/env bash
# Start-Takt auf dem eigenen Server statt cron-job.org: ein systemd-Timer startet den Volontärs-Check (check.yml) jede
# Minute rund um die Uhr über die GitHub-API. Wann wirklich geprüft wird (Intervall, Zeitfenster, Wochentage), stellst
# du weiter in der Steuerzentrale ein – der erste Schritt von check.yml überspringt einen Lauf in Sekunden.
#
#   sudo bash scripts/server-takt.sh                 einrichten (fragt einmal nach dem GitHub-Token)
#   sudo bash scripts/server-takt.sh --neuer-token   Token neu setzen (z. B. abgelaufen)
#   sudo bash scripts/server-takt.sh --entfernen     Timer stoppen und alles wieder löschen
#
# Token: github.com → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token
#   → Repository access „Only select repositories“ → Voluntcheck → Permissions → Actions: Read and write (sonst nichts).
#   Dasselbe Token wie bei cron-job.org geht auch. Gespeichert nur für root lesbar in /etc/voluntbot/takt.env.
# Läuft mehrfach ohne Schaden: Dateien werden neu geschrieben, ein gespeichertes Token bleibt (außer mit --neuer-token).
set -euo pipefail

ENV_DIR="/etc/voluntbot"
ENV_FILE="$ENV_DIR/takt.env"
LIB_DIR="/usr/local/lib/voluntbot"
START="$LIB_DIR/takt-start.sh"
UNIT_DIR="/etc/systemd/system"
SERVICE="voluntbot-takt.service"
TIMER="voluntbot-takt.timer"

info() { echo -e "\033[1m==>\033[0m $*"; }
fail() { echo -e "\033[31mFehler:\033[0m $*" >&2; exit 1; }

NEUER_TOKEN=false
ENTFERNEN=false
for arg in "$@"; do
  case "$arg" in
    --neuer-token) NEUER_TOKEN=true ;;
    --entfernen) ENTFERNEN=true ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) fail "Unbekannte Option: $arg (erlaubt: --neuer-token, --entfernen)" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || fail "Bitte mit sudo starten: sudo bash $0"
command -v systemctl >/dev/null || fail "systemctl fehlt – das Skript braucht systemd (Ubuntu/Debian)"

if [ "$ENTFERNEN" = true ]; then
  info "Start-Takt entfernen"
  systemctl disable --now "$TIMER" 2>/dev/null || true
  systemctl stop "$SERVICE" 2>/dev/null || true
  rm -f "$UNIT_DIR/$SERVICE" "$UNIT_DIR/$TIMER" "$START" "$ENV_FILE"
  rmdir "$LIB_DIR" "$ENV_DIR" 2>/dev/null || true
  systemctl daemon-reload
  systemctl reset-failed "$SERVICE" 2>/dev/null || true
  echo
  echo -e "\033[32mEntfernt.\033[0m Der Server startet den Bot nicht mehr – ohne Start-Takt prüft er nur noch auf Knopfdruck."
  echo "Wieder mit cron-job.org: dort den Cronjob aktivieren (siehe README „Start-Takt“). Das GitHub-Token kannst du"
  echo "unter github.com → Settings → Developer settings → Fine-grained tokens löschen, wenn es sonst niemand braucht."
  exit 0
fi

if ! command -v curl >/dev/null; then
  command -v apt-get >/dev/null || fail "curl fehlt"
  info "curl installieren"
  apt-get update -qq
  env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 NEEDRESTART_MODE=l apt-get install -y -qq curl ca-certificates >/dev/null
fi

info "1/4 GitHub-Token"
install -d -m 700 -o root -g root "$ENV_DIR"
if [ -f "$ENV_FILE" ] && [ "$NEUER_TOKEN" = false ]; then
  echo "   schon gespeichert ($ENV_FILE) – überspringe die Abfrage (neues Token: --neuer-token)"
else
  echo "   Fine-grained Token, nur für das Repo Voluntcheck, Recht „Actions: Read and write“ (sonst nichts)."
  echo "   Die Eingabe wird nicht angezeigt."
  read -rsp "   Token: " TOKEN
  echo
  [ -n "$TOKEN" ] || fail "Kein Token angegeben – nichts geändert"
  # nur Buchstaben, Ziffern und _ (so sehen GitHub-Tokens aus) – sonst ginge die Datei für systemd kaputt
  [[ "$TOKEN" =~ ^[A-Za-z0-9_]+$ ]] || fail "Das sieht nicht wie ein GitHub-Token aus (nur Buchstaben, Ziffern, _) – nichts geändert"
  [[ "$TOKEN" == github_pat_* ]] || echo "   Hinweis: kein Fine-grained Token (github_pat_…) – geht auch, darf aber mehr als nötig."
  (
    umask 077
    printf 'GITHUB_TOKEN=%s\n' "$TOKEN" > "$ENV_FILE.neu"
  )
  chown root:root "$ENV_FILE.neu"
  chmod 600 "$ENV_FILE.neu"
  mv -f "$ENV_FILE.neu" "$ENV_FILE"
  unset TOKEN
  echo "   gespeichert in $ENV_FILE (nur root)"
fi
chmod 600 "$ENV_FILE"

info "2/4 Start-Skript $START"
install -d -m 755 "$LIB_DIR"
cat > "$START.neu" <<'START_ENDE'
#!/usr/bin/env bash
# Startet den Volontärs-Check (check.yml) einmal über die GitHub-API – aufgerufen vom Timer voluntbot-takt.timer
# (eingerichtet von scripts/server-takt.sh). test=false muss mit (in check.yml ist test standardmäßig an); kein sofort,
# damit Zeitfenster, Wochentage und Takt aus der Steuerzentrale gelten. Das Token kommt aus der Umgebung
# (EnvironmentFile /etc/voluntbot/takt.env) und landet weder in der Befehlszeile noch im Log.
set -euo pipefail
: "${GITHUB_TOKEN:?GITHUB_TOKEN fehlt – sudo bash scripts/server-takt.sh --neuer-token}"
API="${TAKT_API:-https://api.github.com}"
URL="$API/repos/PuffyBooy/Voluntcheck/actions/workflows/check.yml/dispatches"
antwort="$(mktemp)"
trap 'rm -f "$antwort"' EXIT
# Header mit dem Token über stdin (-H @-), nicht als Argument – sonst stünde es in der Prozessliste
code="$(printf 'Authorization: Bearer %s\n' "$GITHUB_TOKEN" |
  curl -sS -o "$antwort" -w '%{http_code}' --connect-timeout 10 --max-time 30 -X POST -H @- \
    -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" -H "Content-Type: application/json" \
    --data '{"ref":"main","inputs":{"test":"false"}}' "$URL")" || code="${code:-000}"
if [ "$code" = 204 ]; then
  echo "Volontärs-Check gestartet (HTTP 204)"
  exit 0
fi
# GitHubs Fehlermeldung (ohne Token) – höchstens 200 Zeichen
meldung="$(tr -d '\r\n' < "$antwort" | sed -n 's/.*"message" *: *"\([^"]*\)".*/\1/p' | cut -c1-200)"
case "$code" in
  401) tipp="Token abgelaufen oder falsch – sudo bash scripts/server-takt.sh --neuer-token" ;;
  403) tipp="Token ohne „Actions: Read and write“ für Voluntcheck (oder GitHub bremst gerade)" ;;
  404) tipp="Token hat keinen Zugriff auf das Repo Voluntcheck, oder check.yml fehlt" ;;
  422) tipp="Workflow deaktiviert (Actions → Volontärs-Check → Enable) oder Eingabe test unbekannt" ;;
  000) tipp="keine Verbindung zu GitHub (Netz, DNS, Zeitüberschreitung)" ;;
  *) tipp="GitHub gestört? Der nächste Start kommt in einer Minute." ;;
esac
echo "Start fehlgeschlagen: HTTP $code${meldung:+ ($meldung)} – $tipp" >&2
exit 1
START_ENDE
chmod 755 "$START.neu"
mv -f "$START.neu" "$START"

info "3/4 systemd: $SERVICE + $TIMER (jede Minute, rund um die Uhr)"
cat > "$UNIT_DIR/$SERVICE" <<UNIT_ENDE
[Unit]
Description=Volontärs-Bot: Volontärs-Check über die GitHub-API starten (Start-Takt)
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
EnvironmentFile=$ENV_FILE
ExecStart=$START
# eigener, kurzlebiger Benutzer ohne Rechte – das Token liest systemd vorher als root aus $ENV_FILE
DynamicUser=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
TimeoutStartSec=60
UNIT_ENDE
cat > "$UNIT_DIR/$TIMER" <<UNIT_ENDE
[Unit]
Description=Volontärs-Bot: jede Minute starten (Start-Takt, statt cron-job.org)

[Timer]
OnCalendar=*:*:00
AccuracySec=10s
Persistent=false
Unit=$SERVICE

[Install]
WantedBy=timers.target
UNIT_ENDE
chmod 644 "$UNIT_DIR/$SERVICE" "$UNIT_DIR/$TIMER"
systemctl daemon-reload
systemctl enable --now "$TIMER"
systemctl list-timers "$TIMER" --no-pager | sed -n '1,3p' || true

info "4/4 Test-Start (jetzt einmal sofort)"
# Ausgabe des Start-Skripts (ohne die Zeilen von systemd selbst): „Volontärs-Check gestartet (HTTP 204)“ bzw. der Fehler
ausgabe() { journalctl _SYSTEMD_UNIT="$SERVICE" -n "$1" --no-pager -o cat 2>/dev/null | sed 's/^/   /' || true; }
if systemctl start "$SERVICE"; then
  ausgabe 1
  echo -e "\033[32mFertig.\033[0m Unter Actions erscheint gleich ein neuer Lauf „Volontärs-Check“."
else
  ausgabe 2
  echo -e "\033[31mDer Test-Start hat nicht geklappt\033[0m (siehe oben). Der Timer ist trotzdem eingerichtet und versucht es"
  echo "jede Minute wieder. Token neu setzen: sudo bash $0 --neuer-token"
  exit 1
fi

echo
echo "Jetzt bei cron-job.org den Cronjob für den Volontärs-Check deaktivieren – sonst startet der Bot doppelt (schadet nicht,"
echo "der Prüf-Takt überspringt den zweiten Start, kostet aber Läufe). Den Turbo-Cronjob (ohne Zeitplan) kannst du lassen."
echo "Die Zeitumstellung erledigt sich damit von selbst: der Timer startet jede Minute, Zeitfenster und Wochentage rechnet"
echo "der Bot in Wiener Zeit."
echo "Log: journalctl -u $SERVICE · nächste Starts: systemctl list-timers $TIMER · entfernen: sudo bash $0 --entfernen"
