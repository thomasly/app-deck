import { normalizeDate, QUICK_SPANS, quickRangeDates, resolveDateRange, shiftMonths } from './ranges.mjs';
import { padRange, resolveNumericRange } from './axes.mjs';
import { percentForRange, visibleRangeFromPercent, zoomPercentForBars } from './zoom.mjs';
import {
  compileFormula,
  fitCoefficients,
  formatCoefficient,
  parseFormula,
  stepForCoefficient,
} from './fit.mjs';

const el = (id) => document.getElementById(id);
const $chart = el('chart');
const $metaName = el('meta-name');
const $metaTag = el('meta-tag');
const $hint = el('formula-hint');
const $coefs = el('coefs');
const $stats = el('stats');
const $windowLabel = el('window-label');
const $formula = el('formula-input');
const $symbol = el('symbol-input');
const $suggest = el('suggest-list');

const state = {
  candles: [],
  meta: null,
  period: 'day',
  mode: 'kline',
  adjust: '',
  yAxis: null,      // 手动锁定的纵轴范围 {min,max}，null = 自动
  xAuto: true,      // 横轴是否跟着默认规则（true 时缩放不锁定）
  rangeMode: 'visible',   // visible | custom（custom 由下面两项决定）
  rangeSpan: null,        // 快捷区间：'1m' | '1y' | '3y' | null
  rangeFrom: '',          // 手动填的起止日期（YYYY-MM-DD）
  rangeTo: '',
  rangeWindow: null,      // 日期解析后落到K线下标的窗口；null = 跟着可见区间走
  yRange: null,
  visible: { start: 0, end: 0 },
  fitWindow: null,
  formula: null,
  compiled: null,
  values: new Map(),
  fitted: new Map(),
  fit: null,
  fitTimer: null,
  fitting: false,
  selectedSecid: null,
  requestSeq: 0,
  presets: [],            // 服务端返回的存档摘要
  presetId: null,         // 当前正在编辑的存档（再次保存会覆盖它）
};

let chart = null;
let curveTimer = null;

/* ------------------------------------------------------------------ 图表 */

function shortDate(d) {
  return d ? d.slice(2) : '';
}

function priceDigits() {
  const dec = state.meta?.decimal;
  if (Number.isFinite(dec)) return Math.max(2, dec);
  return 2;
}

function fmtPrice(v) {
  if (!Number.isFinite(v)) return '—';
  return v.toFixed(priceDigits());
}

function initChart() {
  chart = echarts.init($chart, null, { renderer: 'canvas' });
  chart.on('datazoom', (evt) => {
    if (!state.candles.length) return;
    readVisible(evt);
    applyYRange();
    updateFitBadge();
    syncXAxisInputs();
    // 手选了区间就不要让缩放把日期框改掉，只更新窗口提示
    if (state.rangeWindow) {
      updateWindowLabel();
      return;
    }
    syncRangeUI();
    updateWindowLabel();
    scheduleAutoRefit();
  });
  window.addEventListener('resize', () => resizeChart());
  // 盒子自己变小变大（比如下方控件换行、窗口变窄）时也要跟着重排，不然画布会被裁掉
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => resizeChart());
    ro.observe($chart.parentElement || $chart);
  }
  // 页面整体布局落定之后再量一次，避免首屏尺寸算错
  requestAnimationFrame(() => resizeChart());
}

let resizeTimer = null;
let lastBox = { w: 0, h: 0 };

/** 图表容器尺寸变了才 resize，并且把纵向范围按新可见区重算一次，防止曲线或蜡烛被切边 */
function resizeChart() {
  if (!chart) return;
  queueResize();
}

function queueResize() {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeTimer = null;
    if (!chart) return;
    const box = $chart.parentElement || $chart;
    const w = Math.round(box.clientWidth);
    const h = Math.round(box.clientHeight);
    if (w < 40 || h < 40) return;
    if (w === lastBox.w && h === lastBox.h) return;
    lastBox = { w, h };
    chart.resize({ width: w, height: h });
    // 重新量完再校一次纵轴，避免刻度被裁
    if (state.candles.length) {
      applyYRange();
      if (!state.rangeWindow) syncRangeUI();
      syncXAxisInputs();
    }
  }, 60);
}

function initialZoomPercent(n, bars) {
  return zoomPercentForBars(n, bars);
}

function barsForPeriod() {
  if (state.period === 'week') return 120;
  if (state.period === 'month') return 72;
  return 250;
}

function buildOption() {
  const candles = state.candles;
  const dates = candles.map((c) => c.d);
  const isKline = state.mode === 'kline';
  const digits = priceDigits();

  const series = isKline
    ? [
        {
          type: 'candlestick',
          id: 'price',
          name: '价格',
          data: candles.map((c) => [c.o, c.c, c.l, c.h]),
          itemStyle: {
            color: '#ff5d6c',
            color0: '#35d39a',
            borderColor: '#ff7b87',
            borderColor0: '#4fe3b0',
            borderWidth: 1,
          },
          barMaxWidth: 12,
          large: candles.length > 3000,
          largeThreshold: 3000,
          z: 2,
        },
      ]
    : [
        {
          type: 'line',
          id: 'price',
          name: '收盘价',
          data: candles.map((c) => c.c),
          symbol: 'none',
          lineStyle: { width: 1.6, color: '#9fb2c8' },
          areaStyle: { color: 'rgba(53,224,255,.07)' },
          z: 2,
        },
      ];

  const inWindow = { type: 'line', id: 'fit-in', name: '拟合曲线', data: fitCurveArray(true), symbol: 'none', connectNulls: false, lineStyle: { width: 2.4, color: '#ffb547', shadowColor: 'rgba(255,181,71,.45)', shadowBlur: 10 }, itemStyle: { color: '#ffb547' }, emphasis: { disabled: true }, z: 5 };
  const outWindow = { type: 'line', id: 'fit-out', name: '拟合曲线（窗口外延伸）', data: fitCurveArray(false), symbol: 'none', connectNulls: false, lineStyle: { width: 1.5, type: 'dashed', color: 'rgba(255,181,71,.55)' }, itemStyle: { color: 'rgba(255,181,71,.55)' }, emphasis: { disabled: true }, z: 4 };

  // 拟合曲线不参与裁剪：按全量长度喂给 ECharts，靠 null 断开。
  // 之前只给窗口内的点，缩放后 visible 与 fitWindow 不一致时曲线会被截断/跑出画布。
  series.push(outWindow, inWindow);

  const zoom = initialZoomPercent(candles.length, barsForPeriod());
  const xAxis = makeXAxis(dates);
  const dataZoom = makeDataZoom(zoom);
  const yAxis = makeYAxis(digits);

  return {
    animation: false,
    textStyle: { fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif', color: '#dfe8f4' },
    grid: { left: 62, right: 62, top: 18, bottom: 54 },
    xAxis,
    yAxis,
    dataZoom,
    tooltip: makeTooltip(),
    series,
  };
}

function makeXAxis(dates) {
  return {
    type: 'category',
    data: dates,
    boundaryGap: true,
    axisLine: { lineStyle: { color: '#1c2635' } },
    axisTick: { show: false },
    axisLabel: {
      color: '#7f92b3',
      fontSize: 11,
      hideOverlap: true,
      formatter: (v) => shortDate(v),
      margin: 10,
    },
    splitLine: { show: false },
  };
}

function makeYAxis(digits) {
  // 手动锁定了纵轴就用它；否则用自动算出来的范围
  const range = state.yAxis ?? state.yRange;
  return {
    type: 'value',
    // 有明确上下限时不能再用 scale，否则 ECharts 会自己重算
    scale: !range,
    min: range && range.min !== null && range.min !== undefined ? range.min : undefined,
    max: range && range.max !== null && range.max !== undefined ? range.max : undefined,
    position: 'right',
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      color: '#7f92b3',
      fontSize: 11,
      margin: 8,
      formatter: (v) => (Math.abs(v) >= 10000 ? v.toFixed(0) : v.toFixed(digits)),
    },
    splitLine: { lineStyle: { color: '#1b2534' } },
    splitNumber: 5,
  };
}

