# 应用台（AppDeck）

一个本机跑的小站点，把自用的小工具收在一起：主页是一排入口，点进去就是各个子 APP。
目前有三个：**拟合看板**（历史走势 + 自定义核函数拟合）、**自选**（常看的股票指数，一页看完当天涨跌）、**趋势检验**（趋势指标与走势同轴对比，附信号检验）。

外观是深色「仪表」风：近黑底 + 淡方格 + 青色高亮，数字用等宽字体，拟合曲线用琥珀色。
三个候选方向（深空仪表 / 白昼蓝图 / 玻璃驾驶舱）的初稿留在 `design-demos/`，最后选的是第一种。

## 跑起来

平时用 nginx 这一套（推荐，端口固定、带压缩和限速）：

```powershell
cd C:\Users\Administrator\MyWorkSpace\MyOwn\Apps\RegressionBoard
powershell -ExecutionPolicy Bypass -File deploy\start.ps1     # 启动 Node + nginx
powershell -ExecutionPolicy Bypass -File deploy\stop.ps1      # 停止
```

- 主页：<http://127.0.0.1:18475/>
- 拟合看板：<http://127.0.0.1:18475/apps/regression-board/>

nginx 只监听本机回环地址，局域网和公网都连不上；要外网访问用内网穿透映射 `18475` 这一个端口。
细节（端口、日志、加固项、改端口）见 [deploy/SECURITY.md](deploy/SECURITY.md)。

想跳过 nginx 直接跑 Node 也行：

```powershell
npm start          # 等价于 node server.mjs，默认 http://127.0.0.1:5273
```

想换端口就先设环境变量 `PORT`，再 `npm start`。

## 目录长什么样

```
RegressionBoard/
├─ server.mjs            站点服务：主页 + 各子 APP 页面 + 接口
├─ lib/
│  ├─ apps.mjs           APP 目录（主页卡片就从这里生成）
│  ├─ quotes.mjs         行情拉取（拟合看板用）
│  ├─ symbols.mjs        代码/名称解析（拟合看板用）
│  └─ presetStore.mjs    存档读写（拟合看板用）
├─ site/                 主页
│  ├─ index.html         模板，里面的 {{APP_CARDS}} 会被换成卡片
│  ├─ site.css
│  └─ assets/            站级共享静态资源（echarts）
├─ apps/                 所有子 APP，一个目录一个
│  ├─ regression-board/  拟合看板（用法见它自己的 README）
│  ├─ watchlist/         自选：分时缩略图 + 分时/日/周/月 K 线
│  └─ trend-lab/         趋势检验：多指标同轴对比 + 信号命中率
├─ deploy/               部署
│  ├─ start.ps1 / stop.ps1 / status.ps1
│  ├─ SECURITY.md        nginx 端口、加固项、外网访问说明
│  └─ nginx/             独立的 nginx 1.30.7（配置在 conf/nginx.conf）
├─ design-demos/         三套外观初稿（选中的是第一套「深空仪表」）
├─ test/                 自检
├─ data/
│  ├─ presets.json       拟合看板的存档（个人数据，不进版本库）
│  └─ watchlist.json     自选列表（个人数据，不进版本库）
└─ docs/                 界面截图
```

## 以后加一个新 APP

只要三步：

1. 在 `apps/` 下建一个目录，名字用英文小写、数字和短横线，比如 `apps/unit-convert/`，里面放 `index.html` 和它自己的 js/css。
   页面里的资源路径要写**相对路径**（`css/x.css`、`js/x.js`），不要写 `/css/x.css`，否则会跑到站点根目录找不到。
2. 打开 `lib/apps.mjs`，往 `APPS` 数组里加一条：

   ```js
   {
     id: 'unit-convert',        // 必须和目录名一模一样
     name: '单位换算',
     tagline: '长度、重量、温度随手换',   // 卡片上的一句话
     desc: '想写长一点就写在这里，可以留空。',
     tags: ['换算', '离线'],
     mark: '换',                // 卡片左边方块里的字
     accent: '#0f766e',         // 这个 APP 的主色
     status: 'ready',           // 还在做就写 'building'，卡片上会挂「在做了」
   }
   ```

3. 刷新主页，卡片就出来了，点进去就是 `/apps/unit-convert/`。

想改站点名字或那句副标题，改 `lib/apps.mjs` 顶部的 `SITE` 就行，主页会跟着变。
APP 多了以后列表会自动往下排，不用改排版。

## 接口

站点级的通用接口：

| 地址 | 作用 |
| --- | --- |
| `GET /api/health` | 服务是否活着，顺带报当前有几个 APP |
| `GET /api/apps` | APP 列表（JSON，给以后可能做的搜索/收藏用） |

拟合看板自己的接口：

| 地址 | 作用 |
| --- | --- |
| `GET /api/kline?symbol=…&period=day` | 取历史K线 |
| `GET /api/suggest?q=…` | 代码/名称候选 |
| `GET /api/presets` | 存档列表 |
| `POST /api/presets` | 新建或更新一条存档 |
| `DELETE /api/presets/<id>` | 删除一条存档 |

以后某个 APP 要加自己的接口，就在 `server.mjs` 的 `createServer` 里加一条 `if (pathname === '/api/xxx')`，按 APP 名分一下前缀（比如 `/api/unit-convert/...`）就行。

## 自检

```powershell
npm test           # node --test，55 项：站点目录、主页渲染、路径安全、拟合引擎、区间、坐标轴、缩放、存档
```

## 已知取舍

- 没有登录、没有多用户，只监听本机，适合一个人用。
- 子 APP 都是纯静态页面 + 站点接口，没有构建步骤；改完文件刷新页面就能看到。
- `data/presets.json` 是拟合看板的数据，`.gitignore` 里已经排除，不会被误提交。
