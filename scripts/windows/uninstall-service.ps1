#Requires -Version 5.0
<#
    Удаление службы Windows «ExamTimer».
    Файлы приложения, .env, логи и server-data не удаляются.
#>
[CmdletBinding()]
param(
    [string]$ServiceName = 'ExamTimer'
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$AppDir = $PSScriptRoot
$NssmExe = Join-Path $AppDir 'service\nssm.exe'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Требуются права администратора. Запустите uninstall-service.cmd от имени администратора.' -ForegroundColor Red
    exit 1
}

$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if (-not $svc) {
    Write-Host "Служба $ServiceName не найдена."
} else {
    if (Test-Path -LiteralPath $NssmExe) {
        & $NssmExe stop $ServiceName 2>$null | Out-Null
        Start-Sleep -Seconds 2
        & $NssmExe remove $ServiceName confirm 2>$null | Out-Null
    } else {
        Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
        & sc.exe delete $ServiceName | Out-Null
    }
    Start-Sleep -Seconds 1
    Write-Host "Служба $ServiceName удалена." -ForegroundColor Green
}

# Удаляем правила брандмауэра, созданные установщиком (для любого порта).
try {
    Get-NetFirewallRule -DisplayName 'Exam Timer (TCP *' -ErrorAction SilentlyContinue |
        Remove-NetFirewallRule -ErrorAction SilentlyContinue
} catch { }

$envPath = Join-Path $AppDir '.env'
if (Test-Path -LiteralPath $envPath) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    foreach ($line in [System.IO.File]::ReadAllLines($envPath)) {
        if ($line -match '^\s*PORT\s*=\s*(\d+)\s*$') {
            $port = $Matches[1]
            & netsh advfirewall firewall delete rule "name=Exam Timer (TCP $port)" 2>$null | Out-Null
        }
    }
    $ErrorActionPreference = $prevEap
}

Write-Host 'Файлы приложения, .env, логи и папка server-data сохранены.'