/** 让纵轴缩放到“当前可见区间”的价格范围，远端那段历史不会把近期压成一条线 */
function applyYRange() {
  // 手动锁定了纵轴就别被自动范围覆盖
  if (state.yAxis) {
    chart.setOption({ yAxis: { min: state.yAxis.min ?? undefined, max: state.yAxis.max ?? undefined, scale: false } });
    updateFitBadge();
    return;
  }
  const { start, end } = state.visible;
  const rows = state.candles.slice(start, end + 1);
  const values = [];
  for (const c of rows) {
    values.push(c.h, c.l);
  }
  // 拟合曲线（窗口内的实线 + 窗口外的虚线）都要算进纵向范围，
  // 否则曲线会被画布切掉一截，看起来像“显示不完整”
  const fitIn = fitCurveArray(true);
  const fitOut = fitCurveArray(false);
  for (let i = start; i <= end; i += 1) {
    for (const arr of [fitIn, fitOut]) {
      const v = arr[i];
      if (typeof v === 'number' && Number.isFinite(v)) values.push(v);
    }
  }
  if (!values.length) {
    state.yRange = null;
    return;
  }
  // 用循环求极值，历史特别长的标的也不会因为参数太多而出问题
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    state.yRange = null;
    return;
  }
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const padded = padRange(min, max);
  state.yRange = padded;
  chart.setOption({ yAxis: { min: state.yRange.min, max: state.yRange.max, scale: false } });
  updateFitBadge();
}

/** 图表左上角提示：拟合窗口有哪一段落在屏幕上，方便知道窗口外的虚线是什么意思 */
function updateFitBadge() {
  const badge = el('chart-badge');
  if (!badge) return;
  if (!state.fitWindow) {
    badge.hidden = true;
    return;
  }
  const { start, end } = state.fitWindow;
  const { start: vStart, end: vEnd } = state.visible;
  const overlapStart = Math.max(start, vStart);
  const overlapEnd = Math.min(end, vEnd);
  const from = state.candles[overlapStart]?.d ?? '';
  const to = state.candles[overlapEnd]?.d ?? '';
  if (overlapEnd >= overlapStart) {
    badge.innerHTML = `<b>拟合窗口</b> ${from} → ${to}`;
    badge.hidden = false;
  } else {
    badge.innerHTML = '<b>拟合窗口不在当前可见范围</b>';
    badge.hidden = false;
  }
}

function makeDataZoom(zoom) {
  return [
    { type: 'inside', xAxisIndex: 0, start: zoom.start, end: zoom.end, filterMode: 'filter' },
    {
      type: 'slider',
      xAxisIndex: 0,
      height: 16,
      bottom: 12,
      start: zoom.start,
      end: zoom.end,
      filterMode: 'filter',
      borderColor: '#1c2635',
      fillerColor: 'rgba(53,224,255,.22)',
      handleSize: '90%',
      handleStyle: { color: '#0a1017', borderColor: '#35e0ff', shadowColor: 'rgba(53,224,255,.5)', shadowBlur: 8 },
      textStyle: { color: '#7f92b3', fontSize: 10 },
      labelFormatter: (idx, value) => (value ? shortDate(value) : ''),
    },
  ];
}

function makeTooltip() {
  return {
    trigger: 'axis',
    axisPointer: { type: 'cross', crossStyle: { color: '#2b3a4d' }, label: { show: false } },
    backgroundColor: 'rgba(9,14,22,.96)',
    borderColor: '#23303f',
    borderWidth: 1,
    textStyle: { color: '#dfe8f4', fontSize: 12 },
    extraCssText: 'box-shadow:0 16px 40px rgba(0,0,0,.55);border-radius:8px;padding:8px 10px;',
    formatter: tooltipFormatter,
  };
}

/**
 * 算出整段历史上的拟合曲线。
 * inWindow=true 只给拟合窗口内的点，false 给窗口外的点（作为虚线延伸）。
 * x 以拟合窗口两端为 0 和 1，所以窗口外的 x 会小于 0 或大于 1。
 */
function fitCurveArray(inWindow) {
  const n = state.candles.length;
  const out = new Array(n).fill(null);
  if (!state.compiled || !state.fitWindow) return out;
  const { start, end } = state.fitWindow;
  if (end <= start) return out;
  const params = paramValues();
  const N = end - start + 1;
  for (let i = 0; i < n; i += 1) {
    const inside = i >= start && i <= end;
    if (inside !== inWindow) continue;
    const x = (i - start) / (end - start);
    const t = i - start;
    const v = state.compiled.eval(x, t, N, params);
    out[i] = v;
  }
  return out;
}

function dateIndex(value) {
  // 缩放会过滤数据，dataIndex 未必等于原始下标；用日期反查最稳
  if (!state.dateMap || state.dateMapFor !== state.candles) {
    state.dateMap = new Map(state.candles.map((c, i) => [c.d, i]));
    state.dateMapFor = state.candles;
  }
  return state.dateMap.get(value);
}

function tooltipFormatter(params) {
  const list = Array.isArray(params) ? params : [params];
  if (!list.length) return '';
  const first = list[0];
  const byDate = first.axisValue !== undefined ? dateIndex(String(first.axisValue)) : undefined;
  const idx = Number.isInteger(byDate) ? byDate : first.dataIndex;
  const c = state.candles[idx];
  if (!c) return '';
  const rows = [];
  rows.push(`<div style="font-size:12px;color:#8fa1bb;margin-bottom:3px">${c.d}</div>`);
  const up = (c.c ?? 0) >= (c.o ?? 0);
  const color = up ? '#ff5d6c' : '#35d39a';
  const change = c.chgPct === null || c.chgPct === undefined ? '' : ` ${c.chgPct > 0 ? '+' : ''}${c.chgPct.toFixed(2)}%`;
  rows.push(`<div style="display:flex;justify-content:space-between;gap:18px"><span>收盘</span><b style="color:${color}">${fmtPrice(c.c)}${change}</b></div>`);
  rows.push(`<div style="display:flex;justify-content:space-between;gap:18px;color:#8fa1bb"><span>开 / 高 / 低</span><span>${fmtPrice(c.o)} / ${fmtPrice(c.h)} / ${fmtPrice(c.l)}</span></div>`);
  if (state.compiled && state.fitWindow && idx >= 0) {
    const paramsArr = paramValues();
    const { start, end } = state.fitWindow;
    const x = (idx - start) / (end - start);
    const v = state.compiled.eval(x, idx - start, end - start + 1, paramsArr);
    if (v !== null) {
      const outside = idx < start || idx > end ? '（窗口外推算）' : '';
      const diff = v - c.c;
      rows.push(`<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;padding-top:4px;border-top:1px solid #1b2534"><span style="color:#ffb547">拟合值${outside}</span><b style="color:#ffb547">${fmtPrice(v)}<span style="color:#7f92b3;font-weight:400"> (${diff >= 0 ? '+' : ''}${diff.toFixed(priceDigits())})</span></b></div>`);
    }
  }
  return rows.join('');
}

