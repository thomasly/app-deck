# 部署与安全说明

站点用 nginx 转在本机的一个不常用端口上，Node 服务只被 nginx 从本机访问。

## 端口与地址

| 东西 | 地址 | 谁能连 |
| --- | --- | --- |
| nginx（对外入口） | `http://127.0.0.1:18475` | 只有本机 |
| Node 服务（页面和接口的真正来源） | `http://127.0.0.1:5273` | 只有本机 |

`18473` 和 `18474` 已经被另外两个站点占用，这里顺延到 `18475`。

nginx 只写了 `listen 127.0.0.1:18475`，没有写 `0.0.0.0`，所以局域网和公网都连不上，不需要额外加防火墙规则。
要让外面访问，用内网穿透把 **18475 这一个端口** 映射出去，别在防火墙或路由器上直接开端口。

## 日常操作

```powershell
cd C:\Users\Administrator\MyWorkSpace\MyOwn\Apps\RegressionBoard

powershell -ExecutionPolicy Bypass -File deploy\start.ps1    # 启动 Node + nginx
powershell -ExecutionPolicy Bypass -File deploy\stop.ps1     # 两个都停
powershell -ExecutionPolicy Bypass -File deploy\stop.ps1 -KeepNode   # 只停 nginx
powershell -ExecutionPolicy Bypass -File deploy\status.ps1   # 看端口、进程、HTTP 是否正常
```

日志：

- nginx：`deploy/nginx/logs/access.log`、`deploy/nginx/logs/error.log`
- Node：`deploy/logs/node.log`

改端口：编辑 `deploy/nginx/conf/nginx.conf` 里的 `listen 127.0.0.1:18475;`，同时改 `deploy/start.ps1`、`stop.ps1`、`status.ps1` 里的 `$webPort`，然后 `stop.ps1` + `start.ps1`。

## nginx 这边做了什么

- **只监听回环地址**，`server_tokens off`，响应里不带版本号。
- **反向代理**到 `127.0.0.1:5273`，页面、接口都从这一个口出，只暴露一个端口。
- **压缩**：html/css/js/JSON 都开 gzip，echarts 那 1MB 压缩后约 250KB。
- **限速**：单 IP 30 请求/秒（突发 60）、单 IP 20 个并发连接、单连接 3MB/s。
- **请求体上限 320KB**：只有保存存档会用到（Node 端自己还卡 256KB）。
- **安全响应头**：`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`、`CSP`、`X-Robots-Tag: noindex`。
- **点文件不转发**：`/.` 开头的路径和 `*.bak|old|swp|sql|db` 直接 404。
- 响应大文件（echarts）留在内存里转发，不写 `temp/proxy_temp` 临时文件。

### 关于 CSP 里的 `'unsafe-eval'`

拟合看板要把你写的表达式（`a + b*x + c*x^2` 这种）编译成函数来算，用的是 `new Function`，
所以 `script-src` 必须放行 `'unsafe-eval'`。

这不会让「网页里注入的 HTML」变成可执行脚本：`script-src` 没有 `'unsafe-inline'`，
注入进来的 `<script>` 和 `onclick=` 都不会执行。风险仅限于本站自己的脚本被改坏时可能被放大，
而本站的脚本只有你自己改。

## 外网访问（可选）

按你以前的用法，用内网穿透映射 `127.0.0.1:18475` 即可，比如 natfrp / frpc 的 TCP 隧道：

- 本地地址：`127.0.0.1`
- 本地端口：`18475`
- 远端：随便一个隧道端口

映射出去以后，公网只能看到这个网站，看不到 DSH（3080）、远程桌面、SSH 这些。

## 自检

```powershell
npm test                                  # 55 项
powershell -ExecutionPolicy Bypass -File deploy\status.ps1
```

`status.ps1` 还会顺手试一下 `192.168.x.x:18475`，连不上才说明只绑了回环地址。
