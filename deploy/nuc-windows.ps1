# Ufficio agenti sempre acceso su un NUC Windows 10/11.
# Uso (PowerShell come amministratore):
#   powershell -ExecutionPolicy Bypass -File .\nuc-windows.ps1 -Progetti "C:\Users\TUO_NOME\progetti"
param(
  [string]$Progetti = "$env:USERPROFILE\progetti",
  [string]$Branch = 'main'
)
$ErrorActionPreference = 'Stop'
$RepoDir = Join-Path $env:USERPROFILE 'Claude-skill-for-token'
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

Write-Host '== 1/4 Node.js LTS, Git, OpenSSH Server'
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements
Refresh-Path
Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null
Set-Service sshd -StartupType Automatic
Start-Service sshd

Write-Host '== 2/4 Claude Code'
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { npm install -g @anthropic-ai/claude-code; Refresh-Path }
# non il .ps1 che npm mette accanto: il server avvia claude da cmd.exe
$Claude = (Get-Command claude.exe, claude.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $Claude) { throw 'Claude Code non trovato nel PATH: chiudi e riapri PowerShell, poi rilancia lo script.' }
& $Claude --version

Write-Host "== 3/4 Repo ($Branch), agenti e skill"
if (Test-Path (Join-Path $RepoDir '.git')) {
  git -C $RepoDir fetch origin $Branch
  if ($LASTEXITCODE) { throw 'Aggiornamento non riuscito: controlla la connessione.' }
  git -C $RepoDir checkout -B $Branch "origin/$Branch"
  if ($LASTEXITCODE) { throw "Aggiornamento non riuscito: ci sono modifiche locali in $RepoDir." }
} else {
  git clone -b $Branch https://github.com/dd-ttt/Claude-skill-for-token.git $RepoDir
  if ($LASTEXITCODE) { throw 'Download non riuscito.' }
}
& powershell -ExecutionPolicy Bypass -File (Join-Path $RepoDir 'install.ps1')
New-Item -ItemType Directory -Force $Progetti | Out-Null

Write-Host '== 4/4 Attività pianificata UfficioAgenti (all''avvio, si riavvia se cade)'
$Node = (Get-Command node).Source
$Launcher = Join-Path $RepoDir 'deploy\avvia-ufficio.cmd'
@"
@echo off
set "CLAUDE_BIN=$Claude"
cd /d "$RepoDir"
:loop
"$Node" dashboard\server.mjs "$Progetti" >> "%USERPROFILE%\ufficio-agenti.log" 2>&1
timeout /t 5 /nobreak >nul
goto loop
"@ | Set-Content -Encoding ASCII $Launcher

$action    = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Launcher`""
$trigger   = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$settings  = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
# Se la dashboard era già accesa va fermata, altrimenti resterebbe in funzione la versione vecchia
if (Get-ScheduledTask -TaskName 'UfficioAgenti' -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName 'UfficioAgenti' }
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*dashboard\server.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Register-ScheduledTask -TaskName 'UfficioAgenti' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName 'UfficioAgenti'

Write-Host ''
Write-Host "Fatto. La dashboard ascolta solo su 127.0.0.1:4317 del NUC (progetti: $Progetti)."
Write-Host 'Ultimo passo, una volta sola: apri un PowerShell normale ed esegui  claude  poi /login'
Write-Host 'Log:  Get-Content "$env:USERPROFILE\ufficio-agenti.log" -Wait'
