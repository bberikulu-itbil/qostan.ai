#Requires -RunAsAdministrator
param([Parameter(Mandatory)][string]$Ip)   # server's LAN address
$ErrorActionPreference = 'Stop'

function Check($what) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $what" } }

if (-not (Get-NetIPAddress -IPAddress $Ip -ErrorAction SilentlyContinue)) {
    throw "This PC does not have IP $Ip. Run this on the server."
}
docker info | Out-Null; Check "Docker Engine is not running. Open Docker Desktop first."

# Ollama on the LAN
[Environment]::SetEnvironmentVariable('OLLAMA_HOST', '0.0.0.0:11434', 'User')

# Firewall: local subnet only
foreach ($port in 11434, 3000) {
    $name = "LLM LAN $port"
    if (-not (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName $name -Direction Inbound -Protocol TCP -LocalPort $port -RemoteAddress LocalSubnet -Action Allow | Out-Null
    }
}

# Full path: a window opened before Ollama was installed does not have it in PATH
$ollama = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
if (-not (Test-Path $ollama)) { throw "Ollama is not installed. Run OllamaSetup.exe first." }
try { Invoke-WebRequest http://localhost:11434 -UseBasicParsing -TimeoutSec 5 | Out-Null }
catch { throw "Ollama is not running. Open Ollama from the Start menu, then run this script again." }
& $ollama pull qwen3.5:9b; Check "ollama pull"

# Open WebUI (reuses the container if it already exists)
if (docker ps -a -q --filter "name=^open-webui$") {
    docker start open-webui; Check "docker start"
} else {
    docker run -d -p 3000:8080 --add-host=host.docker.internal:host-gateway -e OLLAMA_BASE_URL=http://host.docker.internal:11434 -v open-webui:/app/backend/data --name open-webui --restart always ghcr.io/open-webui/open-webui:main
    Check "docker run"
}

powercfg /change standby-timeout-ac 0

# Self-check: wait up to 5 minutes for the web UI
$ok = $false
foreach ($i in 1..60) {
    try { Invoke-WebRequest http://localhost:3000 -UseBasicParsing -TimeoutSec 5 | Out-Null; $ok = $true; break }
    catch { Start-Sleep 5 }
}
if (-not $ok) { throw "Open WebUI did not answer. Run: docker logs open-webui" }

Write-Host "OK. 1) Quit Ollama from the tray and open it again." -ForegroundColor Green
Write-Host "    2) Open http://${Ip}:3000 and register now (first account = admin)." -ForegroundColor Green
