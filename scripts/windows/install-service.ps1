#Requires -Version 5.0
<#
    Установка приложения «Экзамен — бланки и таймер» как службы Windows.
    Использует встроенные Node.js/npm из архива и NSSM (service\nssm.exe).
    По умолчанию: порт 89, путь /exam, служба ExamTimer, автозапуск, реальный IP клиента.
#>
[CmdletBinding()]
param(
    [int]$Port = 89,
    [string]$BasePath = '/exam',
    [string]$ServiceName = 'ExamTimer',
    [string]$AdminPassword = '',
    [switch]$SkipFirewall
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$AppDir = $PSScriptRoot
$NodeExe = Join-Path $AppDir 'node\node.exe'
$NssmExe = Join-Path $AppDir 'service\nssm.exe'

if ($AppDir.ToLowerInvariant() -like '*\inetpub\wwwroot\*') {
    Write-Host 'ВНИМАНИЕ: приложение находится внутри C:\inetpub\wwwroot — файлы .env и server-data могут быть доступны через IIS по HTTP!' -ForegroundColor Yellow
    Write-Host 'Рекомендуется перенести папку в C:\apps\exam (вне wwwroot) и запустить установщик заново.' -ForegroundColor Yellow
    Write-Host ''
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Требуются права администратора. Запустите install-service.cmd от имени администратора.' -ForegroundColor Red
    exit 1
}

if (-not (Test-Path -LiteralPath $NodeExe)) { throw "Не найден встроенный Node.js: $NodeExe" }
if (-not (Test-Path -LiteralPath $NssmExe)) { throw "Не найден service\nssm.exe" }
if ($Port -lt 1 -or $Port -gt 65535) { throw "Некорректный порт: $Port" }
if ($ServiceName -notmatch '^[A-Za-z0-9_.-]+$') { throw "Некорректное имя службы: $ServiceName (допустимы латиница, цифры, . _ -)" }

$BasePath = ("$BasePath").Trim()
if ($BasePath -and $BasePath -ne '/') {
    if (-not $BasePath.StartsWith('/')) { $BasePath = "/$BasePath" }
    $BasePath = $BasePath.TrimEnd('/')
    if ($BasePath -notmatch '^/[A-Za-z0-9._~-]+(/[A-Za-z0-9._~-]+)*$') {
        throw "Некорректный BasePath: $BasePath (пример: /exam)"
    }
} else {
    $BasePath = ''
}

function New-RandomString {
    param([int]$Length = 20)
    $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
    $bytes = New-Object byte[] ($Length * 2)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $sb = New-Object System.Text.StringBuilder
    foreach ($b in $bytes) {
        if ($sb.Length -ge $Length) { break }
        [void]$sb.Append($chars[$b % $chars.Length])
    }
    return $sb.ToString()
}

$envPath = Join-Path $AppDir '.env'
$envLines = @()
if (Test-Path -LiteralPath $envPath) {
    $envLines = @([System.IO.File]::ReadAllLines($envPath))
}

function Get-EnvValue {
    param([string[]]$Lines, [string]$Key)
    $pattern = "^\s*$([regex]::Escape($Key))\s*=\s*(.*)$"
    foreach ($line in $Lines) {
        if ($line -match $pattern) { return $Matches[1].Trim() }
    }
    return $null
}

function Set-EnvValue {
    param([string[]]$Lines, [string]$Key, [string]$Value)
    $pattern = "^\s*$([regex]::Escape($Key))\s*="
    $out = New-Object System.Collections.ArrayList
    $found = $false
    foreach ($line in $Lines) {
        if ($line -match $pattern) {
            if (-not $found) {
                [void]$out.Add("$Key=$Value")
                $found = $true
            }
        } else {
            [void]$out.Add($line)
        }
    }
    if (-not $found) { [void]$out.Add("$Key=$Value") }
    return @($out.ToArray())
}

$existingPassword = Get-EnvValue -Lines $envLines -Key 'ADMIN_PASSWORD'
$generatedPassword = $false
if ($AdminPassword) {
    $adminPass = $AdminPassword
} elseif ($existingPassword -and $existingPassword -ne 'exam-admin') {
    $adminPass = $existingPassword
} else {
    $adminPass = New-RandomString -Length 16
    $generatedPassword = $true
}

$sessionSecret = Get-EnvValue -Lines $envLines -Key 'SESSION_SECRET'
if (-not $sessionSecret) { $sessionSecret = New-RandomString -Length 48 }

$envLines = Set-EnvValue -Lines $envLines -Key 'PORT' -Value "$Port"
$envLines = Set-EnvValue -Lines $envLines -Key 'HOST' -Value '0.0.0.0'
$envLines = Set-EnvValue -Lines $envLines -Key 'BASE_PATH' -Value $BasePath
$envLines = Set-EnvValue -Lines $envLines -Key 'TRUST_PROXY' -Value '0'
$envLines = Set-EnvValue -Lines $envLines -Key 'ADMIN_PASSWORD' -Value $adminPass
$envLines = Set-EnvValue -Lines $envLines -Key 'SESSION_SECRET' -Value $sessionSecret
$envText = (($envLines -join "`r`n").TrimEnd()) + "`r`n"
[System.IO.File]::WriteAllText($envPath, $envText, (New-Object System.Text.UTF8Encoding($false)))

$logsDir = Join-Path $AppDir 'logs'
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
$outLog = Join-Path $logsDir 'service.out.log'
$errLog = Join-Path $logsDir 'service.err.log'
New-Item -ItemType File -Force -Path $outLog | Out-Null
New-Item -ItemType File -Force -Path $errLog | Out-Null

function Get-PortListenerInfo {
    param([int]$P)
    try {
        $conn = Get-NetTCPConnection -LocalPort $P -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($conn) {
            $procName = 'неизвестный процесс'
            try { $procName = (Get-Process -Id $conn.OwningProcess -ErrorAction Stop).ProcessName } catch { }
            return "PID $($conn.OwningProcess) ($procName)"
        }
    } catch { }
    return $null
}

$existingService = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existingService) {
    Write-Host "Служба $ServiceName уже установлена — переустанавливаю..."
    if ($existingService.Status -ne 'Stopped') {
        & $NssmExe stop $ServiceName 2>$null | Out-Null
        Start-Sleep -Seconds 2
    }
    & $NssmExe remove $ServiceName confirm 2>$null | Out-Null
    Start-Sleep -Seconds 1
}

