/* 自选看板：列表（分时缩略图 + 当日涨跌）+ 详情（分时 / 日线 / 周线 / 月线） */

import { moveItem } from './order.mjs';
import { presetRange, slicePoints } from './timeRange.mjs';
import { axisTimes } from './session.mjs';

const $ = (id) => document.getElementById(id);
const $grid = $('grid');
const $empty = $('empty');
const $listCount = $('list-count');
const $listNote = $('list-note');
const $viewList = $('view-list');
const $viewDetail = $('view-detail');
const $chart = $('chart');
const $chartHint = $('chart-hint');
const $dName = $('d-name');
const $dCode = $('d-code');
const $dPrice = $('d-price');
const $dChg = $('d-chg');
const $dMeta = $('d-meta');
const $tabSeg = $('tab-seg');
const $minuteRange = $('minute-range');
const $minutePresets = $('minute-presets');
const $mFrom = $('m-from');
const $mTo = $('m-to');
const $mHint = $('m-hint');

const TONE_UP = '#ff5d6c';
const TONE_DOWN = '#35d39a';
const TONE_MUTED = '#7f92b3';
const LINE_GRID = '#1b2534';
const LINE_AXIS = '#1c2635';

const state = {
  minuteRange: { from: '', to: '', preset: 'all' },   // 分时图的 x 轴范围
  items: [],
  quotes: new Map(),        // secid -> 分时数据
  cards: new Map(),         // secid -> { root, ...dom }
  detail: null,             // { secid, item }
  tab: 'minute',
  chart: null,
  kline: new Map(),         // `${secid}:${period}` -> kline 数据
  seq: 0,
};

/* ---------------- 小工具 ---------------- */

function fmt(v, digits = 2) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return Number(v).toFixed(digits);
}

function signed(v, digits = 2) {
  if (!Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}`;
}

function toneClass(v) {
  if (!Number.isFinite(v) || v === 0) return 'flat';
  return v > 0 ? 'up' : 'down';
}

function decimalsOf(q) {
  const d = Number(q?.symbol?.decimal);
  return Number.isFinite(d) ? Math.min(4, Math.max(2, d)) : 2;
}

async function getJSON(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || '请求失败');
  return data;
}

/* ---------------- 分时时间轴 ---------------- */

/* ---------------- 分时的时间轴 ---------------- */

function axisTimesFor(q) {
  return axisTimes(q?.symbol?.market, (q?.points ?? []).map((p) => p.time));
}

/* ---------------- 列表 ---------------- */

function makeCard(item) {
  const article = document.createElement('article');
  article.className = 'wcard loading';
  article.dataset.secid = item.secid;

  const link = document.createElement('a');
  link.className = 'wcard-body';
  link.href = `#/s/${encodeURIComponent(item.secid)}`;

  const top = document.createElement('div');
  top.className = 'wcard-top';
  const name = document.createElement('span');
  name.className = 'w-name';
  name.textContent = item.name || item.code || item.secid;
  const code = document.createElement('span');
  code.className = 'w-code';
  code.textContent = item.code || '';
  top.append(name, code);

  const priceRow = document.createElement('div');
  priceRow.className = 'w-price-row';
  const price = document.createElement('span');
  price.className = 'w-price';
  price.textContent = '—';
  const chg = document.createElement('span');
  chg.className = 'w-chg flat';
  chg.textContent = '—';
  priceRow.append(price, chg);

  const spark = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  spark.setAttribute('class', 'spark');
  spark.setAttribute('viewBox', '0 0 240 52');
  spark.setAttribute('preserveAspectRatio', 'none');

  const foot = document.createElement('div');
  foot.className = 'w-foot';

  link.append(top, priceRow, spark, foot);

  const del = document.createElement('button');
  del.className = 'w-del';
  del.type = 'button';
  del.title = '从自选里移除';
  del.setAttribute('aria-label', `移除 ${item.name || item.code}`);
  del.textContent = '×';
  del.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    removeItem(item);
  });

  // 卡片整体可拖：链接和删除按钮自己别抢拖拽
  article.draggable = true;
  link.draggable = false;
  del.draggable = false;
  article.addEventListener('dragstart', (e) => onDragStart(e, item, article));
  article.addEventListener('dragover', (e) => onDragOver(e, item, article));
  article.addEventListener('dragleave', () => article.classList.remove('drop-before', 'drop-after'));
  article.addEventListener('drop', (e) => onDrop(e, item, article));
  article.addEventListener('dragend', () => onDragEnd(article));
  article.tabIndex = 0;
  article.addEventListener('keydown', (e) => onCardKey(e, item));

  article.append(link, del);
  state.cards.set(item.secid, { root: article, price, chg, spark, foot, name });
  return article;
}

