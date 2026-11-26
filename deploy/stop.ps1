# 停止应用台：先停 nginx，再停 Node 服务
# 用法：powershell -ExecutionPolicy Bypass -File deploy\stop.ps1
#      加 -KeepNode 只停 nginx，Node 留着

param([switch]$KeepNode)

$ErrorActionPreference = 'Continue'
$nginxPrefix = Join-Path (Split-Path -Parent $PSScriptRoot) 'deploy\nginx'
$nginxExe = Join-Path $nginxPrefix 'nginx.exe'
$appPort = 5273
$webPort = 18475

function Get-PortPid([int]$port) {
    (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
        Select-Object -First 1).OwningProcess
}

# 1) nginx：先请它自己退出，退不掉再按端口找进程杀
$wasRunning = [bool](Get-PortPid $webPort)
if ($wasRunning -and (Test-Path $nginxExe)) {
    & $nginxExe -p "$nginxPrefix\" -c 'conf\nginx.conf' -s quit 2>$null
    Start-Sleep -Seconds 2
}
$webPid = Get-PortPid $webPort
if ($webPid) {
    Stop-Process -Id $webPid -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
}
if ($wasRunning) {
    Write-Host "[已停] nginx（端口 $webPort）" -ForegroundColor DarkGray
} else {
    Write-Host "[跳过] nginx 没在跑" -ForegroundColor DarkGray
}

# 2) Node
if ($KeepNode) {
    Write-Host "[保留] Node 服务（-KeepNode）" -ForegroundColor DarkGray
} else {
    $appPid = Get-PortPid $appPort
    if ($appPid) {
        Stop-Process -Id $appPid -Force -ErrorAction SilentlyContinue
        Write-Host "[已停] Node 服务（端口 $appPort）" -ForegroundColor DarkGray
    } else {
        Write-Host "[跳过] Node 服务没在跑" -ForegroundColor DarkGray
    }
}