for ($i = 0; $i -lt 10; $i++) {
    $portOwner = Get-PortListenerInfo -P $Port
    if (-not $portOwner) { break }
    Start-Sleep -Milliseconds 300
}
if ($portOwner) {
    throw "Порт $Port уже занят: $portOwner. Остановите этот процесс (например, ранее запущенный вручную start.cmd) и повторите установку."
}

function Invoke-Nssm {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$NssmArgs)
    & $NssmExe @NssmArgs | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "nssm $($NssmArgs -join ' ') завершился с кодом $LASTEXITCODE"
    }
}

Invoke-Nssm install $ServiceName $NodeExe
Invoke-Nssm set $ServiceName AppParameters '--env-file-if-exists=.env scripts/start.mjs'
Invoke-Nssm set $ServiceName AppDirectory $AppDir
$nodeDir = Split-Path -Parent $NodeExe
Invoke-Nssm set $ServiceName AppEnvironmentExtra "PATH=$nodeDir;$env:PATH"
Invoke-Nssm set $ServiceName DisplayName 'Exam Timer — бланки и таймер'
Invoke-Nssm set $ServiceName Description 'Сервер приложения «Экзамен — бланки и таймер» (бланки, таймер, мониторинг)'
Invoke-Nssm set $ServiceName Start SERVICE_AUTO_START
Invoke-Nssm set $ServiceName AppStdout $outLog
Invoke-Nssm set $ServiceName AppStderr $errLog
Invoke-Nssm set $ServiceName AppRotateFiles 1
Invoke-Nssm set $ServiceName AppRotateOnline 1
Invoke-Nssm set $ServiceName AppRotateBytes 5242880
Invoke-Nssm set $ServiceName AppExit Default Restart
Invoke-Nssm set $ServiceName AppRestartDelay 3000