function renderChart() {
  if (!chart) initChart();
  if (!state.candles.length) {
    chart.clear();
    el('chart-empty').hidden = false;
    return;
  }
  el('chart-empty').hidden = true;
  state.yRange = null;
  chart.setOption(buildOption(), true);
  readVisible();
  applyYRange();
  updateFitBadge();
  updateWindowLabel();
  // 日期框要跟着新的可见区间走（用户自己选过的区间保持不动）
  if (!state.rangeWindow) syncRangeUI();
  syncXAxisInputs();
}

/** 横轴那两个日期框始终显示图上现在看得见的那一段 */
function syncXAxisInputs() {
  const n = state.candles.length;
  if (!n) {
    $xStart.value = '';
    $xEnd.value = '';
    return;
  }
  const { start, end } = state.visible;
  const first = state.candles[0].d;
  const last = state.candles[n - 1].d;
  $xStart.min = first;
  $xStart.max = last;
  $xEnd.min = first;
  $xEnd.max = last;
  $xStart.value = state.candles[start]?.d ?? first;
  $xEnd.value = state.candles[end]?.d ?? last;
}

function readVisible(evt) {
  const n = state.candles.length;
  if (!chart || !n) return;
  // 交互事件的参数里直接带百分比，优先用它；没有就退回读图表当前的配置
  const batch = evt && Array.isArray(evt.batch) ? evt.batch[0] : evt;
  const opt = chart.getOption();
  const dz = (opt.dataZoom || [])[0] || {};
  const pick = (a, b) => (Number.isFinite(a) ? a : b);
  const startPct = pick(batch?.start, Array.isArray(dz.start) ? dz.start[0] : dz.start);
  const endPct = pick(batch?.end, Array.isArray(dz.end) ? dz.end[0] : dz.end);
  state.visible = visibleRangeFromPercent(n, startPct, endPct);
}

function currentWindow() {
  if (!state.candles.length) return { start: 0, end: 0 };
  // 用户指定了区间就用它；否则跟着图上可见的一段走
  if (state.rangeWindow) return { ...state.rangeWindow };
  return { ...state.visible };
}

/* ------------------------------------------------------------------ 拟合区间 */

const $startDate = el('start-date');
const $endDate = el('end-date');
const $rangeHint = el('range-hint');
const $quickRange = el('quick-range');

function fmtRangeHint(win, extra = '') {
  if (!win || !state.candles.length) return '区间：—';
  const from = state.candles[win.start]?.d ?? '—';
  const to = state.candles[win.end]?.d ?? '—';
  return `区间：${from} → ${to}，共 ${win.end - win.start + 1} 根${extra}`;
}

function setRangeHint(text, isError = false) {
  $rangeHint.textContent = text;
  $rangeHint.classList.toggle('error', Boolean(isError));
}

/** 把日期框里的内容落到下标窗口；无效就返回 null */
function windowFromInputs() {
  return resolveDateRange(state.candles, $startDate.value, $endDate.value);
}

/** 同步界面：日期框、快捷按钮选中态、区间说明 */
function syncRangeUI(extra = '') {
  const n = state.candles.length;
  if (!n) {
    setRangeHint('区间：—');
    return;
  }
  const win = currentWindow();
  const first = state.candles[0].d;
  const last = state.candles[n - 1].d;
  $startDate.min = first;
  $startDate.max = last;
  $endDate.min = first;
  $endDate.max = last;
  if (state.rangeWindow) {
    $startDate.value = state.candles[state.rangeWindow.start].d;
    $endDate.value = state.candles[state.rangeWindow.end].d;
  } else {
    $startDate.value = state.candles[state.visible.start].d;
    $endDate.value = state.candles[state.visible.end].d;
  }
  for (const btn of $quickRange.querySelectorAll('button')) {
    btn.classList.toggle('on', btn.dataset.span === state.rangeSpan);
  }
  setRangeHint(fmtRangeHint(win, extra));
}

/** 把图表缩放到某个下标窗口，让用户一眼看到选定的那一段 */
function zoomToWindow(win) {
  if (!chart || !state.candles.length || !win) return;
  // 两端各多留 1 根：不然蜡烛正好压在边框上，看起来像被“吃掉”半截
  const n = state.candles.length;
  const padded = { start: Math.max(0, win.start - 1), end: Math.min(n - 1, win.end + 1) };
  const { start, end } = percentForRange(n, padded);
  chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 0, start, end });
  chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 1, start, end });
}

/** 应用一段日期区间（快捷或手输），随后按新窗口重算 */
function applyRange({ refit = true, zoom = true } = {}) {
  const win = windowFromInputs();
  if (!win) {
    state.rangeWindow = null;
    setRangeHint('这个区间里没有交易日，换一段日期试试', true);
    return false;
  }
  const requestedFrom = normalizeDate($startDate.value);
  const requestedTo = normalizeDate($endDate.value);
  state.rangeWindow = { start: win.start, end: win.end };
  state.rangeFrom = state.candles[win.start].d;
  state.rangeTo = state.candles[win.end].d;
  state.rangeMode = 'custom';
  const notes = [];
  if (win.swapped) notes.push('起止写反了，已自动对调');
  if (requestedFrom && requestedFrom !== state.rangeFrom) notes.push('起点已对齐到最近的交易日');
  if (requestedTo && requestedTo !== state.rangeTo) notes.push('终点已对齐到最近的交易日');
  syncRangeUI(notes.length ? `（${notes.join('，')}）` : '');
  if (zoom) zoomToWindow(win);
  updateWindowLabel();
  if (refit && state.compiled && state.compiled.paramNames.length) runFit();
  return true;
}

/** 快捷区间：以最新一根K线为终点往回想 */
function applyQuickSpan(span) {
  const dates = quickRangeDates(state.candles, span);
  if (!dates) return;
  state.rangeSpan = span;
  $startDate.value = dates.start;
  $endDate.value = dates.end;
  applyRange();
}

