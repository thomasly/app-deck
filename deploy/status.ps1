# 看应用台现在的状态：端口、进程、HTTP 是否正常
# 用法：powershell -ExecutionPolicy Bypass -File deploy\status.ps1

$ErrorActionPreference = 'Continue'
$appPort = 5273
$webPort = 18475

function Get-PortInfo([int]$port) {
    $c = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $c) { return $null }
    $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    [pscustomobject]@{ Address = $c.LocalAddress; Port = $port; Process = $p.ProcessName; Pid = $c.OwningProcess }
}

Write-Host '--- 端口 ---'
foreach ($port in @($appPort, $webPort)) {
    $info = Get-PortInfo $port
    if ($info) {
        "{0}:{1}  {2}(pid {3})" -f $info.Address, $info.Port, $info.Process, $info.Pid
    } else {
        "{0}  没在监听" -f $port
    }
}

Write-Host ''
Write-Host '--- HTTP ---'
function Probe([string]$url) {
    try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 8
        "{0}  {1}  {2} 字节" -f $r.StatusCode, $url, $r.RawContentLength
    } catch {
        "失败  $url  $($_.Exception.Message)"
    }
}
Probe "http://127.0.0.1:$webPort/_nginx_health"
Probe "http://127.0.0.1:$webPort/"
Probe "http://127.0.0.1:$webPort/apps/regression-board/"
Probe "http://127.0.0.1:$webPort/api/health"

Write-Host ''
Write-Host '--- 局域网是否可达（应该连不上）---'
$lan = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
    Select-Object -First 1 -ExpandProperty IPAddress
if ($lan) {
    try {
        Invoke-WebRequest -Uri "http://${lan}:$webPort/" -UseBasicParsing -TimeoutSec 3 | Out-Null
        Write-Host "警号：$lan`:$webPort 能连上，说明监听地址不是回环" -ForegroundColor Yellow
    } catch {
        Write-Host "好：$lan`:$webPort 连不上（只监听 127.0.0.1）"
    }
} else {
    Write-Host '没有局域网地址，跳过'
}