Write-Host "Запуск службы $ServiceName..."
& $NssmExe start $ServiceName | Out-Null
$startCode = $LASTEXITCODE
if ($startCode -ne 0) {
    Write-Host "nssm start вернул код $startCode — проверяю журналы приложения..." -ForegroundColor Yellow
}

$healthUrl = "http://127.0.0.1:$Port$BasePath/api/state"
$ready = $false
for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri $healthUrl -TimeoutSec 2
        if ($resp.StatusCode -eq 200) { $ready = $true; break }
    } catch { }
    $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if (-not $svc -or $svc.Status -eq 'Stopped' -or $svc.Status -eq 'Paused') { break }
}

if (-not $ready) {
    $svcNow = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    Write-Host "Служба не ответила на $healthUrl." -ForegroundColor Red
    if ($svcNow) { Write-Host "  Текущий статус службы: $($svcNow.Status)" }
    foreach ($pair in @(@('service.err.log', $errLog), @('service.out.log', $outLog))) {
        Write-Host "Последние строки logs\$($pair[0]):" -ForegroundColor Yellow
        if (Test-Path -LiteralPath $pair[1]) {
            $content = @(Get-Content -LiteralPath $pair[1] -Tail 25 -ErrorAction SilentlyContinue)
            if ($content.Count -eq 0) { Write-Host '  (файл пуст)' } else { $content | ForEach-Object { Write-Host "  $_" } }
        } else {
            Write-Host '  (файла нет)'
        }
    }
    Write-Host "Подсказка: проверьте, что порт $Port свободен, и попробуйте запустить сервер вручную:" -ForegroundColor Yellow
    Write-Host "  cd /d `"$AppDir`""
    Write-Host '  node\node.exe --env-file-if-exists=.env scripts\start.mjs'
    throw 'Не удалось запустить службу. Исправьте причину из журнала выше и повторите install-service.cmd.'
}

$ruleName = "Exam Timer (TCP $Port)"
if (-not $SkipFirewall) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    & netsh advfirewall firewall delete rule "name=$ruleName" 2>$null | Out-Null
    & netsh advfirewall firewall add rule "name=$ruleName" dir=in action=allow protocol=TCP "localport=$Port" | Out-Null
    $fwExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    if ($fwExit -ne 0) {
        Write-Host "Не удалось автоматически открыть порт $Port в брандмауэре — добавьте правило вручную." -ForegroundColor Yellow
    }
}

Write-Host ''
Write-Host 'Служба установлена и запущена.' -ForegroundColor Green
Write-Host "  Служба:       $ServiceName (автозапуск при старте Windows)"
Write-Host "  Адрес:        http://$($env:COMPUTERNAME):$Port$BasePath/"
Write-Host "  Проверка:     $healthUrl"
Write-Host "  Логи:         $logsDir"
Write-Host "  Настройки:    $envPath"
Write-Host "  Данные:       $(Join-Path $AppDir 'server-data')"
if ($generatedPassword) {
    Write-Host "  Пароль админа: $adminPass" -ForegroundColor Yellow
    Write-Host '  (пароль сгенерирован и сохранён в .env; можно изменить и перезапустить службу)'
} else {
    Write-Host '  Пароль админа: сохранён в .env'
}
if (-not $SkipFirewall) {
    Write-Host "  Брандмауэр:   входящее правило для TCP $Port добавлено"
}
Write-Host ''
Write-Host 'Управление: Restart-Service ExamTimer, Stop-Service ExamTimer, Get-Service ExamTimer'