/** 用图上当前可见的一段做拟合区间 */
function applyVisibleRange() {
  if (!state.candles.length) return;
  state.rangeMode = 'visible';
  state.rangeSpan = null;
  state.rangeWindow = null;
  state.rangeFrom = '';
  state.rangeTo = '';
  $startDate.value = state.candles[state.visible.start].d;
  $endDate.value = state.candles[state.visible.end].d;
  syncRangeUI();
  updateWindowLabel();
  if (state.compiled && state.compiled.paramNames.length) runFit();
}

/** 用全部历史做拟合区间 */
function applyAllRange() {
  if (!state.candles.length) return;
  state.rangeMode = 'custom';
  state.rangeSpan = null;
  state.rangeWindow = { start: 0, end: state.candles.length - 1 };
  state.rangeFrom = state.candles[0].d;
  state.rangeTo = state.candles[state.candles.length - 1].d;
  syncRangeUI();
  updateWindowLabel();
  if (state.compiled && state.compiled.paramNames.length) runFit();
}

/* ------------------------------------------------------------------ 存档 */

const $presetName = el('preset-name');
const $presetSelect = el('preset-select');
const $presetHint = el('preset-hint');

function setPresetHint(text, tone = '') {
  $presetHint.textContent = text;
  $presetHint.classList.toggle('error', tone === 'error');
  $presetHint.classList.toggle('ok', tone === 'ok');
}

/** 当前面板能落到存档里的内容 */
function currentPresetPayload(id = null) {
  const values = {};
  for (const [name, v] of state.values.entries()) {
    if (Number.isFinite(v)) values[name] = v;
  }
  const metrics = computeMetrics();
  return {
    id: state.presetId ?? id,
    name: $presetName.value.trim() || defaultPresetName(),
    symbol: {
      secid: state.meta?.secid ?? '',
      code: state.meta?.code ?? '',
      name: state.meta?.name ?? '',
      market: state.meta?.market ?? null,
    },
    period: state.period,
    adjust: state.adjust,
    formula: $formula.value.trim(),
    values,
    range: {
      from: state.candles[state.fitWindow?.start ?? state.visible.start]?.d ?? '',
      to: state.candles[state.fitWindow?.end ?? state.visible.end]?.d ?? '',
    },
    metrics: metrics ? { r2: metrics.r2, rmse: metrics.rmse, mae: metrics.mae } : {},
  };
}

function defaultPresetName() {
  const name = state.meta?.name || state.meta?.code || '未取数';
  return `${name} · ${$formula.value.trim().slice(0, 40)}`;
}

/** 把服务端返回的摘要填进下拉框 */
function renderPresetOptions(items) {
  state.presets = items || [];
  const keep = $presetSelect.value || state.presetId || '';
  $presetSelect.innerHTML = '';
  if (!state.presets.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '（还没有存档）';
    $presetSelect.append(opt);
    return;
  }
  for (const p of state.presets) {
    const opt = document.createElement('option');
    opt.value = p.id;
    const r2 = Number.isFinite(p.metrics?.r2) ? ` · R² ${p.metrics.r2.toFixed(3)}` : '';
    const saved = p.savedAt ? p.savedAt.slice(0, 10) : '';
    opt.textContent = `${p.name}（${p.symbol?.name || p.symbol?.code || '—'} · ${p.formula}${r2} · ${saved}）`;
    $presetSelect.append(opt);
  }
  if (keep && state.presets.some((p) => p.id === keep)) $presetSelect.value = keep;
}

async function fetchPresets() {
  try {
    const res = await fetch('/api/presets');
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '读取存档失败');
    renderPresetOptions(data.items);
  } catch (err) {
    setPresetHint(`存档读取失败：${err.message}`, 'error');
  }
}

