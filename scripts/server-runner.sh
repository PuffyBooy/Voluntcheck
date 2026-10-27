#!/usr/bin/env bash
# Eigenen GitHub-Runner für den Volontärs-Bot auf einem Ubuntu-Server einrichten (ohne Desktop).
# Danach laufen alle Bot-Läufe dort statt bei GitHub – das kostet keine Actions-Minuten.
#
#   sudo bash scripts/server-runner.sh
#
# Vorher auf GitHub: Repo → Settings → Actions → Runners → „New self-hosted runner“ → Linux. Dort steht bei
# „Configure“ ein Befehl mit --token XXXX – nur dieses Token (gilt 1 Stunde) wird hier abgefragt.
# Danach: Repo → Settings → Secrets and variables → Actions → Variables → RUNNER = voluntcheck anlegen.
# Zurück zu GitHub: die Variable RUNNER löschen.
#
# Optional: RUNNER_USER (Standard voluntbot), RUNNER_LABEL (Standard voluntcheck), RUNNER_TOKEN (sonst Abfrage).
# Läuft mehrfach ohne Schaden: ein schon eingerichteter Runner wird nur (neu) gestartet.
set -euo pipefail

REPO_URL="https://github.com/PuffyBooy/Voluntcheck"
RUNNER_USER="${RUNNER_USER:-voluntbot}"
RUNNER_LABEL="${RUNNER_LABEL:-voluntcheck}"

info() { echo -e "\033[1m==>\033[0m $*"; }
fail() { echo -e "\033[31mFehler:\033[0m $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Bitte mit sudo starten: sudo bash $0"
[ "$(uname -m)" = "x86_64" ] || fail "Nur für 64-Bit-Intel/AMD (x86_64) – erkannt: $(uname -m)"
command -v apt-get >/dev/null || fail "apt-get fehlt – das Skript ist für Ubuntu/Debian"

info "1/5 Pakete: git, jq, curl"
apt-get update -qq
APT_ENV=(env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 NEEDRESTART_MODE=l) # keine needrestart-Rückfragen
"${APT_ENV[@]}" apt-get install -y -qq git jq curl ca-certificates tar >/dev/null

info "2/5 Google Chrome (für die Freigabe – läuft unsichtbar, kein Desktop nötig)"
if command -v google-chrome >/dev/null; then
  echo "   schon da: $(google-chrome --version)"
else
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/chrome.deb" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  "${APT_ENV[@]}" apt-get install -y -qq "$tmp/chrome.deb" >/dev/null
  rm -rf "$tmp"
  echo "   installiert: $(google-chrome --version)"
fi

info "3/5 Eigener Benutzer „$RUNNER_USER“ (ohne sudo-Rechte, getrennt von deinen Websites)"
if ! id "$RUNNER_USER" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash "$RUNNER_USER"
fi
HOME_DIR="$(getent passwd "$RUNNER_USER" | cut -d: -f6)"
chmod 700 "$HOME_DIR"
DIR="$HOME_DIR/actions-runner"

if [ -f "$DIR/.runner" ]; then
  info "4/5 Runner ist schon eingerichtet ($DIR) – überspringe Download und Anmeldung"
else
  info "4/5 GitHub-Runner herunterladen und anmelden"
  VERSION="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')"
  [ -n "$VERSION" ] && [ "$VERSION" != "null" ] || fail "Konnte die aktuelle Runner-Version nicht abfragen"
  sudo -u "$RUNNER_USER" -H mkdir -p "$DIR"
  curl -fsSL "https://github.com/actions/runner/releases/download/v${VERSION}/actions-runner-linux-x64-${VERSION}.tar.gz" |
    sudo -u "$RUNNER_USER" -H tar xz -C "$DIR"
  (cd "$DIR" && "${APT_ENV[@]}" ./bin/installdependencies.sh >/dev/null)
  if [ -z "${RUNNER_TOKEN:-}" ]; then
    read -rsp "Token von „New self-hosted runner“ (--token …): " RUNNER_TOKEN
    echo
  fi
  [ -n "$RUNNER_TOKEN" ] || fail "Kein Token angegeben"
  (cd "$DIR" && sudo -u "$RUNNER_USER" -H ./config.sh --unattended --url "$REPO_URL" --token "$RUNNER_TOKEN" \
    --name "$(hostname)-voluntcheck" --labels "$RUNNER_LABEL" --work _work --replace)
fi

info "5/5 Als Dienst starten (läuft auch nach einem Neustart wieder)"
cd "$DIR"
[ -f .service ] || ./svc.sh install "$RUNNER_USER" # svc.sh legt .service beim Installieren an
./svc.sh start
./svc.sh status | sed -n '1,8p' || true

echo
echo -e "\033[32mFertig.\033[0m Jetzt auf GitHub: Settings → Secrets and variables → Actions → Variables →"
echo "  New repository variable:  Name RUNNER   Wert $RUNNER_LABEL"
echo "Ab dann laufen alle Bot-Läufe auf diesem Server. Zurück zu GitHub: die Variable RUNNER löschen."