/* ---------------- 拖动排序 ---------------- */

let dragSecid = null;

function clearDropMarks() {
  for (const card of state.cards.values()) card.root.classList.remove('drop-before', 'drop-after');
}

function onDragStart(e, item, article) {
  if (e.target.closest('.w-del')) {
    e.preventDefault();
    return;
  }
  dragSecid = item.secid;
  e.dataTransfer.effectAllowed = 'move';
  try {
    e.dataTransfer.setData('text/plain', item.secid);
  } catch {
    /* 有些浏览器不给设，忽略 */
  }
  article.classList.add('dragging');
  $listNote.textContent = '拖到想放的位置，松手就保存';
}

function onDragOver(e, item, article) {
  if (!dragSecid || dragSecid === item.secid) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const rect = article.getBoundingClientRect();
  const before = e.clientX < rect.left + rect.width / 2;
  clearDropMarks();
  article.classList.add(before ? 'drop-before' : 'drop-after');
}

function onDrop(e, item, article) {
  if (!dragSecid || dragSecid === item.secid) return;
  e.preventDefault();
  const rect = article.getBoundingClientRect();
  const place = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
  const next = moveItem(state.items, dragSecid, item.secid, place);
  clearDropMarks();
  applyOrder(next);
}

function onDragEnd(article) {
  article.classList.remove('dragging');
  clearDropMarks();
  dragSecid = null;
}

/** 键盘兜底：Alt + ← / → 把卡片往前挪一格 */
function onCardKey(e, item) {
  if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  const idx = state.items.findIndex((x) => x.secid === item.secid);
  if (idx < 0) return;
  if (e.key === 'ArrowLeft' && idx > 0) {
    e.preventDefault();
    applyOrder(moveItem(state.items, item.secid, state.items[idx - 1].secid, 'before'));
  }
  if (e.key === 'ArrowRight' && idx < state.items.length - 1) {
    e.preventDefault();
    applyOrder(moveItem(state.items, item.secid, state.items[idx + 1].secid, 'after'));
  }
}

/** 先按新顺序重画（分时用缓存，不重新拉），再把顺序存到服务端 */
async function applyOrder(next) {
  const prev = state.items;
  state.items = next;
  renderList();
  const missing = state.items.filter((it) => !state.quotes.has(it.secid));
  if (missing.length) await Promise.all(missing.map((it) => loadQuote(it)));
  try {
    const res = await fetch('/api/watchlist/order', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secids: next.map((it) => it.secid) }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '保存顺序失败');
    if (data.items.length !== state.items.length) {
      state.items = data.items;
      renderList();
    }
    $listNote.textContent = '顺序已保存';
  } catch (err) {
    state.items = prev;
    renderList();
    $listNote.textContent = `顺序没存上：${err.message}`;
  }
}

function defaultNote() {
  if (!state.items.length) return '';
  return state.items.length > 1 ? '点卡片看分时和K线 · 拖卡片可以排序' : '点卡片看分时和K线';
}

function renderList() {
  $grid.innerHTML = '';
  state.cards.clear();
  for (const item of state.items) {
    const card = makeCard(item);
    $grid.append(card);
    const cached = state.quotes.get(item.secid);
    if (cached) paintQuote(state.cards.get(item.secid), cached);
  }
  $empty.hidden = state.items.length > 0;
  $listCount.textContent = state.items.length ? `${state.items.length} 个` : '';
  $listNote.textContent = defaultNote();
}

