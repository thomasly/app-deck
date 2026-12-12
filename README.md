# 应用台 AppDeck

一组给个人用的金融小工具，放在同一个站点下：主页是入口，点进去就是各个子 APP。
后端只有 Node 自带的 `http` 模块，前端是原生 ES modules + ECharts，**没有构建步骤、没有依赖安装、没有数据库**，改完文件刷新页面就生效。

四个子 APP：

| APP | 做什么 |
| --- | --- |
| **拟合看板** | 取股票/指数/ETF 的历史 K 线，用自己写的函数（如 `a + b*x + c*x^2`、`a + b*exp(-((x-mu)/s)^2)`）拟合走势，支持自定义拟合区间、窗口微调、坐标轴锁定、方案存档 |
| **自选** | 常看的标的一页看完：当日分时缩略图 + 涨跌幅，点进去看分时 / 日线 / 周线 / 月线，卡片可拖动排序 |
| **趋势检验** | 把趋势指标（均线、EMA、布林带、唐奇安、MACD、RSI、ADX、OBV、ATR、成交量）与走势放在同一时间轴上对比，并统计每个指标历史信号的命中率与后续涨跌 |
| **股债对照** | 中国与美国各一对「股票价格 vs 债券价格」：主图 + 股债比 + 10 年期收益率 + 滚动相关性；美国债券用收益率还原到 1990 年，和标普500 同一天起，数据每天自动更新 |

![应用台主页](docs/应用台-深空主题-主页.png)

## 快速开始

需要 Node.js 20 以上，不需要安装任何 npm 依赖。

```bash
git clone https://github.com/thomasly/app-deck.git
cd app-deck
npm start          # 等价于 node server.mjs
```

打开 <http://127.0.0.1:5273>。默认只监听本机 `127.0.0.1`，外部访问不到。

想换端口先设环境变量：`PORT=8080 HOST=0.0.0.0 npm start`（Windows PowerShell 用 `$env:PORT=8080`）。

> 行情数据来自东方财富的公开接口，由本机服务转发，需要联网。上游改版或限流时可能取不到数据。

## 四个 APP 的样子

**拟合看板** —— 上方 K 线，下方写核函数，拟合曲线直接叠在走势上；拟合区间、窗口、坐标轴都能调，算好的方案可以起名存下来。

![拟合看板](docs/界面-存档载入.png)

**自选** —— 一页卡片，每张一条当日分时缩略图和涨跌幅；拖动卡片可以排序。

![自选](docs/自选-列表.png)

**趋势检验** —— 上方走势，下方按需加指标，X 轴共用；底部是每个指标的历史信号成绩（命中率、后续 20 根平均涨跌）。ADX 支持「固定阈值」和「相对基线」两种判定口径，可以同图对比。

![趋势检验](docs/趋势检验-ADX两种口径.png)

## 目录结构

```
app-deck/
├─ server.mjs            站点服务：主页渲染 + 子 APP 静态文件 + 行情/存档/自选接口
├─ lib/
│  ├─ apps.mjs           APP 目录（主页卡片、/api/apps 都从这里生成）
│  ├─ quotes.mjs         东方财富 K 线与分时拉取、归一化、缓存
│  ├─ bondstock.mjs      股债对照：多源抓取、合成美债指数、增量合并与落盘
│  ├─ symbols.mjs        代码/名称解析、候选筛选
│  ├─ presetStore.mjs    拟合方案存档的读写
│  └─ watchStore.mjs     自选列表的读写与排序
├─ site/                 主页与站级共享资源
│  ├─ index.html         模板（{{APP_CARDS}} 由服务端替换）
│  ├─ site.css
│  └─ assets/echarts.min.js
├─ apps/                 子 APP，一个目录一个
│  ├─ regression-board/  拟合看板
│  ├─ watchlist/         自选
│  ├─ trend-lab/         趋势检验
│  └─ bond-stock/        股债对照
├─ test/                 node:test 自检
├─ deploy/               nginx 反向代理与启停脚本（可选）
└─ docs/                 界面截图
```

## 加一个新 APP

1. 在 `apps/` 下建目录（英文小写 + 短横线），放 `index.html` 和它自己的 css/js，页面里的资源用相对路径。
2. 在 `lib/apps.mjs` 的 `APPS` 里加一条：

