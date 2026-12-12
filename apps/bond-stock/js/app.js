(async function(){
"use strict";
let DATA = await loadData();

async function loadData(waitRound = 0){
  const res = await fetch("/api/bondstock", { cache: "no-store" });
  if (!res.ok) throw new Error("数据接口返回 " + res.status);
  const payload = await res.json();
  if (payload && payload.ok && payload.series) return payload;
  // 头一次打开时后台正在抓数据：等一会儿再看
  if (payload && payload.refreshing && waitRound < 18){
    const tip = document.getElementById("asof");
    if (tip) tip.textContent = "正在抓取历史行情（首次约需 30 秒）…";
    await new Promise((r) => setTimeout(r, 5000));
    return loadData(waitRound + 1);
  }
  throw new Error(payload && payload.error ? payload.error : "数据还没准备好，稍后再打开看看");
}
function fmtStamp(iso){
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
function renderAsOf(){
  document.getElementById("asof").textContent = "数据更新于 " + fmtStamp(DATA.generatedAt);
  const badge = document.getElementById("fresh");
  if (!badge) return;
  if (DATA.refreshing){ badge.textContent = "· 正在抓最新数据，抓完自动刷新"; badge.className = "fresh busy"; }
  else if (DATA.stale){ badge.textContent = "· 数据不是最新的"; badge.className = "fresh warn"; }
  else { badge.textContent = ""; badge.className = "fresh"; }
}
async function refreshNow(){
  const btn = document.getElementById("btnRefresh");
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "抓取中…";
  try {
    await fetch("/api/bondstock/refresh", { method: "POST" });
    for (let i = 0; i < 60; i++){
      await new Promise((r) => setTimeout(r, 3000));
      const next = await loadData();
      if (next.generatedAt && next.generatedAt !== DATA.generatedAt){ location.reload(); return; }
      DATA = next; renderAsOf();
      if (!next.refreshing) break;
    }
    toast("没抓到新数据，过一会儿再试");
  } catch (err){
    toast("刷新失败：" + err.message);
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
}
const DAY = 86400000;

/* ---------------- 数据整理 ---------------- */
const SER = {};
for (const [k, s] of Object.entries(DATA.series)) {
  const ts = new Array(s.points.length), v = new Array(s.points.length);
  for (let i = 0; i < s.points.length; i++) {
    const d = s.points[i][0];
    ts[i] = Date.UTC(Math.floor(d / 10000), Math.floor(d / 100) % 100 - 1, d % 100);
    v[i] = s.points[i][1];
  }
  SER[k] = { name: s.name, unit: s.unit, src: s.source, ts: ts, v: v };
}
const COL = {
  cn_stock: "#b23b2c", cn_bond: "#2b6b64", us_stock: "#8c5a2b", us_bond: "#3f5c8a",
  y_cn: "#a8792c", y_us: "#4f5b8a"
};

const EVENTS = {
  cn: [
    ["2007-10-16", "A股见顶6124"], ["2008-09-15", "雷曼倒闭"], ["2013-06-20", "钱荒"],
    ["2015-06-12", "股灾"], ["2016-01-04", "熔断"], ["2018-03-22", "中美摩擦"],
    ["2020-02-03", "疫情冲击"], ["2022-11-14", "理财赎回潮"], ["2024-09-24", "政策组合拳"]
  ],
  us: [
    ["1994-11-15", "债市大屠杀"], ["1998-08-17", "LTCM"], ["2000-03-24", "科网泡沫顶"],
    ["2001-09-11", "911"], ["2003-06-13", "利率降至1%"], ["2007-08-09", "次贷危机"],
    ["2008-09-15", "雷曼倒闭"], ["2011-08-05", "美债降级"], ["2013-05-22", "缩减恐慌"],
    ["2015-12-16", "首次加息"], ["2018-12-24", "Q4回调"], ["2020-03-23", "无限QE"],
    ["2022-03-16", "加息周期启动"], ["2023-03-10", "硅谷银行"], ["2024-09-18", "降息50bp"]
  ]
};
function evMs(s){ const [y,m,d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); }

/* ---------------- 状态 ---------------- */
const st = {
  tab: "cn", x0: 0, x1: 0, log: true, invY: false, events: true, scaleAll: false,
  cnStock: "cn_stock", cnBond: "cn_bond", usStock: "us_stock", usBond: "us_bond_synth10"
};
let hoverTs = null, hoverPanel = null;

/* ---------------- 工具 ---------------- */
function lowerBound(a, x){ let lo = 0, hi = a.length; while (lo < hi){ const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function idxLE(a, x){ const i = lowerBound(a, x); return i > 0 ? i - 1 : (a[0] <= x ? 0 : -1); }
function fmtDate(ms){ const d = new Date(ms); return d.getUTCFullYear() + "-" + String(d.getUTCMonth()+1).padStart(2,"0") + "-" + String(d.getUTCDate()).padStart(2,"0"); }
function clamp(v, a, b){ return v < a ? a : v > b ? b : v; }

function pairsOf(cfg){
  // cfg: {stock, bond} 返回 [ts, ratio] 序列（债券前值填充）
  const a = SER[cfg.stock], b = SER[cfg.bond];
  if (!a || !b) return [];
  const out = [];
  let j = -1;
  for (let i = 0; i < a.ts.length; i++){
    const t = a.ts[i];
    while (j + 1 < b.ts.length && b.ts[j + 1] <= t) j++;
    if (j < 0) continue;
    out.push([t, a.v[i], b.v[j]]);
  }
  return out;
}

function rollingCorr(pairs, win){
  const n = pairs.length;
  if (n < win + 2) return [];
  const rx = new Array(n), ry = new Array(n);
  for (let i = 1; i < n; i++){
    rx[i] = Math.log(pairs[i][1] / pairs[i-1][1]);
    ry[i] = Math.log(pairs[i][2] / pairs[i-1][2]);
  }
  const px = new Float64Array(n+1), py = new Float64Array(n+1),
        pxx = new Float64Array(n+1), pyy = new Float64Array(n+1), pxy = new Float64Array(n+1);
  for (let i = 1; i < n; i++){
    px[i+1]  = px[i]  + rx[i];
    py[i+1]  = py[i]  + ry[i];
    pxx[i+1] = pxx[i] + rx[i]*rx[i];
    pyy[i+1] = pyy[i] + ry[i]*ry[i];
    pxy[i+1] = pxy[i] + rx[i]*ry[i];
  }
  const out = [];
  for (let i = win; i < n; i++){
    const s1 = win, a = px[i+1]-px[i+1-s1], b = py[i+1]-py[i+1-s1];
    const aa = pxx[i+1]-pxx[i+1-s1], bb = pyy[i+1]-pyy[i+1-s1], ab = pxy[i+1]-pxy[i+1-s1];
    const va = aa - a*a/s1, vb = bb - b*b/s1;
    if (va <= 0 || vb <= 0) continue;
    out.push([pairs[i][0], (ab - a*b/s1) / Math.sqrt(va*vb)]);
  }
  return out;
}

function slice(arr, x0, x1){
  const out = [];
  for (const p of arr){ if (p[0] >= x0 && p[0] <= x1) out.push(p); }
  return out;
}
function seriesIn(key, x0, x1){
  const s = SER[key]; if (!s) return [];
  const i0 = Math.max(0, lowerBound(s.ts, x0) - 1), out = [];
  for (let i = i0; i < s.ts.length && s.ts[i] <= x1; i++){
    if (s.ts[i] >= x0 - 3*DAY || i === i0) out.push([s.ts[i], s.v[i]]);
  }
  return out;
}
function baseVal(points){ return points.length ? points[0][1] : NaN; }
function normPoints(points){
  if (!points.length) return [];
  let b = points[0][1];
  for (let i = 0; i < points.length; i++){ if (points[i][0] >= st.x0){ b = points[i][1]; break; } }
  if (!isFinite(b) || b === 0) b = points[0][1];
  return points.map(p => [p[0], p[1] / b * 100]);
}

/* ---------------- 图表骨架 ---------------- */
const chartsEl = document.getElementById("charts");
const PANELS = [
  { id: "price", title: "价格走势", hint: "窗口首日 = 100", h: 340 },
  { id: "ratio", title: "股债比", hint: "股票 ÷ 债券，同样以首日为 100", h: 158 },
  { id: "yield", title: "10 年期国债收益率", hint: "%", h: 158 },
  { id: "corr", title: "滚动相关性", hint: "日涨跌幅的相关系数", h: 150 }
];
const PAD = { l: 58, r: 20, t: 16, b: 24 };

let layout = {};   // panelId -> {canvas, ctx, w, h, traces, kind}
let current = [];  // 当前面板 traces

function buildSkeleton(){
  chartsEl.innerHTML = "";
  for (const p of PANELS){
    const div = document.createElement("div");
    div.className = "panel"; div.dataset.panel = p.id;
    div.innerHTML =
      '<div class="ph"><h3>' + p.title + '</h3><span class="hint">' + p.hint + '</span>' +
      '<span class="lgwrap" style="margin-left:auto;display:flex;gap:12px;flex-wrap:wrap"></span></div>' +
      '<canvas></canvas>';
    chartsEl.appendChild(div);
    const cv = div.querySelector("canvas");
    cv.style.height = p.h + "px";
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", p.title + "（" + p.hint + "）");
    layout[p.id] = { el: div, cv: cv, h: p.h, legend: div.querySelector(".lgwrap") };
  }
}

function fitCanvas(o){
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = o.cv.clientWidth || o.el.clientWidth;
  o.w = w; o.dpr = dpr;
  o.cv.width = Math.round(w * dpr);
  o.cv.height = Math.round(o.h * dpr);
  o.ctx = o.cv.getContext("2d");
  o.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* ---------------- 坐标 ---------------- */
function niceTicks(min, max, target){
  if (!isFinite(min) || !isFinite(max)) return [];
  if (min === max){ min -= 1; max += 1; }
  const span = max - min;
  const raw = span / Math.max(2, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const mult = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  let step = 10 * mag;
  for (const m of mult){ if (norm <= m){ step = m * mag; break; } }
  const out = [];
  let v = Math.ceil(min / step - 1e-9) * step;
  for (; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10));
  return out;
}

function timeTicks(t0, t1, px){
  const span = t1 - t0;
  const want = Math.max(3, Math.min(8, Math.round(px / 120)));
  const cands = [
    { ms: DAY, fmt: "d" }, { ms: 7 * DAY, fmt: "m" },
    { ms: 30 * DAY, fmt: "m" }, { ms: 90 * DAY, fmt: "ym" },
    { ms: 183 * DAY, fmt: "ym" }, { ms: 365 * DAY, fmt: "y" },
    { ms: 730 * DAY, fmt: "y" }, { ms: 1826 * DAY, fmt: "y" }, { ms: 3653 * DAY, fmt: "y" }
  ];
  let pick = cands[cands.length - 1];
  for (const c of cands){ if (span / c.ms <= want){ pick = c; break; } }
  const ticks = [];
  const d = new Date(t0);
  if (pick.fmt === "y"){
    let y = d.getUTCFullYear();
    const stepY = span > 30 * 365 * DAY ? 10 : span > 12 * 365 * DAY ? 5 : span > 6 * 365 * DAY ? 2 : 1;
    y = Math.ceil(y / stepY) * stepY;
    for (let t = Date.UTC(y, 0, 1); t <= t1; t = Date.UTC(++y, 0, 1)) ticks.push({ t: t, s: String(y) });
  } else if (pick.fmt === "ym" || pick.fmt === "m"){
    let y = d.getUTCFullYear(), m = d.getUTCMonth();
    const stepM = span > 4 * 365 * DAY ? 6 : span > 2 * 365 * DAY ? 3 : 1;
    m = Math.ceil(m / stepM) * stepM;
    for (let t = Date.UTC(y, m, 1); t <= t1; t = Date.UTC(y, m += stepM, 1)){
      const t2 = new Date(t);
      const yy = t2.getUTCFullYear(), mm = t2.getUTCMonth() + 1;
      ticks.push({ t: t, s: stepM >= 3 ? yy + "-" + String(mm).padStart(2, "0") : (mm === 1 || mm === stepM*Math.ceil(1/stepM) && span > 365*DAY ? yy + "-" + String(mm).padStart(2,"0") : String(mm) + "月") });
    }
  } else {
    let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const step = pick.ms;
    while (t <= t1){
      const t2 = new Date(t);
      ticks.push({ t: t, s: String(t2.getUTCMonth() + 1).padStart(2, "0") + "-" + String(t2.getUTCDate()).padStart(2, "0") });
      t += step;
    }
  }
  return ticks;
}

/* ---------------- 取数/构图层 ---------------- */
function currentCfgs(){
  if (st.tab === "cn") return { stock: st.cnStock, bond: st.cnBond };
  if (st.tab === "us") return { stock: st.usStock, bond: st.usBond };
  return { cn: { stock: st.cnStock, bond: st.cnBond }, us: { stock: st.usStock, bond: st.usBond } };
}

function fullRange(){
  const keys = [];
  if (st.tab === "cn") keys.push(st.cnStock, st.cnBond);
  else if (st.tab === "us") keys.push(st.usStock, st.usBond);
  else keys.push(st.cnStock, st.cnBond, st.usStock, st.usBond);
  let s = Infinity, e = -Infinity;
  for (const k of keys){ const a = SER[k]; if (!a) continue; s = Math.min(s, a.ts[0]); e = Math.max(e, a.ts[a.ts.length - 1]); }
  if (!isFinite(s)) { s = Date.UTC(2005, 0, 1); e = Date.now(); }
  return [s, e];
}

function buildTraces(){
  const x0 = st.x0, x1 = st.x1;
  const out = {};
  const cfgs = currentCfgs();

  if (st.tab === "cmp"){
    const cs = seriesIn(cfgs.cn.stock, x0, x1), cb = seriesIn(cfgs.cn.bond, x0, x1);
    const us = seriesIn(cfgs.us.stock, x0, x1), ub = seriesIn(cfgs.us.bond, x0, x1);
    out.price = {
      kind: "norm",
      tr: [
        { name: SER[cfgs.cn.stock].name, color: COL.cn_stock, pts: normPoints(cs) },
        { name: SER[cfgs.cn.bond].name, color: COL.cn_bond, pts: normPoints(cb) },
        { name: SER[cfgs.us.stock].name, color: COL.us_stock, pts: normPoints(us) },
        { name: SER[cfgs.us.bond].name, color: COL.us_bond, pts: normPoints(ub) }
      ]
    };
    const rcn = pairsOf(cfgs.cn).filter(p => p[0] >= x0 && p[0] <= x1);
    const rus = pairsOf(cfgs.us).filter(p => p[0] >= x0 && p[0] <= x1);
    out.ratio = {
      kind: "norm",
      tr: [
        { name: "中国 股/债", color: COL.cn_stock, pts: normPoints(rcn.map(p => [p[0], p[1] / p[2]])) },
        { name: "美国 股/债", color: COL.us_stock, pts: normPoints(rus.map(p => [p[0], p[1] / p[2]])) }
      ]
    };
    out.yield = {
      kind: "raw", unit: "%",
      tr: [
        { name: "中国 10Y", color: COL.y_cn, pts: seriesIn("cn_y10", x0, x1) },
        { name: "美国 10Y", color: COL.y_us, pts: seriesIn("us_y10", x0, x1) }
      ]
    };
    out.corr = {
      kind: "corr",
      tr: [
        { name: "中国 250日", color: COL.cn_bond, pts: rollingCorr(rcn, 250) },
        { name: "美国 250日", color: COL.us_bond, pts: rollingCorr(rus, 250) }
      ]
    };
    return out;
  }

  const sp = seriesIn(cfgs.stock, x0, x1), bp = seriesIn(cfgs.bond, x0, x1);
  out.price = {
    kind: "norm",
    tr: [
      { name: SER[cfgs.stock].name, color: st.tab === "cn" ? COL.cn_stock : COL.us_stock, pts: normPoints(sp) },
      { name: SER[cfgs.bond].name, color: st.tab === "cn" ? COL.cn_bond : COL.us_bond, pts: normPoints(bp) }
    ]
  };
  const pr = pairsOf(cfgs).filter(p => p[0] >= x0 && p[0] <= x1);
  out.ratio = {
    kind: "norm",
    tr: [{ name: "股/债 比值", color: "#8a6d3b", pts: normPoints(pr.map(p => [p[0], p[1] / p[2]])) }]
  };
  const yk = st.tab === "cn" ? "cn_y10" : "us_y10";
  out.yield = { kind: "raw", unit: "%", tr: [{ name: SER[yk].name, color: st.tab === "cn" ? COL.y_cn : COL.y_us, pts: seriesIn(yk, x0, x1) }] };
  out.corr = {
    kind: "corr",
    tr: [
      { name: "60日", color: "#b06a3a", pts: rollingCorr(pr, 60) },
      { name: "250日", color: "#4f5b8a", pts: rollingCorr(pr, 250) }
    ]
  };
  return out;
}

/* ---------------- 绘制 ---------------- */
function xMap(t){
  const pl = PAD.l, pr = PAD.r;
  const w = (layout.price.w || 800) - pl - pr;
  return pl + (t - st.x0) / Math.max(1, st.x1 - st.x0) * w;
}
function tAt(x){
  const pl = PAD.l, pr = PAD.r;
  const w = (layout.price.w || 800) - pl - pr;
  return st.x0 + (x - pl) / Math.max(1, w) * (st.x1 - st.x0);
}

function drawPanel(id, panelData){
  const o = layout[id]; if (!o) return;
  const ctx = o.ctx, W = o.w, H = o.h;
  ctx.clearRect(0, 0, W, H);
  ctx.font = "11px 'Segoe UI', 'Microsoft YaHei', sans-serif";
  ctx.textBaseline = "middle";

  const tr = (panelData.tr || []).filter(t => t.pts && t.pts.length);
  if (!tr.length){ ctx.fillStyle = "#9a9081"; ctx.fillText("该区间无数据", PAD.l, H / 2); return; }

  const invert = panelData.kind === "corr" ? false : (st.invY && panelData.kind === "raw");
  const useLog = st.log && panelData.kind === "norm";
  const perTrace = st.scaleAll && panelData.kind === "norm";

  const raw = v => { if (useLog){ if (v <= 0) return null; return Math.log10(v); } return v; };

  let ymin = Infinity, ymax = -Infinity;
  if (!perTrace){
    for (const t of tr) for (const p of t.pts){
      const v = raw(p[1]); if (v == null || !isFinite(v)) continue;
      if (v < ymin) ymin = v; if (v > ymax) ymax = v;
    }
  }
  if (!isFinite(ymin)){ ymin = 0; ymax = 1; }
  if (ymin === ymax){ ymin -= 1; ymax += 1; }
  let padv = (ymax - ymin) * 0.06;
  ymin -= padv; ymax += padv;
  if (panelData.kind === "corr"){
    const m = Math.max(0.8, Math.abs(ymin), Math.abs(ymax));
    ymin = -m; ymax = m;
  }

  const innerL = PAD.l, innerW = W - PAD.l - PAD.r, innerT = PAD.t, innerH = H - PAD.t - PAD.b;
  const mkMap = dom => v => {
    const r = raw(v);
    let f = (r - dom[0]) / (dom[1] - dom[0]);
    if (invert) f = 1 - f;
    return innerT + (1 - f) * innerH;
  };
  const yMap = mkMap([ymin, ymax]);
  const doms = perTrace ? tr.map(t => {
    let a = Infinity, b = -Infinity;
    for (const p of t.pts){ const v = raw(p[1]); if (v == null || !isFinite(v)) continue; if (v < a) a = v; if (v > b) b = v; }
    if (!isFinite(a)) return [0, 1];
    if (a === b){ a -= 1; b += 1; }
    const pv = (b - a) * 0.08;
    return [a - pv, b + pv];
  }) : null;
  const yMaps = perTrace ? doms.map(mkMap) : tr.map(() => yMap);

  // 横向网格 + y 轴刻度
  ctx.strokeStyle = "rgba(46,42,35,.07)";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#9a9081";
  ctx.textAlign = "right";
  if (perTrace){
    for (let i = 1; i < 4; i++){
      const y = Math.round(innerT + innerH * i / 4) + 0.5;
      ctx.beginPath(); ctx.moveTo(innerL, y); ctx.lineTo(innerL + innerW, y); ctx.stroke();
    }
    ctx.textAlign = "left";
    ctx.fillStyle = "#b3aa9a";
    ctx.fillText("各自缩放 · 只看形态", innerL + 4, innerT + 8);
  }
  let yt;
  if (panelData.kind === "raw"){
    const sp2 = ymax - ymin;
    const stp = sp2 > 6 ? 2 : sp2 > 3 ? 1 : 0.5;
    yt = [];
    for (let v = Math.ceil(ymin / stp) * stp; v <= ymax + 1e-9; v += stp) yt.push(+v.toFixed(2));
  } else {
    yt = useLog
      ? niceTicks(Math.pow(10, ymin), Math.pow(10, ymax), Math.max(3, Math.round(innerH / 40)))
      : niceTicks(ymin, ymax, Math.max(3, Math.round(innerH / 40)));
  }
  for (const v of (perTrace ? [] : yt)){
    const y = Math.round(yMap(v)) + 0.5;
    if (y < innerT - 2 || y > innerT + innerH + 2) continue;
    ctx.beginPath(); ctx.moveTo(innerL, y); ctx.lineTo(innerL + innerW, y); ctx.stroke();
    let label;
    if (panelData.kind === "corr") label = v.toFixed(1);
    else if (panelData.kind === "raw") label = v.toFixed(2) + (panelData.unit || "");
    else label = v >= 1000 ? v.toFixed(0) : v.toFixed(v < 10 ? 1 : 0);
    ctx.fillText(label, innerL - 8, y);
  }

  // 竖线：关键事件（只在主图）
  if (id === "price" && st.events && EVENTS[st.tab]){
    ctx.textAlign = "left";
    let lastX = -999;
    for (const [ds, label] of EVENTS[st.tab]){
      const t = evMs(ds);
      if (t < st.x0 || t > st.x1) continue;
      const x = Math.round(xMap(t)) + 0.5;
      ctx.strokeStyle = "rgba(46,42,35,.16)";
      ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(x, innerT); ctx.lineTo(x, innerT + innerH); ctx.stroke();
      ctx.setLineDash([]);
      if (x - lastX > 62){
        ctx.save();
        ctx.translate(x + 3, innerT + 2);
        ctx.fillStyle = "rgba(110,104,88,.85)";
        ctx.font = "10px 'Segoe UI','Microsoft YaHei',sans-serif";
        ctx.fillText(label, 0, 0);
        ctx.restore();
        lastX = x;
      }
    }
  }

  // 折线
  for (let ti = 0; ti < tr.length; ti++){
    const t = tr[ti], ym = yMaps[ti];
    ctx.strokeStyle = t.color;
    ctx.lineWidth = id === "price" ? 1.75 : 1.45;
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    if (t.dash) ctx.setLineDash(t.dash);
    ctx.beginPath();
    let started = false;
    for (const p of t.pts){
      if (!isFinite(p[1])) continue;
      const x = xMap(p[0]), y = ym(p[1]);
      if (!started){ ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 相关性 0 线
  if (panelData.kind === "corr"){
    const y0 = Math.round(yMap(0)) + 0.5;
    ctx.strokeStyle = "rgba(46,42,35,.32)";
    ctx.beginPath(); ctx.moveTo(innerL, y0); ctx.lineTo(innerL + innerW, y0); ctx.stroke();
  }
  // 基准 100 线
  if (panelData.kind === "norm" && !useLog){
    const y = Math.round(yMap(100)) + 0.5;
    if (y > innerT && y < innerT + innerH){
      ctx.strokeStyle = "rgba(46,42,35,.25)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(innerL, y); ctx.lineTo(innerL + innerW, y); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // 时间轴（只画最下面一张）
  if (id === "corr"){
    const ticks = timeTicks(st.x0, st.x1, innerW);
    ctx.fillStyle = "#9a9081"; ctx.textAlign = "center"; ctx.font = "11px 'Segoe UI','Microsoft YaHei',sans-serif";
    for (const tk of ticks){
      const x = xMap(tk.t);
      if (x < innerL + 6 || x > innerL + innerW - 6) continue;
      ctx.strokeStyle = "rgba(46,42,35,.12)";
      ctx.beginPath(); ctx.moveTo(x, H - PAD.b); ctx.lineTo(x, H - PAD.b + 4); ctx.stroke();
      ctx.fillText(tk.s, x, H - PAD.b + 13);
    }
  }

  // 十字线
  if (hoverTs != null && hoverTs >= st.x0 && hoverTs <= st.x1){
    const x = Math.round(xMap(hoverTs)) + 0.5;
    ctx.strokeStyle = "rgba(46,42,35,.35)";
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(x, innerT); ctx.lineTo(x, innerT + innerH); ctx.stroke();
    ctx.setLineDash([]);
    for (let ti = 0; ti < tr.length; ti++){
      const t = tr[ti];
      const i = nearestIdx(t.pts, hoverTs);
      if (i < 0) continue;
      const y = yMaps[ti](t.pts[i][1]);
      ctx.fillStyle = t.color;
      ctx.beginPath(); ctx.arc(xMap(t.pts[i][0]), y, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fffdf7"; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  // 图例
  const lg = o.legend;
  let html = "";
  for (const t of tr){
    const i = hoverTs != null ? nearestIdx(t.pts, hoverTs) : t.pts.length - 1;
    const val = i >= 0 ? t.pts[i][1] : NaN;
    let txt;
    if (panelData.kind === "raw") txt = isFinite(val) ? val.toFixed(2) + "%" : "—";
    else if (panelData.kind === "corr") txt = isFinite(val) ? val.toFixed(2) : "—";
    else txt = isFinite(val) ? val.toFixed(1) : "—";
    html += '<span class="lg"><i style="background:' + t.color + (t.dash ? ';opacity:.5' : '') + '"></i>' +
            t.name + ' <b>' + txt + '</b></span>';
  }
  lg.innerHTML = html;
}

function nearestIdx(pts, t){
  if (!pts || !pts.length) return -1;
  const ts = pts.map(p => p[0]);
  const i = lowerBound(ts, t);
  if (i >= ts.length) return ts.length - 1;
  if (i === 0) return 0;
  return (t - ts[i - 1] <= ts[i] - t) ? i - 1 : i;
}

function drawAll(){
  for (const p of PANELS){
    drawPanel(p.id, current[p.id] || { tr: [] });
  }
}

/* ---------------- 统计卡 ---------------- */
function periodStats(pts){
  if (pts.length < 2) return null;
  const n = pts.length, first = pts[0][1], last = pts[n - 1][1];
  const years = (pts[n - 1][0] - pts[0][0]) / (365.25 * DAY);
  const chg = last / first - 1;
  const cagr = years > 0.08 ? Math.pow(last / first, 1 / years) - 1 : chg;
  let s = 0, s2 = 0, cnt = 0, peak = -Infinity, mdd = 0;
  for (let i = 0; i < n; i++){
    if (i > 0){
      const r = Math.log(pts[i][1] / pts[i - 1][1]);
      s += r; s2 += r * r; cnt++;
    }
    if (pts[i][1] > peak) peak = pts[i][1];
    const dd = pts[i][1] / peak - 1;
    if (dd < mdd) mdd = dd;
  }
  const vol = cnt > 2 ? Math.sqrt((s2 - s * s / cnt) / (cnt - 1)) * Math.sqrt(252) : NaN;
  return { chg: chg, cagr: cagr, vol: vol, mdd: mdd, last: last };
}
function corrOf(a, b, x0, x1){
  const pr = pairsOf({ stock: a, bond: b }).filter(p => p[0] >= x0 && p[0] <= x1);
  if (pr.length < 30) return NaN;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
  for (let i = 1; i < pr.length; i++){
    const rx = Math.log(pr[i][1] / pr[i - 1][1]), ry = Math.log(pr[i][2] / pr[i - 1][2]);
    sx += rx; sy += ry; sxx += rx * rx; syy += ry * ry; sxy += rx * ry; n++;
  }
  const vx = sxx - sx * sx / n, vy = syy - sy * sy / n;
  return (sxy - sx * sy / n) / Math.sqrt(vx * vy);
}
function pct(v, d){ return isFinite(v) ? (v >= 0 ? "+" : "") + (v * 100).toFixed(d == null ? 1 : d) + "%" : "—"; }

function renderStats(){
  const el = document.getElementById("stats");
  const x0 = st.x0, x1 = st.x1;
  let cards = [];

  const addAsset = (key, label, color) => {
    const pts = seriesIn(key, x0, x1).filter(p => p[0] >= x0);
    const s = periodStats(pts);
    if (!s) return;
    cards.push({
      k: label + " 期间涨跌", v: pct(s.chg), cls: s.chg >= 0 ? "up" : "down",
      s: "年化 " + pct(s.cagr, 1) + " · 波动 " + (isFinite(s.vol) ? (s.vol * 100).toFixed(1) + "%" : "—")
    });
    cards.push({ k: label + " 最大回撤", v: isFinite(s.mdd) ? (s.mdd * 100).toFixed(1) + "%" : "—", s: "价格指数口径" });
  };

  if (st.tab === "cmp"){
    addAsset(st.cnStock, "沪深", COL.cn_stock); addAsset(st.cnBond, "中债", COL.cn_bond);
    addAsset(st.usStock, "标普", COL.us_stock); addAsset(st.usBond, "美债", COL.us_bond);
    const c1 = corrOf(st.cnStock, st.cnBond, x0, x1), c2 = corrOf(st.usStock, st.usBond, x0, x1);
    cards.push({ k: "中国 股债相关性", v: isFinite(c1) ? c1.toFixed(2) : "—", s: "日涨跌幅，正=同向" });
    cards.push({ k: "美国 股债相关性", v: isFinite(c2) ? c2.toFixed(2) : "—", s: "日涨跌幅，负=跷跷板" });
  } else {
    const sp = st.tab === "cn" ? st.cnStock : st.usStock;
    const bp = st.tab === "cn" ? st.cnBond : st.usBond;
    addAsset(sp, "股票", st.tab === "cn" ? COL.cn_stock : COL.us_stock);
    addAsset(bp, "债券", st.tab === "cn" ? COL.cn_bond : COL.us_bond);
    const c = corrOf(sp, bp, x0, x1);
    cards.push({ k: "股债相关性", v: isFinite(c) ? c.toFixed(2) : "—", s: "窗口内日涨跌幅相关" });

    // 股债比历史分位
    const all = pairsOf({ stock: sp, bond: bp });
    if (all.length > 50){
      const ratios = all.map(p => p[1] / p[2]);
      const cur = ratios[ratios.length - 1];
      let below = 0; for (const r of ratios) if (r <= cur) below++;
      const q = below / ratios.length * 100;
      cards.push({ k: "股债比历史分位", v: q.toFixed(0) + "%", s: "当前比值在全历史中的位置" });
    }
    // 收益率
    const yk = st.tab === "cn" ? "cn_y10" : "us_y10";
    const yp = seriesIn(yk, x0, x1);
    if (yp.length > 1){
      const chg = (yp[yp.length - 1][1] - yp[0][1]) * 100;
      cards.push({
        k: "10年期收益率", v: yp[yp.length - 1][1].toFixed(2) + "%",
        s: "窗口内 " + (chg >= 0 ? "+" : "") + chg.toFixed(0) + "bp"
      });
    }
  }

  el.innerHTML = cards.map(c =>
    '<div class="card"><div class="k">' + c.k + '</div><div class="v ' + (c.cls || "") + '">' + c.v + '</div><div class="s">' + (c.s || "") + '</div></div>'
  ).join("");
}

/* ---------------- 提示框 ---------------- */
const tip = document.getElementById("tip");
function updateTip(x, y){
  if (hoverTs == null || !hoverPanel){ tip.style.display = "none"; return; }
  const pd = current[hoverPanel];
  if (!pd || !pd.tr) { tip.style.display = "none"; return; }
  let rows = "";
  for (const t of pd.tr){
    if (!t.pts || !t.pts.length) continue;
    const i = nearestIdx(t.pts, hoverTs);
    if (i < 0) continue;
    const v = t.pts[i][1];
    let txt;
    if (pd.kind === "raw") txt = v.toFixed(2) + "%";
    else if (pd.kind === "corr") txt = v.toFixed(3);
    else txt = v.toFixed(1);
    rows += '<div class="r"><span><i style="background:' + t.color + '"></i>' + t.name + '</span><b>' + txt + '</b></div>';
  }
  tip.innerHTML = '<div class="d">' + fmtDate(hoverTs) + '</div>' + rows;
  tip.style.display = "block";
  const r = tip.getBoundingClientRect();
  let left = x + 16, top = y + 14;
  if (left + r.width > window.innerWidth - 12) left = x - r.width - 16;
  if (top + r.height > window.innerHeight - 12) top = y - r.height - 14;
  tip.style.left = left + "px"; tip.style.top = top + "px";
}

/* ---------------- 交互 ---------------- */
function bindPanel(o, id){
  const cv = o.cv;
  let dragging = false, dragX = 0, drag0 = 0, drag1 = 0, moved = false;

  cv.addEventListener("mousemove", e => {
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (dragging){
      const dx = x - dragX;
      const w = (layout.price.w || 800) - PAD.l - PAD.r;
      const shift = -dx / w * (drag1 - drag0);
      const [fs, fe] = fullRange();
      let a = clamp(drag0 + shift, fs, fe - 7 * DAY), b = clamp(drag1 + shift, fs + 7 * DAY, fe);
      if (b - a < drag1 - drag0){ a = clamp(a, fs, fe - (drag1 - drag0)); b = a + (drag1 - drag0); }
      st.x0 = a; st.x1 = b; moved = true;
      rebuild(); return;
    }
    const t = tAt(x);
    hoverTs = t; hoverPanel = id;
    // 对齐到最近的交易点
    const pd = current[id];
    if (pd && pd.tr && pd.tr.length){
      const i = nearestIdx(pd.tr[0].pts, t);
      if (i >= 0) hoverTs = pd.tr[0].pts[i][0];
    }
    drawAll();
    updateTip(e.clientX, e.clientY);
  });

  cv.addEventListener("mouseleave", () => { if (!dragging){ hoverTs = null; hoverPanel = null; tip.style.display = "none"; drawAll(); } });

  cv.addEventListener("mousedown", e => {
    dragging = true; moved = false;
    dragX = e.clientX - cv.getBoundingClientRect().left;
    drag0 = st.x0; drag1 = st.x1;
    cv.style.cursor = "grabbing";
    e.preventDefault();
  });
  window.addEventListener("mouseup", () => {
    if (dragging){ dragging = false; cv.style.cursor = "crosshair"; if (moved){ syncDateInputs(); renderStats(); } }
  });

  cv.addEventListener("wheel", e => {
    e.preventDefault();
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const anchor = tAt(x);
    const [fs, fe] = fullRange();
    const f = e.deltaY > 0 ? 1.18 : 1 / 1.18;
    let a = anchor - (anchor - st.x0) * f;
    let b = anchor + (st.x1 - anchor) * f;
    if (b - a < 21 * DAY){ const m = (a + b) / 2; a = m - 10.5 * DAY; b = m + 10.5 * DAY; }
    if (a < fs) { b += fs - a; a = fs; }
    if (b > fe) { a -= b - fe; b = fe; }
    st.x0 = Math.max(a, fs); st.x1 = Math.min(b, fe);
    hoverTs = anchor;
    rebuild(); syncDateInputs();
  }, { passive: false });

  cv.addEventListener("dblclick", () => resetRange());
  cv.addEventListener("mouseenter", () => { cv.style.cursor = "crosshair"; });
}

/* ---------------- 主流程 ---------------- */
function rebuild(){
  current = buildTraces();
  for (const p of PANELS) fitCanvas(layout[p.id]);
  drawAll();
}

function setRange(x0, x1){
  const [fs, fe] = fullRange();
  st.x0 = clamp(x0, fs, fe); st.x1 = clamp(x1, fs, fe);
  if (st.x1 - st.x0 < 5 * DAY){ st.x0 = fs; st.x1 = fe; }
  syncDateInputs(); rebuild(); renderStats();
}

function syncDateInputs(){
  const f = document.getElementById("dFrom"), t = document.getElementById("dTo");
  const [fs, fe] = fullRange();
  f.min = t.min = fmtDate(fs); f.max = t.max = fmtDate(fe);
  f.value = fmtDate(st.x0); t.value = fmtDate(st.x1);
}

function resetRange(){
  const [fs, fe] = fullRange();
  st.x0 = fs; st.x1 = fe;
  document.querySelectorAll("#rangeSeg button").forEach(b => b.classList.toggle("on", b.dataset.range === "all"));
  syncDateInputs(); rebuild(); renderStats();
}

function setTab(tab){
  st.tab = tab;
  document.querySelectorAll("#tabSeg button").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  const isCmp = tab === "cmp";
  document.getElementById("wrapStock").style.display = isCmp ? "none" : "";
  document.getElementById("wrapBond").style.display = isCmp ? "none" : "";
  // 长周期跨度过大，默认用对数坐标，否则早期走势会被压扁
  st.log = true;
  document.getElementById("optLog").checked = true;
  fillSelects();
  resetRange();
}

function fillSelects(){
  const ss = document.getElementById("selStock"), sb = document.getElementById("selBond");
  const cnStocks = [["cn_stock", "沪深300"], ["cn_stock_sh", "上证综指"]];
  const cnBonds = [["cn_bond", "上证国债指数"]];
  const usStocks = [["us_stock", "标普500"]];
  const usBonds = [["us_bond_synth10", "美国10年期国债(合成,1990起)"],
                   ["us_bond_ief_tr", "7-10年期美债IEF(含分红,2002起)"],
                   ["us_bond_tlt_tr", "20年以上美债TLT(含分红,2002起)"],
                   ["us_bond_ief", "7-10年期美债IEF(纯价格)"],
                   ["us_bond_tlt", "20年以上美债TLT(纯价格)"]];

  const opts = st.tab === "cn" ? [cnStocks, cnBonds] : [usStocks, usBonds];
  ss.innerHTML = opts[0].map(([k, n]) => '<option value="' + k + '">' + n + '</option>').join("");
  sb.innerHTML = opts[1].map(([k, n]) => '<option value="' + k + '">' + n + '</option>').join("");
  ss.value = st.tab === "cn" ? st.cnStock : st.usStock;
  sb.value = st.tab === "cn" ? st.cnBond : st.usBond;
}

function init(){
  renderAsOf();
  const srcSet = new Set(Object.values(DATA.series).map(s => s.source).filter(Boolean));
  document.getElementById("srcs").innerHTML = "：" + Array.from(srcSet).join("、") +
    "　·　价格序列为收盘价，不含票息与股息；收益率为日收盘值。";

  buildSkeleton();
  fillSelects();
  for (const p of PANELS){ fitCanvas(layout[p.id]); bindPanel(layout[p.id], p.id); }

  document.getElementById("tabSeg").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return; setTab(b.dataset.tab);
  });
  document.getElementById("rangeSeg").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    document.querySelectorAll("#rangeSeg button").forEach(x => x.classList.toggle("on", x === b));
    const [, fe] = fullRange();
    const map = { "10y": 10, "5y": 5, "3y": 3, "1y": 1 };
    if (b.dataset.range === "all") resetRange();
    else setRange(fe - map[b.dataset.range] * 365.25 * DAY, fe);
  });
  document.getElementById("selStock").addEventListener("change", e => {
    if (st.tab === "cn") st.cnStock = e.target.value; else st.usStock = e.target.value;
    resetRange();
  });
  document.getElementById("selBond").addEventListener("change", e => {
    if (st.tab === "cn") st.cnBond = e.target.value; else st.usBond = e.target.value;
    resetRange();
  });
  document.getElementById("optLog").addEventListener("change", e => { st.log = e.target.checked; rebuild(); });
  document.getElementById("optInvY").addEventListener("change", e => { st.invY = e.target.checked; rebuild(); });
  document.getElementById("optScaleAll").addEventListener("change", e => { st.scaleAll = e.target.checked; rebuild(); });
  document.getElementById("optEvents").addEventListener("change", e => { st.events = e.target.checked; rebuild(); });
  document.getElementById("btnReset").addEventListener("click", () => {
    st.log = true; st.invY = false; st.events = true;
    document.getElementById("optLog").checked = true;
    document.getElementById("optInvY").checked = false;
    document.getElementById("optEvents").checked = true;
    resetRange();
  });
  document.getElementById("dFrom").addEventListener("change", e => {
    const v = Date.parse(e.target.value + "T00:00:00Z"); if (isFinite(v)) setRange(v, st.x1);
  });
  document.getElementById("dTo").addEventListener("change", e => {
    const v = Date.parse(e.target.value + "T00:00:00Z"); if (isFinite(v)) setRange(st.x0, v);
  });
  document.getElementById("btnSave").addEventListener("click", saveImage);
  document.getElementById("btnRefresh").addEventListener("click", refreshNow);
  if (DATA.refreshing){
    (async () => {
      for (let i = 0; i < 40; i++){
        await new Promise((r) => setTimeout(r, 4000));
        const next = await loadData();
        if (next.generatedAt && next.generatedAt !== DATA.generatedAt){ location.reload(); return; }
        DATA = next; renderAsOf();
        if (!next.refreshing) return;
      }
    })();
  }

  window.addEventListener("resize", () => { rebuild(); });

  resetRange();
}

/* ---------------- 存图 ---------------- */
function saveImage(){
  const panels = [...document.querySelectorAll(".panel")];
  const W = 1240, headH = 84, footH = 44, gap = 22;
  const scale = W / (layout.price.w || 1100);
  let H = headH;
  for (const p of panels) H += p.querySelector("canvas").clientHeight * scale + gap;
  H += footH;

  const cv = document.createElement("canvas");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = W * dpr; cv.height = H * dpr;
  const c = cv.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = "#f6f2e8"; c.fillRect(0, 0, W, H);

  c.fillStyle = "#2e2a23";
  c.font = "600 24px 'Songti SC','SimSun',serif";
  c.fillText("股债走势观察台 · " + (st.tab === "cn" ? "中国" : st.tab === "us" ? "美国" : "中美对比"), 26, 38);
  c.font = "13px 'Segoe UI','Microsoft YaHei',sans-serif";
  c.fillStyle = "#6f6858";
  c.fillText(fmtDate(st.x0) + " 至 " + fmtDate(st.x1) + "　·　窗口首日 = 100　·　数据更新于 " + DATA.generatedAt, 26, 62);

  let y = headH;
  for (const p of panels){
    const pc = p.querySelector("canvas");
    const h = pc.clientHeight * scale;
    c.save();
    c.shadowColor = "rgba(46,42,35,.10)"; c.shadowBlur = 8; c.shadowOffsetY = 2;
    c.fillStyle = "#fffdf7";
    roundRect(c, 16, y - 6, W - 32, h + 26, 10); c.fill();
    c.restore();
    c.fillStyle = "#2e2a23";
    c.font = "600 13px 'Segoe UI','Microsoft YaHei',sans-serif";
    const title = p.querySelector("h3").textContent;
    const hint = p.querySelector(".hint").textContent;
    c.fillText(title, 32, y + 10);
    c.fillStyle = "#9a9081"; c.font = "11px 'Segoe UI','Microsoft YaHei',sans-serif";
    const tw = c.measureText(title).width;
    c.fillText(hint, 32 + tw + 60, y + 10);
    c.drawImage(pc, 32, y + 20, W - 64, h - 4);
    y += h + gap;
  }
  c.fillStyle = "#9a9081"; c.font = "11px 'Segoe UI','Microsoft YaHei',sans-serif";
  c.fillText("数据：腾讯财经 / 东方财富 / 雪球 / 美国财政部　·　价格为收盘价，不含票息与股息", 26, H - 18);

  cv.toBlob(b => {
    if (!b){ toast("图片生成失败，换个浏览器试试"); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = "股债走势_" + fmtDate(st.x1) + ".png";
    a.click();
    toast("已生成 " + a.download);
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  });
}
let toastTimer = null;
function toast(msg){
  let el = document.getElementById("toast");
  if (!el){
    el = document.createElement("div");
    el.id = "toast";
    el.style.cssText = "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:rgba(46,42,35,.9);" +
      "color:#fbf7ee;padding:9px 16px;border-radius:20px;font-size:12.5px;z-index:99;pointer-events:none;" +
      "transition:opacity .3s;opacity:0";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = "1";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.opacity = "0"; }, 2200);
}
function roundRect(c, x, y, w, h, r){
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

init();
})().catch((err) => {
  console.error(err);
  document.getElementById("charts").innerHTML = '<p style="padding:24px;color:#b23b2c">页面出错了：' + (err && err.message ? err.message : err) + '</p>';
});