async function savePreset() {
  if (!state.candles.length || !state.meta) {
    setPresetHint('先取一个标的再保存', 'error');
    return;
  }
  const formula = $formula.value.trim();
  if (!formula) {
    setPresetHint('核函数还是空的', 'error');
    return;
  }
  const payload = currentPresetPayload();
  try {
    const res = await fetch('/api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '保存失败');
    state.presetId = data.item.id;
    renderPresetOptions(data.items);
    $presetSelect.value = data.item.id;
    setPresetHint(payload.id ? '已更新这条存档' : '已保存', 'ok');
  } catch (err) {
    setPresetHint(`保存失败：${err.message}`, 'error');
  }
}

/** 载入一条存档：标的、周期、复权、区间、表达式、系数一起恢复 */
async function loadPreset() {
  const id = $presetSelect.value;
  if (!id) {
    setPresetHint('还没有可载入的存档', 'error');
    return;
  }
  try {
    const res = await fetch(`/api/presets/${encodeURIComponent(id)}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '读取失败');
    const p = data.item;

    // 先把标的和周期恢复到位，再回填表达式与系数
    state.period = p.period || 'day';
    state.adjust = p.adjust || '';
    if (p.symbol?.secid) state.selectedSecid = p.symbol.secid;
    if (p.symbol?.code) $symbol.value = p.symbol.code;
    for (const btn of document.querySelectorAll('#period-seg button')) {
      btn.classList.toggle('on', btn.dataset.period === state.period);
    }
    el('adjust-select').value = p.adjust || '';
    state.presetId = p.id;
    $presetName.value = p.name || '';

    // 先记住存档里的区间和系数，等数据回来再用——loadSymbol 会清掉这些字段
    const wantRange = p.range?.from && p.range?.to ? { ...p.range } : null;
    const wantValues = { ...(p.values || {}) };
    const wantFormula = p.formula || '';

    await loadSymbol();

    // loadSymbol 已经刷新了标签，这里再按存档补一次，防止两边不一致
    if (p.symbol?.code) $symbol.value = p.symbol.code;

    $formula.value = wantFormula;
    state.fit = null;
    state.fitWindow = null;
    state.fitted = new Map();
    readFormula();
    state.values = new Map();
    for (const [name, v] of Object.entries(wantValues)) {
      if (Number.isFinite(v)) state.values.set(name, v);
    }
    renderCoefficients();
    state.presetId = p.id;

    // 存档里带了日期区间就按它来
    if (wantRange) {
      $startDate.value = wantRange.from;
      $endDate.value = wantRange.to;
      state.rangeSpan = null;
      if (!applyRange({ refit: false })) setPresetHint('存档里的区间已失效，按默认区间显示', 'error');
    }
    // 载入的系数是算好的，直接把曲线和指标画出来，不必重新拟合
    restoreLoadedFit();
    refreshCurve();
    updateWindowLabel();
    setPresetHint(`已载入：${p.name}`, 'ok');
  } catch (err) {
    setPresetHint(`载入失败：${err.message}`, 'error');
  }
}

/** 载入存档后：把拟合窗口对齐到当前区间，让已保存的系数直接画出曲线和指标 */
function restoreLoadedFit() {
  if (!state.candles.length || !state.compiled) return;
  const win = currentWindow();
  if (win.end <= win.start) return;
  state.fitWindow = { ...win };
  // 没有真实拟合过程，只用一个占位对象让统计区能区分「这次是载入的」
  state.fit = {
    paramNames: state.compiled.paramNames,
    params: state.compiled.paramNames.map((name) => state.values.get(name) ?? 0),
    iterations: 0,
    startsTried: 0,
    elapsedMs: 0,
    loaded: true,
    window: { ...win },
  };
}

async function deletePreset() {
  const id = $presetSelect.value;
  if (!id) {
    setPresetHint('先在下拉框里选一条存档', 'error');
    return;
  }
  const name = state.presets.find((p) => p.id === id)?.name ?? '这条存档';
  if (!window.confirm(`确定删除「${name}」吗？删掉就找不回来了。`)) return;
  try {
    const res = await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '删除失败');
    if (state.presetId === id) state.presetId = null;
    renderPresetOptions(data.items);
    setPresetHint(`已删除「${name}」`, 'ok');
  } catch (err) {
    setPresetHint(`删除失败：${err.message}`, 'error');
  }
}

const $tweakBars = el('tweak-bars');
const $axisHint = el('axis-hint');

function setAxisHint(text, isError = false) {
  $axisHint.textContent = text;
  $axisHint.classList.toggle('error', Boolean(isError));
}

const $tweakHint = el('tweak-hint');

function setTweakHint(text, isError = false) {
  $tweakHint.textContent = text;
  $tweakHint.classList.toggle('error', Boolean(isError));
}

/** 强行走“自定义区间”，这样缩放不会反过来改掉它 */
function lockCustomWindow(win) {
  state.rangeMode = 'custom';
  state.rangeSpan = null;
  state.rangeWindow = { start: win.start, end: win.end };
  state.rangeFrom = state.candles[win.start].d;
  state.rangeTo = state.candles[win.end].d;
}

/**
 * 按根数收放拟合窗口。
 * edge: 'start' | 'end'；delta: 正数=把窗口拉长，负数=把窗口缩短
 * （对起点来说，往左移是拉长，往右移是缩短）
 */
function nudgeWindow(edge, delta) {
  if (!state.candles.length) return;
  const win = currentWindow();
  const n = state.candles.length;
  const next = { ...win };
  const bars = Math.round(Number($tweakBars.value));
  if (!Number.isFinite(bars) || bars <= 0) {
    setTweakHint('先在「根」里填一个大于 0 的数字', true);
    return;
  }
  // 对起点：往左移是加头（窗口变长），往右移是去头（窗口变短）
  // 对终点：往右移是加尾（窗口变长），往左移是去尾（窗口变短）
  if (edge === 'start') {
    next.start = delta < 0 ? next.start + bars : next.start - bars;
  } else {
    next.end = delta < 0 ? next.end - bars : next.end + bars;
  }
  next.start = Math.max(0, Math.min(n - 1, next.start));
  next.end = Math.max(0, Math.min(n - 1, next.end));
  if (next.start > next.end || next.end - next.start + 1 < 3) {
    setTweakHint('缩得太狠了，窗口里至少留 3 根K线', true);
    return;
  }
  // 校验通过才落地成“自定义区间”，避免缩放反过来把改动覆盖掉
  lockCustomWindow(next);
  state.rangeSpan = null;
  syncRangeUI();
  zoomToWindow(next);
  updateWindowLabel();
  setTweakHint(`窗口已改成 ${state.candles[next.start].d} → ${state.candles[next.end].d}，共 ${next.end - next.start + 1} 根`);
  if (state.compiled && state.compiled.paramNames.length) runFit();
}

/* ------------------------------------------------------------------ 坐标轴 */

const $yMin = el('y-min');
const $yMax = el('y-max');
const $xStart = el('x-start-date');
const $xEnd = el('x-end-date');

/** 应用手填的纵轴上下限 */
function applyYAxis() {
  const r = resolveNumericRange($yMin.value, $yMax.value);
  if (!r) {
    state.yAxis = null;
    $yMin.value = '';
    $yMax.value = '';
    applyYRange();
    setAxisHint('纵轴恢复自动');
    return;
  }
  if (r.error) {
    setAxisHint(`纵轴范围有问题：${r.error}`, true);
    return;
  }
  state.yAxis = { min: r.min ?? null, max: r.max ?? null };
  // 单边填了就把另一头补成当前自动范围，避免出现半截空轴
  if (r.partial) {
    const auto = state.yRange;
    if (auto) {
      if (state.yAxis.min === null) state.yAxis.min = auto.min;
      if (state.yAxis.max === null) state.yAxis.max = auto.max;
    }
  }
  if (state.yAxis.min !== null && state.yAxis.max !== null && state.yAxis.min >= state.yAxis.max) {
    setAxisHint('纵轴下限要小于上限', true);
    return;
  }
  $yMin.value = state.yAxis.min ?? '';
  $yMax.value = state.yAxis.max ?? '';
  chart.setOption({ yAxis: { min: state.yAxis.min ?? undefined, max: state.yAxis.max ?? undefined, scale: false } });
  setAxisHint(r.swapped ? '上下限写反了，已自动对调' : '纵轴已锁定');
}

function autoYAxis() {
  state.yAxis = null;
  $yMin.value = '';
  $yMax.value = '';
  applyYRange();
  setAxisHint('纵轴恢复自动');
}

/** 应用手填的横轴起止日期：等于把画布缩放到这一段 */
function applyXAxis() {
  if (!state.candles.length) return;
  const win = resolveDateRange(state.candles, $xStart.value, $xEnd.value);
  if (!win) {
    setAxisHint('横轴这个区间里没有交易日', true);
    return;
  }
  zoomToWindow(win);
  readVisible();
  applyYRange();
  updateFitBadge();
  // 横轴只管“看得见什么”，不改变拟合区间；但如果拟合区间跟着可见区间走，就顺带重算
  if (!state.rangeWindow) {
    syncRangeUI();
    updateWindowLabel();
    scheduleAutoRefit();
  } else {
    updateWindowLabel();
  }
  setAxisHint(`横轴已定位到 ${state.candles[win.start].d} → ${state.candles[win.end].d}`);
}

function autoXAxis() {
  if (!state.candles.length) return;
  const zoom = zoomPercentForBars(state.candles.length, barsForPeriod());
  chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 0, start: zoom.start, end: zoom.end });
  chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 1, start: zoom.start, end: zoom.end });
  readVisible();
  applyYRange();
  updateFitBadge();
  if (!state.rangeWindow) syncRangeUI();
  updateWindowLabel();
  setAxisHint('横轴恢复默认的最近一段');
}

/* ------------------------------------------------------------------ 系数 */

function paramValues() {
  const names = state.compiled ? state.compiled.paramNames : [];
  return names.map((name) => {
    const v = state.values.get(name);
    return Number.isFinite(v) ? v : 0;
  });
}

function readFormula() {
  const text = $formula.value.trim();
  try {
    const parsed = parseFormula(text);
    const compiled = compileFormula(parsed);
    state.formula = parsed;
    state.compiled = compiled;
    const names = compiled.paramNames;
    // 新出现的系数给个默认值，保留已有系数的当前值
    const next = new Map();
    for (const name of names) {
      const prev = state.values.get(name);
      const fitted = state.fitted.get(name);
      next.set(name, Number.isFinite(prev) ? prev : Number.isFinite(fitted) ? fitted : null);
    }
    state.values = next;
    renderCoefficients();
    setHint(`识别到 ${names.length} 个系数：${names.join('、')}`);
    scheduleCurveUpdate();
    return true;
  } catch (err) {
    state.compiled = null;
    state.formula = null;
    renderCoefficients();
    setHint(err.message, true);
    return false;
  }
}

function setHint(text, isError = false) {
  $hint.textContent = text;
  $hint.classList.toggle('error', Boolean(isError));
}

function renderCoefficients() {
  const names = state.compiled ? state.compiled.paramNames : [];
  if (!names.length) {
    $coefs.innerHTML = '<div class="coef-empty">输入带字母系数的表达式后，这里会出现可调参数。</div>';
    return;
  }
  $coefs.innerHTML = '';
  for (const name of names) {
    const value = state.values.get(name);
    const fitted = state.fitted.get(name);
    const row = document.createElement('div');
    row.className = 'coef';
    if (Number.isFinite(value) && Number.isFinite(fitted) && Math.abs(value - fitted) > 1e-12) {
      row.classList.add('dirty');
    }

    const label = document.createElement('span');
    label.className = 'name';
    label.textContent = name;

    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'step';
    minus.textContent = '−';
    minus.title = '减小';

    const input = document.createElement('input');
    input.type = 'number';
    input.step = 'any';
    input.value = Number.isFinite(value) ? trimNumber(value) : '';
    input.placeholder = '留空自动';
    input.addEventListener('input', () => {
      const raw = input.value.trim();
      state.values.set(name, raw === '' ? null : Number(raw));
      markDirty(row, name);
      scheduleCurveUpdate();
    });

    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'step';
    plus.textContent = '+';
    plus.title = '增大';

    const nudge = (dir) => {
      const base = Number.isFinite(state.values.get(name)) ? state.values.get(name) : 0;
      const step = stepForCoefficient(base);
      const next = base + dir * step;
      state.values.set(name, next);
      input.value = trimNumber(next);
      markDirty(row, name);
      scheduleCurveUpdate();
    };
    minus.addEventListener('click', () => nudge(-1));
    plus.addEventListener('click', () => nudge(1));

    row.append(label, minus, input, plus);
    $coefs.append(row);
  }
}

function markDirty(row, name) {
  const fitted = state.fitted.get(name);
  const value = state.values.get(name);
  row.classList.toggle('dirty', Number.isFinite(value) && Number.isFinite(fitted) && Math.abs(value - fitted) > 1e-12);
}

function trimNumber(v) {
  if (!Number.isFinite(v)) return '';
  if (Math.abs(v) >= 1e7 || (Math.abs(v) > 0 && Math.abs(v) < 1e-3)) return v.toExponential(6);
  const s = v.toFixed(8);
  return s.replace(/\.?0+$/, '');
}

function scheduleCurveUpdate() {
  if (curveTimer) cancelAnimationFrame(curveTimer);
  curveTimer = requestAnimationFrame(() => {
    curveTimer = null;
    refreshCurve();
  });
}

/* ------------------------------------------------------------------ 拟合 */

function computeMetrics(window) {
  if (!state.compiled || !state.fitWindow) return null;
  const { start, end } = state.fitWindow;
  if (end <= start) return null;
  const params = paramValues();
  const N = end - start + 1;
  const xs = [];
  const ts = [];
  const ys = [];
  for (let i = start; i <= end; i += 1) {
    xs.push((i - start) / (end - start));
    ts.push(i - start);
    ys.push(state.candles[i].c);
  }
  const curve = state.compiled.curve(xs, ts, N, params);
  let ssRes = 0;
  let ssTot = 0;
  let mae = 0;
  let maxAbs = 0;
  let valid = 0;
  const mean = ys.reduce((a, b) => a + b, 0) / ys.length;
  for (let i = 0; i < ys.length; i += 1) {
    const p = curve[i];
    if (p === null) continue;
    valid += 1;
    const err = p - ys[i];
    ssRes += err * err;
    ssTot += (ys[i] - mean) ** 2;
    mae += Math.abs(err);
    maxAbs = Math.max(maxAbs, Math.abs(err));
  }
  if (!valid) return null;
  const rmse = Math.sqrt(ssRes / valid);
  return {
    r2: ssTot > 0 ? 1 - ssRes / ssTot : 0,
    rmse,
    mae: mae / valid,
    maxAbs,
    used: valid,
    missing: ys.length - valid,
    rmsePct: (rmse / (Math.abs(mean) || 1)) * 100,
  };
}

function refreshCurve() {
  if (!chart || !state.candles.length) {
    renderStats();
    return;
  }
  // 只替换拟合曲线这一条 series，不动缩放状态
  chart.setOption({ series: [{ id: 'fit-out', data: fitCurveArray(false) }, { id: 'fit-in', data: fitCurveArray(true) }] });
  applyYRange();
  renderStats();
}

async function runFit({ useInitial = false } = {}) {
  if (!state.candles.length) {
    setHint('先取一个标的的数据，再拟合', true);
    return;
  }
  if (!state.compiled) {
    if (!readFormula()) return;
  }
  if (!state.compiled) return;
  if (!state.compiled.paramNames.length) {
    setHint('表达式里没有可拟合的系数，至少要有一个字母系数，例如 a+b*x', true);
    return;
  }

  const window = currentWindow();
  if (window.end <= window.start) {
    setHint('可见区间太短，先缩小再试', true);
    return;
  }

  const N = window.end - window.start + 1;
  const xs = [];
  const ts = [];
  const ys = [];
  for (let i = window.start; i <= window.end; i += 1) {
    xs.push((i - window.start) / (N - 1));
    ts.push(i - window.start);
    ys.push(state.candles[i].c);
  }

  // 优先级：点「用当前值再拟合」时一律用当前框里的值；
  // 普通「拟合」时，如果每个系数都填了，就按用户给的初值收敛；否则沿用上次结果作起点，再不行让引擎自己找
  const filled = paramValues();
  const allFilled = (state.compiled?.paramNames ?? []).every((name) => Number.isFinite(state.values.get(name)));
  const initial = useInitial ? filled : allFilled ? filled : initialFromPrevious();
  const started = performance.now();
  state.fitting = true;
  el('fit-btn').disabled = true;
  setHint('拟合中…');

  await new Promise((r) => setTimeout(r, 0));

  try {
    const result = fitCoefficients({
      formula: { ...state.formula, compiled: state.compiled },
      points: { xs, ts, ys, N },
      initial,
    });
    state.fit = {
      ...result,
      window: { ...window },
      elapsedMs: Math.round(performance.now() - started),
      mode: useInitial ? 'initial' : 'auto',
    };
    state.fitted = new Map(result.paramNames.map((name, i) => [name, result.params[i]]));
    state.values = new Map(result.paramNames.map((name, i) => [name, result.params[i]]));
    state.fitWindow = { ...window };
    renderCoefficients();
    updateWindowLabel();
    updateFitBadge();
    refreshCurve();
    setHint(`拟合完成，用时 ${state.fit.elapsedMs} ms，试了 ${result.startsTried} 个起点`);
  } catch (err) {
    setHint(err.message || '拟合失败', true);
  } finally {
    state.fitting = false;
    el('fit-btn').disabled = false;
  }
}

function initialFromPrevious() {
  // 上一次拟合的系数当起点，窗口变化时可以更快收敛
  const names = state.compiled ? state.compiled.paramNames : [];
  const prev = state.fit?.paramNames;
  if (!prev || prev.length !== names.length) return null;
  return names.map((name) => {
    const idx = prev.indexOf(name);
    return idx >= 0 ? state.fit.params[idx] : null;
  });
}

function renderStats() {
  const metrics = computeMetrics();
  const names = state.compiled ? state.compiled.paramNames : [];
  if (!metrics || !names.length) {
    $stats.innerHTML = '<div class="stats-empty">拟合完成后显示 R²、RMSE 等指标。</div>';
    return;
  }
  const r2 = metrics.r2;
  const quality = r2 > 0.95 ? '贴合得很好' : r2 > 0.8 ? '大致跟上走势' : r2 > 0.5 ? '只能描述大方向' : r2 > 0 ? '基本贴合不上' : '比直接取平均值还差';
  const rows = [
    ['R²', formatRatio(r2)],
    ['RMSE', `${fmtPrice(metrics.rmse)}（价格的 ${metrics.rmsePct.toFixed(2)}%）`],
    ['平均绝对误差', fmtPrice(metrics.mae)],
    ['最大偏差', fmtPrice(metrics.maxAbs)],
    ['样本', `${metrics.used} 根${metrics.missing ? `（${metrics.missing} 根算不出值）` : ''}`],
    ['系数个数', `${names.length}`],
  ];
  if (state.fit) {
    rows.push(state.fit.loaded
      ? ['系数来源', '从存档载入（当前值）']
      : ['拟合过程', `${state.fit.iterations} 步 / ${state.fit.startsTried} 个起点 / ${state.fit.elapsedMs} ms`]);
  }

  $stats.innerHTML = `
    <dl>
      ${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}
      <div class="quality">拟合效果：<b class="${r2 < 0.5 ? 'bad' : ''}">${quality}</b>，曲线与收盘价的平均差距约为价格的 ${metrics.rmsePct.toFixed(2)}%。</div>
    </dl>`;
}

function formatRatio(v) {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 1000) return v.toExponential(3);
  return v.toFixed(4);
}

/* ------------------------------------------------------------------ 窗口提示 */

function updateWindowLabel() {
  const n = state.candles.length;
  if (!n) {
    $windowLabel.textContent = '拟合窗口：—';
    return;
  }
  const win = currentWindow();
  const from = state.candles[win.start]?.d ?? '—';
  const to = state.candles[win.end]?.d ?? '—';
  const count = win.end - win.start + 1;
  $windowLabel.textContent = `拟合窗口：${from} → ${to}，共 ${count} 根`;
  if (state.fitWindow && (state.fitWindow.start !== win.start || state.fitWindow.end !== win.end)) {
    $windowLabel.textContent += '（窗口已变，点「拟合」重算）';
  }
}

function scheduleAutoRefit() {
  // 只有“跟着可见区间走”的时候才自动重算；手选或快捷区间是固定的，不用管缩放
  if (state.rangeWindow) return;
  if (!state.compiled || !state.compiled.paramNames.length) return;
  if (!state.fit) return;
  if (state.fitTimer) clearTimeout(state.fitTimer);
  state.fitTimer = setTimeout(() => {
    state.fitTimer = null;
    if (state.fitting) return;
    runFit({ useInitial: true });
  }, 160);
}

/* ------------------------------------------------------------------ 标的检索 */

let suggestTimer = null;
let suggestSeq = 0;

function closeSuggest() {
  $suggest.hidden = true;
  $suggest.innerHTML = '';
}

function renderSuggest(items) {
  if (!items.length) {
    closeSuggest();
    return;
  }
  $suggest.innerHTML = '';
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const typeLabel = item.market === 116 ? '港股' : item.market === 105 ? '美股' : item.type || '';
    btn.innerHTML = `<span class="s-code"></span><span class="s-name"></span><span class="s-type"></span>`;
    btn.querySelector('.s-code').textContent = item.code ?? '';
    btn.querySelector('.s-name').textContent = item.name || item.code || '';
    btn.querySelector('.s-type').textContent = typeLabel;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      state.selectedSecid = item.secid;
      $symbol.value = item.code;
      closeSuggest();
      loadSymbol();
    });
    $suggest.append(btn);
  }
  $suggest.hidden = false;
}

function onSymbolInput() {
  state.selectedSecid = null;
  const q = $symbol.value.trim();
  if (suggestTimer) clearTimeout(suggestTimer);
  if (q.length < 2) {
    closeSuggest();
    return;
  }
  const seq = (suggestSeq += 1);
  suggestTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (seq !== suggestSeq) return;
      renderSuggest((data.items || []).slice(0, 8));
    } catch {
      closeSuggest();
    }
  }, 220);
}

/* ------------------------------------------------------------------ 加载 */

function setLoading(loading, text = '') {
  el('load-btn').disabled = loading;
  el('load-btn').textContent = loading ? '读取中…' : '取数';
  if (text) el('meta-tag').textContent = text;
}

async function loadSymbol() {
  const symbol = $symbol.value.trim();
  if (!symbol && !state.selectedSecid) {
    el('meta-tag').textContent = '先输入标的代码或名称';
    return;
  }
  const seq = (state.requestSeq += 1);
  setLoading(true, '读取中…');
  $metaTag.classList.remove('meta-error');
  const params = new URLSearchParams({ period: state.period });
  if (state.adjust) params.set('adjust', state.adjust);
  if (state.selectedSecid) params.set('secid', state.selectedSecid);
  else params.set('symbol', symbol);
  try {
    const res = await fetch(`/api/kline?${params.toString()}`);
    const data = await res.json();
    if (seq !== state.requestSeq) return;
    if (!data.ok) throw new Error(data.error || '取数失败');
    // 换标的前先记住旧的区间设定，取完再按新数据重算
    const hadSpan = state.rangeSpan;
    const hadCustom = state.rangeWindow ? { from: state.rangeFrom, to: state.rangeTo } : null;
    state.candles = data.candles;
    state.meta = { ...data.symbol, decimal: data.decimal, from: data.from, to: data.to, count: data.count, periodLabel: data.periodLabel };
    state.fit = null;
    state.fitWindow = null;
    state.fitted = new Map();
    // 换了标的或周期，上一组系数和这批数据没关系了，清空让输入框回到“留空自动”
    state.values = new Map();
    // 手动锁定的纵轴与新标的价格量级可能差很多，回到自动
    if (state.yAxis) {
      state.yAxis = null;
      $yMin.value = '';
      $yMax.value = '';
    }
    state.rangeWindow = null; // 旧下标可能越界，先清掉
    state.selectedSecid = data.symbol.secid;
    renderMeta();
    renderChart();
    renderCoefficients();
    restoreRangeAfterLoad(hadSpan, hadCustom);
    updateWindowLabel();
    scheduleCurveUpdate();
    setLoading(false);
  } catch (err) {
    if (seq !== state.requestSeq) return;
    setLoading(false);
    // 取数失败时保留上一次的图和数据，只把原因写在标的位置，别把整页清空
    $metaTag.textContent = `取数失败：${err.message || '未知原因'}`;
    $metaTag.classList.add('meta-error');
  }
}

function renderMeta() {
  const m = state.meta;
  if (!m) return;
  // 名称和代码来自上游接口，用 textContent 填，别拼进 innerHTML
  $metaName.innerHTML = '<span class="meta-title"></span><span class="code"></span>';
  $metaName.querySelector('.meta-title').textContent = m.name || m.code || '';
  $metaName.querySelector('.code').textContent = `${m.code ?? ''} · ${m.secid ?? ''}`;
  const tags = [m.periodLabel || '', m.adjustLabel || '', `${m.count} 根`, `${m.from} 至 ${m.to}`];
  $metaTag.textContent = tags.filter(Boolean).join(' · ');
  $metaTag.classList.remove('meta-error');
}

/**
 * 换标的 / 换周期后恢复用户之前选过的区间：
 * - 之前点过快捷区间（近1个月/1年/3年）：按新数据的最后一根重新算
 * - 之前手输过日期：照原日期再解析一次，落到新数据能覆盖的范围
 * - 都没有：保持“跟着可见区间走”
 */
function restoreRangeAfterLoad(span, custom) {
  if (span) {
    const dates = quickRangeDates(state.candles, span);
    if (dates) {
      state.rangeSpan = span;
      $startDate.value = dates.start;
      $endDate.value = dates.end;
      if (applyRange({ refit: false })) return;
    }
  } else if (custom) {
    state.rangeSpan = null;
    $startDate.value = custom.from;
    $endDate.value = custom.to;
    if (applyRange({ refit: false })) return;
  }
  state.rangeMode = 'visible';
  state.rangeSpan = null;
  state.rangeWindow = null;
  state.rangeFrom = '';
  state.rangeTo = '';
  syncRangeUI();
}

/* ------------------------------------------------------------------ 事件绑定 */

function bindSeg(segId, key, onChange) {
  const seg = el(segId);
  seg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-' + key + ']');
    if (!btn) return;
    for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', b === btn);
    onChange(btn.dataset[key]);
  });
}

function bindEvents() {
  el('symbol-form').addEventListener('submit', (e) => {
    e.preventDefault();
    closeSuggest();
    loadSymbol();
  });
  $symbol.addEventListener('input', onSymbolInput);
  $symbol.addEventListener('keydown', (e) => {
    if (!e.key) return;
    if (e.key === 'Escape') closeSuggest();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.symbol-field')) closeSuggest();
  });

  bindSeg('period-seg', 'period', (period) => {
    state.period = period;
    loadSymbol();
  });
  bindSeg('style-seg', 'mode', (mode) => {
    state.mode = mode;
    renderChart();
    refreshCurve();
  });

  el('adjust-select').addEventListener('change', (e) => {
    state.adjust = e.target.value;
    loadSymbol();
  });

  // 拟合区间：快捷按钮、两个日期框、两个回退按钮
  $quickRange.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-span]');
    if (!btn) return;
    applyQuickSpan(btn.dataset.span);
  });
  for (const input of [$startDate, $endDate]) {
    input.addEventListener('change', () => {
      state.rangeSpan = null;
      applyRange();
    });
  }
  el('range-reset-btn').addEventListener('click', applyVisibleRange);
  el('range-all-btn').addEventListener('click', applyAllRange);

  // 存档：保存 / 载入 / 删除
  el('preset-save-btn').addEventListener('click', savePreset);
  el('preset-load-btn').addEventListener('click', loadPreset);
  el('preset-delete-btn').addEventListener('click', deletePreset);
  $presetName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      savePreset();
    }
  });
  // 手动换了下拉选项，就不再覆盖上一条，下次保存会新建
  $presetSelect.addEventListener('change', () => {
    if (!$presetSelect.value) state.presetId = null;
  });

  // 窗口微调：按根数收放拟合区间两端
  el('shrink-start-btn').addEventListener('click', () => nudgeWindow('start', -1));
  el('extend-start-btn').addEventListener('click', () => nudgeWindow('start', 1));
  el('shrink-end-btn').addEventListener('click', () => nudgeWindow('end', -1));
  el('extend-end-btn').addEventListener('click', () => nudgeWindow('end', 1));
  el('tweak-bars').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      setTweakHint('用旁边的「去头 / 加头 / 去尾 / 加尾」按钮，每次按这里填的根数走');
    }
  });

  // 纵轴手动锁定
  el('y-apply-btn').addEventListener('click', applyYAxis);
  el('y-auto-btn').addEventListener('click', autoYAxis);
  for (const input of [$yMin, $yMax]) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyYAxis();
      }
    });
  }

  // 横轴手选起止日期
  el('x-apply-btn').addEventListener('click', applyXAxis);
  el('x-auto-btn').addEventListener('click', autoXAxis);
  for (const input of [$xStart, $xEnd]) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyXAxis();
      }
    });
  }

  el('load-btn').addEventListener('click', (e) => {
    e.preventDefault();
    loadSymbol();
  });

  el('fit-btn').addEventListener('click', () => runFit());
  el('refit-btn').addEventListener('click', () => runFit({ useInitial: true }));
  el('clear-fit-btn').addEventListener('click', () => {
    state.fit = null;
    state.fitWindow = null;
    state.fitted = new Map();
    renderCoefficients();
    refreshCurve();
    updateFitBadge();
    setHint('已清除拟合曲线');
  });

  $formula.addEventListener('input', () => {
    if (state.fit) {
      // 改了表达式，旧曲线作废
      state.fit = null;
      state.fitWindow = null;
      state.fitted = new Map();
    }
    readFormula();
    refreshCurve();
  });
  $formula.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runFit();
  });

  const presets = [
    ['趋势', 'a + b*x'],
    ['二次', 'a + b*x + c*x^2'],
    ['三次', 'a + b*x + c*x^2 + d*x^3'],
    ['正弦', 'a + b*x + c*sin(2*pi*d*x)'],
    ['双正弦', 'a + b*x + c*sin(2*pi*d*x) + e*sin(4*pi*f*x)'],
    ['高斯', 'a + b*exp(-((x-mu)/s)^2)'],
    ['指数', 'a*exp(b*x) + c'],
    ['幂律', 'a*pow(x+1,b) + c'],
  ];
  const $presets = el('presets');
  for (const [label, expr] of presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.title = expr;
    btn.addEventListener('click', () => {
      $formula.value = expr;
      state.fit = null;
      state.fitWindow = null;
      state.fitted = new Map();
      readFormula();
      refreshCurve();
      $formula.focus();
      // 选完常用核函数直接算一遍，省得再点一次
      runFit();
    });
    $presets.append(btn);
  }
}

/* ------------------------------------------------------------------ 启动 */

function boot() {
  bindEvents();
  initChart();
  readFormula();
  $symbol.value = '000300';
  state.selectedSecid = '1.000300';
  loadSymbol();
  fetchPresets();
}

boot();