```js
{
  id: 'unit-convert',        // 必须和目录名一致
  name: '单位换算',
  tagline: '长度、重量、温度随手换',
  desc: '想写长一点就写在这里，可以留空。',
  tags: ['换算', '离线'],
  mark: '换',                // 卡片左侧方块里的字
  accent: '#0f766e',         // 这个 APP 的主色
  status: 'ready',           // 还在做就写 'building'
}
```

3. 刷新主页，卡片自动出现，地址是 `/apps/unit-convert/`。

站点名字和副标题改 `lib/apps.mjs` 顶部的 `SITE` 即可。

## 接口

| 地址 | 作用 |
| --- | --- |
| `GET /api/kline?period=day\|week\|month&adjust=qfq\|hfq\|none` | 历史 K 线（可传 `symbol` 或 `secid`） |
| `GET /api/trends?secid=…` | 当日分时（241 个点） |
| `GET /api/suggest?q=…` | 代码/名称候选 |
| `GET /api/presets` · `POST /api/presets` · `DELETE /api/presets/<id>` | 拟合方案存档 |
| `GET /api/watchlist` · `POST /api/watchlist` · `PUT /api/watchlist/order` · `DELETE /api/watchlist/<secid>` | 自选列表与排序 |
| `GET /api/bondstock` · `POST /api/bondstock/refresh` | 股债对照的序列数据（含 `generatedAt` / `stale` / `refreshing`）与手动刷新 |
| `GET /api/apps` · `GET /api/health` | 站点级信息 |

## 数据与口径

- 行情来自东方财富公开接口，只做转发与缓存（K 线 5 分钟、分时 60 秒），不落库。
- 拟合看板默认对沪深京标的用后复权；自选与趋势检验用不复权，保证图上最新价和现价一致。
- 指标都是对收盘价/最高最低价/成交量的再加工，天然滞后；「信号检验」统计的是信号出现后固定 20 根的表现，没有计入手续费、滑点与止损。
- 股债对照的行情存成 `data/bondstock.json`：服务启动时读一次，超过 12 小时就在后台补一轮，之后每 3 小时兜底检查；没人开页面也会更新，页面打开时若发现过期同样会触发。增量刷新只补最近 45 天的行情。
- 2002 年以前没有能免费拿到价格的美国国债 ETF，这一段用美国财政部每日 10 年期收益率还原成「恒定 10 年久期的全收益指数」；2002-07 起与真实 ETF 对照，日收益相关系数 0.96，长期年化比 IEF 高约 0.8 个百分点（久期 10 年 vs 7.5 年）。
- 本项目只是个人分析工具，**不构成任何投资建议**。

## 部署（可选）

仓库自带一份独立的 nginx 配置，把站点反向代理到 `127.0.0.1:18475`，只监听回环地址：

```powershell
powershell -ExecutionPolicy Bypass -File deploy\start.ps1    # 启动 Node + nginx
powershell -ExecutionPolicy Bypass -File deploy\status.ps1   # 看状态
powershell -ExecutionPolicy Bypass -File deploy\stop.ps1     # 停止
```

细节（端口、限速、安全头、内网穿透）见 [deploy/SECURITY.md](deploy/SECURITY.md)。

## 自检

```bash
npm test        # node --test，103 项：拟合引擎、日期区间、坐标轴、缩放、存档、自选排序、指标算法、站点路由、股债数据层
```

## 已知限制

- 只有单用户视角，没有登录、没有多账户。
- 指标的参数目前是常用默认值（20/60、12/26/9、14 等），暂不支持在界面上逐项调整。
- 自选的分时只取当天；港股、美股同样适用，涨跌配色统一按「涨红跌绿」。
- 移动端没有做触摸拖拽，卡片排序目前依赖鼠标或键盘（Alt + ← / →）。

## License

[MIT](LICENSE)

---

## English summary

AppDeck is a self-hosted collection of small finance tools served by a single dependency-free Node.js HTTP server, with vanilla ES-module front-ends and a locally vendored ECharts. It ships four apps: a regression board that fits a user-written formula to historical candles, a watchlist with intraday sparklines and multi-period charts, a trend lab that overlays trend indicators on the price axis and back-tests their historical signals, and a bond-vs-stock app that compares Chinese and US equity/bond price history (the US bond leg is reconstructed from Treasury yields back to 1990 and refreshed daily). Market data is proxied from Eastmoney's public endpoints. No build step, no database. Licensed under MIT.