function sparkPath(points, preClose, axis) {
  const w = 240;
  const h = 52;
  const pad = 3;
  if (!points.length) return null;
  const times = axis && axis.length ? axis : points.map((p) => p.time);
  const slot = new Map(times.map((time, i) => [time, i]));
  const maxSlot = Math.max(1, times.length - 1);
  const prices = points.map((p) => p.price);
  const lo = Math.min(...prices, preClose ?? Infinity);
  const hi = Math.max(...prices, preClose ?? -Infinity);
  const span = hi - lo || Math.abs(hi) * 0.01 || 1;
  const x = (time) => ((slot.get(time) ?? 0) / maxSlot) * w;
  const y = (v) => pad + ((hi - v) / span) * (h - pad * 2);
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.time).toFixed(2)},${y(p.price).toFixed(2)}`).join('');
  const lastX = x(points[points.length - 1].time);
  const area = `${line}L${lastX.toFixed(2)},${h}L0,${h}Z`;
  return { line, area, baseY: Number.isFinite(preClose) ? y(preClose) : null };
}

function paintSpark(card, q) {
  const up = q.last >= q.preClose;
  const axis = axisTimesFor(q);
  const geo = sparkPath(q.points, q.preClose, axis);
  if (!geo) return;
  const svg = card.spark;
  svg.innerHTML = '';
  const area = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  area.setAttribute('d', geo.area);
  area.setAttribute('class', up ? 'area-up' : 'area-down');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', geo.line);
  line.setAttribute('class', up ? 'line-up' : 'line-down');
  svg.append(area, line);
  if (geo.baseY !== null) {
    const base = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    base.setAttribute('x1', '0');
    base.setAttribute('x2', '240');
    base.setAttribute('y1', geo.baseY.toFixed(2));
    base.setAttribute('y2', geo.baseY.toFixed(2));
    base.setAttribute('class', 'base');
    svg.append(base);
  }
}

function paintQuote(card, q) {
  const d = decimalsOf(q);
  card.root.classList.remove('loading', 'error');
  card.price.textContent = fmt(q.last, d);
  card.chg.textContent = `${signed(q.changePct, 2)}%`;
  card.chg.className = `w-chg ${toneClass(q.changePct)}`;
  card.foot.innerHTML = '';
  const bits = [
    `今开 ${fmt(q.open, d)}`,
    `最高 ${fmt(q.high, d)}`,
    `最低 ${fmt(q.low, d)}`,
  ];
  for (const text of bits) {
    const span = document.createElement('span');
    span.textContent = text;
    card.foot.append(span);
  }
  paintSpark(card, q);
}

function paintError(card, message) {
  card.root.classList.remove('loading');
  card.root.classList.add('error');
  card.price.textContent = '—';
  card.chg.textContent = '取数失败';
  card.chg.className = 'w-chg flat';
  card.foot.innerHTML = '';
  const span = document.createElement('span');
  span.className = 'wcard-error';
  span.textContent = message;
  card.foot.append(span);
}

async function loadQuote(item) {
  const card = state.cards.get(item.secid);
  if (!card) return;
  try {
    const data = await getJSON(`/api/trends?secid=${encodeURIComponent(item.secid)}`);
    state.quotes.set(item.secid, data);
    paintQuote(card, data);
  } catch (err) {
    paintError(card, err.message || '取数失败');
  }
}

async function loadWatchlist({ silent = false } = {}) {
  const seq = (state.seq += 1);
  if (!silent) $listNote.textContent = '读取中…';
  try {
    const data = await getJSON('/api/watchlist');
    if (seq !== state.seq) return;
    state.items = data.items || [];
    renderList();
    $listNote.textContent = state.items.length ? '读取中…' : '';
    await Promise.all(state.items.map((item) => loadQuote(item)));
    if (seq === state.seq) $listNote.textContent = defaultNote();
  } catch (err) {
    $listNote.textContent = `读取失败：${err.message}`;
  }
}

async function removeItem(item) {
  const label = item.name || item.code || item.secid;
  if (!window.confirm(`把「${label}」从自选里移除？`)) return;
  try {
    const res = await fetch(`/api/watchlist/${encodeURIComponent(item.secid)}`, { method: 'DELETE' });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '移除失败');
    state.items = data.items || [];
    state.quotes.delete(item.secid);
    renderList();
    await Promise.all(state.items.map((it) => loadQuote(it)));
    $listNote.textContent = `已移除 ${label}`;
  } catch (err) {
    $listNote.textContent = `移除失败：${err.message}`;
  }
}

/* ---------------- 详情 ---------------- */

function showView(name) {
  $viewList.hidden = name !== 'list';
  $viewDetail.hidden = name !== 'detail';
}

function ensureChart() {
  if (!state.chart) {
    state.chart = echarts.init($chart, null, { renderer: 'canvas' });
    window.addEventListener('resize', () => state.chart && state.chart.resize());
  }
  return state.chart;
}

function baseTooltip() {
  return {
    trigger: 'axis',
    backgroundColor: 'rgba(9,14,22,.96)',
    borderColor: '#23303f',
    borderWidth: 1,
    textStyle: { color: '#dfe8f4', fontSize: 12 },
    extraCssText: 'box-shadow:0 16px 40px rgba(0,0,0,.55);border-radius:8px;padding:8px 10px;',
    axisPointer: { type: 'cross', crossStyle: { color: '#2b3a4d' }, label: { show: false } },
  };
}

/** 挑刻度：优先整点/半点，相邻至少隔开一段，避免午休两端重叠 */
function pickLabelTimes(times) {
  const picked = [];
  let lastIndex = -99;
  times.forEach((time, index) => {
    const onHalfHour = /:(00|30)$/.test(time);
    if (!onHalfHour) return;
    if (index - lastIndex < 12) return;
    picked.push(time);
    lastIndex = index;
  });
  // 短区间只靠整点会只剩一个刻度，这时按比例摊开
  if (picked.length < 3) {
    picked.length = 0;
    const step = Math.max(1, Math.ceil(times.length / 6));
    for (let i = 0; i < times.length; i += step) picked.push(times[i]);
    picked.push(times[times.length - 1]);
  }
  // 左端也标一个，方便知道窗口从哪开始
  if (picked[0] !== times[0]) picked.unshift(times[0]);
  return new Set(picked);
}

function minuteOption(q, points) {
  const d = decimalsOf(q);
  const { from, to } = state.minuteRange;
  const axis = axisTimesFor(q).filter((t) => (!from || t >= from) && (!to || t <= to));
  const byTime = new Map(points.map((p) => [p.time, p]));
  const times = axis.length ? axis : points.map((p) => p.time);
  const priceAt = (t) => (byTime.has(t) ? byTime.get(t).price : null);
  const avgAt = (t) => (byTime.has(t) ? byTime.get(t).avg : null);
  const prices = times.map(priceAt);
  const avgs = times.map(avgAt);
  const real = points.map((p) => p.price).filter((v) => Number.isFinite(v));
  const preClose = Number(q.preClose) || real[0] || 0;
  const last = real.length ? real[real.length - 1] : preClose;
  const lo = Math.min(...real, preClose);
  const hi = Math.max(...real, preClose);
  const pad = (hi - lo) * 0.18 || Math.abs(preClose) * 0.002 || 1;
  const up = last >= preClose;
  const color = up ? TONE_UP : TONE_DOWN;
  const area = up ? 'rgba(255,93,108,.10)' : 'rgba(53,211,154,.10)';
  const labelTimes = pickLabelTimes(times);
  // 指数口径下东财的 f58 不是真正的均价（会来回跳），跳得厉害就不画这条线
  const avgSeq = points.map((p) => p.avg).filter((v) => Number.isFinite(v));
  const avgOk = avgSeq.every((v, i) => i === 0 || Math.abs(v - avgSeq[i - 1]) <= Math.abs(preClose) * 0.003);
  return {
    animation: false,
    grid: { left: 20, right: 64, top: 18, bottom: 30 },
    tooltip: {
      ...baseTooltip(),
      formatter: (params) => {
        const list = Array.isArray(params) ? params : [params];
        const i = list[0]?.dataIndex ?? 0;
        const p = byTime.get(times[i]);
        if (!p) return '';
        const diff = p.price - preClose;
        return [
          `<div style="color:#8fa1bb;font-size:12px;margin-bottom:3px">${p.time}</div>`,
          `<div style="display:flex;justify-content:space-between;gap:18px"><span>价格</span><b style="color:${color}">${fmt(p.price, d)}</b></div>`,
          `<div style="display:flex;justify-content:space-between;gap:18px;color:#8fa1bb"><span>涨跌</span><span>${signed(diff, d)}（${signed((diff / preClose) * 100, 2)}%）</span></div>`,
          avgOk ? `<div style="display:flex;justify-content:space-between;gap:18px;color:#8fa1bb"><span>均价</span><span>${fmt(p.avg, d)}</span></div>` : '',
        ].join('');
      },
    },
    xAxis: {
      type: 'category',
      data: times,
      boundaryGap: false,
      axisLine: { lineStyle: { color: LINE_AXIS } },
      axisTick: { show: false },
      axisLabel: { color: TONE_MUTED, fontSize: 11, interval: 0, formatter: (v) => (labelTimes.has(v) ? v : '') },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      min: lo - pad,
      max: hi + pad,
      position: 'right',
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: TONE_MUTED, fontSize: 11, formatter: (v) => v.toFixed(d) },
      splitLine: { lineStyle: { color: LINE_GRID } },
      splitNumber: 4,
    },
    series: [
      {
        name: '价格',
        type: 'line',
        data: prices,
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.6, color },
        areaStyle: { color: area },
        z: 3,
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: '#3a4a5f', type: 'dashed' },
          label: { show: false },
          data: [{ yAxis: preClose }],
        },
      },
      ...(avgOk
        ? [{
            name: '均价',
            type: 'line',
            data: avgs,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { width: 1, color: 'rgba(255,181,71,.85)' },
            z: 2,
          }]
        : []),
    ],
  };
}

function movingAverage(candles, n) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    sum += candles[i].c;
    if (i >= n) sum -= candles[i - n].c;
    out.push(i >= n - 1 ? Number((sum / n).toFixed(4)) : null);
  }
  return out;
}

function klineOption(k, period) {
  const candles = k.candles;
  const dates = candles.map((c) => c.d);
  const d = Number.isFinite(Number(k.decimal)) ? Math.min(4, Math.max(2, Number(k.decimal))) : 2;
  const visible = period === 'day' ? 180 : period === 'week' ? 160 : 120;
  const start = candles.length > visible ? 100 - (visible / candles.length) * 100 : 0;
  const volume = candles.map((c, i) => {
    const up = i === 0 ? c.c >= c.o : c.c >= candles[i - 1].c;
    return { value: c.v ?? 0, itemStyle: { color: up ? 'rgba(255,93,108,.55)' : 'rgba(53,211,154,.55)' } };
  });
  return {
    animation: false,
    grid: [
      { left: 46, right: 64, top: 22, height: '58%' },
      { left: 46, right: 64, top: '73%', height: '14%' },
    ],
    tooltip: {
      ...baseTooltip(),
      formatter: (params) => {
        const list = Array.isArray(params) ? params : [params];
        const candleParam = list.find((p) => p.seriesType === 'candlestick');
        if (!candleParam) return '';
        const c = candles[candleParam.dataIndex];
        if (!c) return '';
        const diff = c.c - c.o;
        const pct = c.o ? (diff / c.o) * 100 : 0;
        const color = diff >= 0 ? TONE_UP : TONE_DOWN;
        return [
          `<div style="color:#8fa1bb;font-size:12px;margin-bottom:3px">${c.d}</div>`,
          `<div style="display:flex;justify-content:space-between;gap:18px"><span>收盘</span><b style="color:${color}">${fmt(c.c, d)}</b></div>`,
          `<div style="display:flex;justify-content:space-between;gap:18px;color:#8fa1bb"><span>开 / 高 / 低</span><span>${fmt(c.o, d)} / ${fmt(c.h, d)} / ${fmt(c.l, d)}</span></div>`,
          `<div style="display:flex;justify-content:space-between;gap:18px;color:#8fa1bb"><span>涨跌</span><span>${signed(diff, d)}（${signed(pct, 2)}%）</span></div>`,
        ].join('');
      },
      axisPointer: { type: 'cross', crossStyle: { color: '#2b3a4d' }, label: { show: false } },
    },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    xAxis: [
      {
        type: 'category',
        data: dates,
        boundaryGap: true,
        axisLine: { lineStyle: { color: LINE_AXIS } },
        axisTick: { show: false },
        axisLabel: { color: TONE_MUTED, fontSize: 11, hideOverlap: true },
        splitLine: { show: false },
      },
      {
        type: 'category',
        gridIndex: 1,
        data: dates,
        boundaryGap: true,
        axisLine: { lineStyle: { color: LINE_AXIS } },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { show: false },
      },
    ],
    yAxis: [
      {
        type: 'value',
        scale: true,
        position: 'right',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: TONE_MUTED, fontSize: 11, formatter: (v) => v.toFixed(d) },
        splitLine: { lineStyle: { color: LINE_GRID } },
        splitNumber: 4,
      },
      {
        type: 'value',
        gridIndex: 1,
        scale: true,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { show: false },
        splitNumber: 2,
      },
    ],
    dataZoom: [
      { type: 'inside', xAxisIndex: [0, 1], start, end: 100 },
    ],
    series: [
      {
        name: 'K线',
        type: 'candlestick',
        data: candles.map((c) => [c.o, c.c, c.l, c.h]),
        itemStyle: {
          color: TONE_UP,
          color0: TONE_DOWN,
          borderColor: '#ff7b87',
          borderColor0: '#4fe3b0',
          borderWidth: 1,
        },
        z: 3,
      },
      {
        name: 'MA5',
        type: 'line',
        data: movingAverage(candles, 5),
        showSymbol: false,
        lineStyle: { width: 1, color: 'rgba(255,181,71,.9)' },
        z: 4,
      },
      {
        name: 'MA10',
        type: 'line',
        data: movingAverage(candles, 10),
        showSymbol: false,
        lineStyle: { width: 1, color: 'rgba(143,180,255,.85)' },
        z: 4,
      },
      {
        name: '成交量',
        type: 'bar',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: volume,
        barMaxWidth: 8,
        z: 2,
      },
    ],
  };
}

async function renderChart() {
  if (!state.detail) return;
  $minuteRange.hidden = state.tab !== 'minute';
  const { secid } = state.detail;
  const chart = ensureChart();
  $chartHint.hidden = true;

  if (state.tab === 'minute') {
    let q = state.quotes.get(secid);
    if (!q) {
      try {
        q = await getJSON(`/api/trends?secid=${encodeURIComponent(secid)}`);
        state.quotes.set(secid, q);
      } catch (err) {
        $chartHint.hidden = false;
        $chartHint.textContent = `分时取数失败：${err.message}`;
        return;
      }
    }
    const all = Array.isArray(q.points) ? q.points : [];
    if (!state.minuteRange.from || !state.minuteRange.to) {
      const axis = axisTimesFor(q).map((time) => ({ time }));
      state.minuteRange = { ...presetRange(axis, 'all'), preset: 'all' };
    }
    let points = slicePoints(all, state.minuteRange.from, state.minuteRange.to);
    if (!points.length) {
      points = all;
      setMinuteHint('这个区间里没有分时数据，先按全天显示', true);
    } else {
      setMinuteHint(`${points[0].time}–${points[points.length - 1].time} · ${points.length} 个点`);
    }
    syncMinuteRangeUi(q);
    chart.clear();
    chart.setOption(minuteOption(q, points), true);
    renderDetailMeta(q);
    return;
  }

  const key = `${secid}:${state.tab}`;
  let k = state.kline.get(key);
  if (!k) {
    $chartHint.hidden = false;
    $chartHint.textContent = '读取中…';
    try {
      k = await getJSON(`/api/kline?secid=${encodeURIComponent(secid)}&period=${state.tab}&adjust=none`);
      state.kline.set(key, k);
    } catch (err) {
      $chartHint.textContent = `取数失败：${err.message}`;
      return;
    }
    $chartHint.hidden = true;
  }
  chart.clear();
  chart.setOption(klineOption(k, state.tab), true);
  $dMeta.textContent = `${k.periodLabel} · ${k.count} 根 · ${k.from} 至 ${k.to}`;
}

function setMinuteHint(text, isError = false) {
  $mHint.textContent = text;
  $mHint.classList.toggle('error', Boolean(isError));
}

/** 把当前范围同步到输入框和快捷按钮上 */
function syncMinuteRangeUi(q) {
  const points = q?.points ?? [];
  const { from, to, preset } = state.minuteRange;
  $mFrom.value = from || points[0]?.time || '';
  $mTo.value = to || points[points.length - 1]?.time || '';
  for (const b of $minutePresets.querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.span === preset);
  }
}

function applyMinuteRange() {
  const q = state.detail && state.quotes.get(state.detail.secid);
  if (!q) return;
  const from = $mFrom.value || q.points[0]?.time || '';
  const to = $mTo.value || q.points[q.points.length - 1]?.time || '';
  if (from > to) {
    setMinuteHint('起点比终点晚，换一下顺序', true);
    return;
  }
  if (!slicePoints(q.points, from, to).length) {
    setMinuteHint('这个区间里没有数据', true);
    return;
  }
  state.minuteRange = { from, to, preset: '' };
  renderChart();
}

function renderDetailMeta(q) {
  const d = decimalsOf(q);
  const bits = [
    `昨收 ${fmt(q.preClose, d)}`,
    `今开 ${fmt(q.open, d)}`,
    `最高 ${fmt(q.high, d)}`,
    `最低 ${fmt(q.low, d)}`,
    `涨跌 ${signed(q.change, d)}`,
    `数据 ${q.date} 15:00`,
  ];
  $dMeta.textContent = bits.join('　·　');
}

function fillDetailHead(item, q) {
  const d = decimalsOf(q);
  $dName.textContent = q?.symbol?.name || item.name || item.code || item.secid;
  $dCode.textContent = q?.symbol?.code || item.code || '';
  if (q) {
    $dPrice.textContent = fmt(q.last, d);
    $dChg.textContent = `${signed(q.change, d)}　${signed(q.changePct, 2)}%`;
    $dChg.className = `d-chg ${toneClass(q.changePct)}`;
  } else {
    $dPrice.textContent = '—';
    $dChg.textContent = '—';
    $dChg.className = 'd-chg flat';
  }
}

async function openDetail(secid) {
  const item = state.items.find((it) => it.secid === secid) || { secid, code: '', name: '' };
  state.detail = { secid, item };
  state.tab = 'minute';
  state.minuteRange = { from: '', to: '', preset: 'all' };
  for (const btn of $tabSeg.querySelectorAll('button')) btn.classList.toggle('on', btn.dataset.tab === 'minute');
  showView('detail');
  document.title = `${item.name || item.code || '详情'} · 自选`;
  fillDetailHead(item, state.quotes.get(secid));
  $dMeta.textContent = '';
  await renderChart();
  // 分时数据回来后把头部补上（列表页可能还没取到）
  const q = state.quotes.get(secid);
  if (q) fillDetailHead(item, q);
}

function showList() {
  state.detail = null;
  showView('list');
  document.title = '自选 · 应用台';
}

/* ---------------- 添加 ---------------- */

const $dialog = $('add-dialog');
const $addInput = $('add-input');
const $addHint = $('add-hint');
const $addResults = $('add-results');
let searchTimer = null;
let searchSeq = 0;

function setAddHint(text, tone = '') {
  $addHint.textContent = text;
  $addHint.dataset.tone = tone;
}

function closeDialog() {
  if ($dialog.open) $dialog.close();
  $addResults.innerHTML = '';
  $addInput.value = '';
}

async function addSymbol(item) {
  try {
    const res = await fetch('/api/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secid: item.secid,
        code: item.code || '',
        name: item.name || '',
        market: item.market ?? null,
      }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '添加失败');
    state.items = data.items || [];
    state.kline.delete(`${item.secid}:day`);
    closeDialog();
    renderList();
    await Promise.all(state.items.map((it) => loadQuote(it)));
    $listNote.textContent = data.duplicate ? '这个标的已经在自选里了' : `已添加 ${item.name || item.code}`;
  } catch (err) {
    setAddHint(`添加失败：${err.message}`, 'error');
  }
}

function renderResults(items) {
  $addResults.innerHTML = '';
  if (!items.length) {
    setAddHint('没搜到，换个名字或直接输代码试试');
    return;
  }
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const code = document.createElement('span');
    code.className = 'r-code';
    code.textContent = item.code || '';
    const name = document.createElement('span');
    name.className = 'r-name';
    name.textContent = item.name || '';
    const type = document.createElement('span');
    type.className = 'r-type';
    type.textContent = item.market === 116 ? '港股' : item.market === 105 ? '美股' : item.type || '';
    btn.append(code, name, type);
    btn.addEventListener('click', () => addSymbol(item));
    $addResults.append(btn);
  }
  setAddHint(`找到 ${items.length} 个，点一下加入自选`);
}

async function searchSymbols(q) {
  const seq = (searchSeq += 1);
  try {
    const data = await getJSON(`/api/suggest?q=${encodeURIComponent(q)}`);
    if (seq !== searchSeq) return;
    renderResults(data.items || []);
  } catch (err) {
    setAddHint(`搜索失败：${err.message}`, 'error');
  }
}

/* ---------------- 路由与事件 ---------------- */

function route() {
  const m = location.hash.match(/^#\/s\/(.+)$/);
  if (m) openDetail(decodeURIComponent(m[1]));
  else showList();
}

function bind() {
  $('add-btn').addEventListener('click', () => {
    $addResults.innerHTML = '';
    $addInput.value = '';
    setAddHint('输入两个字以上开始搜索；也可以直接把大写代码贴进来。');
    $dialog.showModal();
    $addInput.focus();
  });
  $('refresh-btn').addEventListener('click', () => {
    state.kline.clear();
    state.quotes.clear();
    loadWatchlist();
  });
  $('back-to-list').addEventListener('click', () => {
    location.hash = '';
  });
  $tabSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    for (const b of $tabSeg.querySelectorAll('button')) b.classList.toggle('on', b === btn);
    state.tab = btn.dataset.tab;
    renderChart();
  });
  $minutePresets.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-span]');
    if (!btn) return;
    const q = state.detail && state.quotes.get(state.detail.secid);
    if (!q) return;
    // 「最后1小时」按已经走出来的数据算；上午/下午/全天按整段交易时间算
    const base = btn.dataset.span === 'tail' ? q.points : axisTimesFor(q).map((time) => ({ time }));
    const range = presetRange(base, btn.dataset.span, 60);
    state.minuteRange = { ...range, preset: btn.dataset.span };
    renderChart();
  });
  $('m-apply').addEventListener('click', applyMinuteRange);
  for (const input of [$mFrom, $mTo]) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyMinuteRange();
      }
    });
  }
  $addInput.addEventListener('input', () => {
    const q = $addInput.value.trim();
    if (searchTimer) clearTimeout(searchTimer);
    if (q.length < 2) {
      $addResults.innerHTML = '';
      setAddHint('输入两个字以上开始搜索；也可以直接把大写代码贴进来。');
      return;
    }
    searchTimer = setTimeout(() => searchSymbols(q), 220);
  });
  $addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = $addResults.querySelector('button');
      if (first) first.click();
    }
  });
  window.addEventListener('hashchange', route);
}

bind();
loadWatchlist().then(route);
