#Requires -RunAsAdministrator
# Safe to run again: use it later as a status check.
param([Parameter(Mandatory)][string]$Ip)   # server's LAN address
$ErrorActionPreference = 'Stop'

# Never sleep on AC power. Hibernate off also disables Fast Startup and frees SSD space.
powercfg /change standby-timeout-ac 0
powercfg /change disk-timeout-ac 0
powercfg /change monitor-timeout-ac 10
powercfg /hibernate off

# Windows Update must not auto-restart between 07:00 and 01:00 (18 h is the maximum)
$wu = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'
New-ItemProperty $wu -Name ActiveHoursStart -Value 7 -PropertyType DWord -Force | Out-Null
New-ItemProperty $wu -Name ActiveHoursEnd -Value 1 -PropertyType DWord -Force | Out-Null

function Probe($name, $test) {
    try { & $test | Out-Null; Write-Host "[OK] $name" -ForegroundColor Green }
    catch { Write-Host "[NO] $name" -ForegroundColor Yellow }
}

Write-Host "`n--- Server status ---"
Probe "IP $Ip"                    { Get-NetIPAddress -IPAddress $Ip }
Probe "Ollama API (11434)"       { Invoke-WebRequest http://localhost:11434 -UseBasicParsing -TimeoutSec 5 }
Probe "Model qwen3.5:9b"         { $t = Invoke-RestMethod http://localhost:11434/api/tags -TimeoutSec 5; if ($t.models.name -notcontains 'qwen3.5:9b') { throw 'missing' } }
Probe "Docker Engine"            { docker info; if ($LASTEXITCODE) { throw 'down' } }
Probe "Open WebUI (3000)"        { Invoke-WebRequest http://localhost:3000 -UseBasicParsing -TimeoutSec 5 }
Probe "Firewall rule 3000"       { Get-NetFirewallRule -DisplayName "LLM LAN 3000" }
Write-Host ("Free on C: {0:N1} GB" -f ((Get-PSDrive C).Free / 1GB))
