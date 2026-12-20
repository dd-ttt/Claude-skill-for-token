#!/usr/bin/env bash
# Installa gli agenti del team di mini-Claude e la skill orchestratore-token (macOS/Linux).
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
mkdir -p ~/.claude/agents ~/.claude/skills
cp "$root"/agents/*.md ~/.claude/agents/
cp -r "$root/orchestratore-token" ~/.claude/skills/
echo "Agenti installati in ~/.claude/agents: capo-progetto, scout, dev, qa"
echo "Skill installata in ~/.claude/skills/orchestratore-token"
command -v node >/dev/null || echo "ATTENZIONE: Node.js non trovato, serve per la dashboard."
command -v claude >/dev/null || echo "ATTENZIONE: Claude Code (comando claude) non trovato nel PATH."
