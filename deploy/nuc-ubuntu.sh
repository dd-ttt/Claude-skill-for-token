#!/usr/bin/env bash
# Ufficio agenti sempre acceso su un NUC Ubuntu/Debian.
# Uso: bash nuc-ubuntu.sh [cartella-progetti] [branch]
# Esempio: bash nuc-ubuntu.sh ~/progetti main
# Rilancialo quando vuoi per aggiornare: scarica l'ultima versione e riavvia il servizio.
set -euo pipefail

PROGETTI="$(realpath -m "${1:-$HOME/progetti}")"
BRANCH="${2:-main}"
REPO_DIR="$HOME/Claude-skill-for-token"
NPM_PREFIX="$HOME/.npm-global"

echo "== 1/4 Node.js LTS, Git, SSH server"
sudo apt-get update -y
sudo apt-get install -y git curl ca-certificates openssh-server
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo systemctl enable --now ssh

echo "== 2/4 Claude Code (npm, senza sudo)"
mkdir -p "$NPM_PREFIX"
npm config set prefix "$NPM_PREFIX"
export PATH="$NPM_PREFIX/bin:$PATH"
grep -q '.npm-global/bin' "$HOME/.bashrc" || echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> "$HOME/.bashrc"
command -v claude >/dev/null || npm install -g @anthropic-ai/claude-code
CLAUDE_BIN="$(command -v claude)"   # può essere già installato altrove, per esempio in ~/.local/bin
"$CLAUDE_BIN" --version

echo "== 3/4 Repo ($BRANCH), agenti e skill"
if [ -d "$REPO_DIR/.git" ]; then
  git -C "$REPO_DIR" fetch origin "$BRANCH"
  git -C "$REPO_DIR" checkout -B "$BRANCH" "origin/$BRANCH"
else
  git clone -b "$BRANCH" https://github.com/dd-ttt/Claude-skill-for-token.git "$REPO_DIR"
fi
bash "$REPO_DIR/install.sh"
mkdir -p "$PROGETTI"

echo "== 4/4 Servizio systemd ufficio-agenti"
sudo touch /etc/ufficio-agenti.env && sudo chmod 600 /etc/ufficio-agenti.env
sudo tee /etc/systemd/system/ufficio-agenti.service >/dev/null <<UNIT
[Unit]
Description=Ufficio agenti (dashboard mini-Claude)
After=network-online.target
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$REPO_DIR
Environment=HOME=$HOME
Environment=PATH=$(dirname "$CLAUDE_BIN"):$NPM_PREFIX/bin:/usr/local/bin:/usr/bin:/bin
Environment=CLAUDE_BIN=$CLAUDE_BIN
EnvironmentFile=-/etc/ufficio-agenti.env
ExecStart=$(command -v node) $REPO_DIR/dashboard/server.mjs "$PROGETTI"
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable ufficio-agenti
sudo systemctl restart ufficio-agenti   # restart e non start: se era già acceso deve caricare la versione nuova
sleep 2
systemctl --no-pager --lines=3 status ufficio-agenti || true

cat <<MSG

Fatto. La dashboard ascolta solo su 127.0.0.1:4317 del NUC (progetti: $PROGETTI).
Ultimo passo, una volta sola: collega Claude Code al tuo abbonamento.
  claude          poi /login (apri il link sul PC o sul telefono e incolla il codice), poi /exit
  sudo systemctl restart ufficio-agenti
In alternativa: claude setup-token, poi metti il token nel file del servizio
  sudoedit /etc/ufficio-agenti.env      ->  CLAUDE_CODE_OAUTH_TOKEN=<token>
Log in diretta:  journalctl -u ufficio-agenti -f
MSG
