# 启动应用台：先确保 Node 服务在跑，再起 nginx 反向代理
# 用法：powershell -ExecutionPolicy Bypass -File deploy\start.ps1

$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $PSScriptRoot
$nginxPrefix = Join-Path $app 'deploy\nginx'
$nginxExe = Join-Path $nginxPrefix 'nginx.exe'
$appPort = 5273
$webPort = 18475

function Test-Port([int]$port) {
    $null -ne (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}

# 1) Node 服务（页面和接口都由它出）
if (Test-Port $appPort) {
    Write-Host "[跳过] 应用端口 $appPort 已在监听" -ForegroundColor DarkGray
} else {
    $logDir = Join-Path $app 'deploy\logs'
    if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
    # 用 cmd 起独立进程：PowerShell 的 Start-Process 遇到大小写重复的环境变量
    # （NO_PROXY / no_proxy）会报错，这里绕开它。
    $log = Join-Path $logDir 'node.log'
    $cmdLine = 'cd /d "' + $app + '" && node server.mjs >> "' + $log + '" 2>&1'
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'cmd.exe'
    $psi.Arguments = '/c ' + $cmdLine
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    [System.Diagnostics.Process]::Start($psi) | Out-Null
    Start-Sleep -Seconds 3
    if (-not (Test-Port $appPort)) { throw "Node 服务没起来，看看 $log" }
    Write-Host "[启动] 应用服务 127.0.0.1:$appPort" -ForegroundColor Green
}

# 2) nginx
if (Test-Port $webPort) {
    Write-Host "[跳过] nginx 端口 $webPort 已在监听" -ForegroundColor DarkGray
} else {
    if (-not (Test-Path $nginxExe)) { throw "找不到 nginx：$nginxExe" }
    # nginx 是控制台程序，用 Start-Process -WindowStyle Hidden 起不来（没有控制台就退出），
    # 这里用 ProcessStartInfo + CreateNoWindow。
    $prefixArg = ($nginxPrefix -replace '\\', '/') + '/'
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $nginxExe
    $psi.Arguments = '-p "' + $prefixArg + '" -c conf/nginx.conf'
    $psi.WorkingDirectory = $nginxPrefix
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    [System.Diagnostics.Process]::Start($psi) | Out-Null
    Start-Sleep -Seconds 3
    if (-not (Test-Port $webPort)) { throw "nginx 没起来，看看 deploy\nginx\logs\error.log" }
    Write-Host "[启动] nginx 127.0.0.1:$webPort" -ForegroundColor Green
}

# 3) 自检
$ok = $false
try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$webPort/_nginx_health" -UseBasicParsing -TimeoutSec 5
    $ok = $r.StatusCode -eq 200
} catch { }

Write-Host ''
if ($ok) {
    Write-Host "已就绪：http://127.0.0.1:$webPort" -ForegroundColor Cyan
    Write-Host "只监听回环地址，局域网和公网都连不进来；要外网访问请用内网穿透映射 $webPort 这一个端口。"
} else {
    Write-Warning "nginx 健康检查失败，请查看 deploy\nginx\logs\error.log"
}
