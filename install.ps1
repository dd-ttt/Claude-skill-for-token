# Installa gli agenti del team di mini-Claude e la skill orchestratore-token (Windows).
# Uso: powershell -ExecutionPolicy Bypass -File .\install.ps1
$ErrorActionPreference = 'Stop'
$root   = Split-Path -Parent $MyInvocation.MyCommand.Path
$claude = Join-Path $env:USERPROFILE '.claude'
New-Item -ItemType Directory -Force (Join-Path $claude 'agents'), (Join-Path $claude 'skills') | Out-Null
Copy-Item -Force (Join-Path $root 'agents\*.md') (Join-Path $claude 'agents')
Copy-Item -Recurse -Force (Join-Path $root 'orchestratore-token') (Join-Path $claude 'skills')
Write-Host "Agenti installati in $claude\agents: capo-progetto, scout, dev, qa"
Write-Host "Skill installata in $claude\skills\orchestratore-token"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Warning 'Node.js non trovato: serve per la dashboard (winget install OpenJS.NodeJS.LTS).' }
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { Write-Warning 'Claude Code (comando claude) non trovato nel PATH.' }
