/* 趋势检验：把趋势指标和走势放在同一根时间轴上，并统计信号的历史表现 */

import {
  adx, atr, boll, crossLevel, crossSeries, donchian, ema, forwardStats, macd, obv, rollingQuantile, rsi, sma,
} from './calc.mjs';

const $ = (id) => document.getElementById(id);
const $chart = $('chart');
const $chartCard = $('chart-card');
const $chartHint = $('chart-hint');
const $overlayChips = $('overlay-chips');
const $paneChips = $('pane-chips');
const $activeBar = $('active-bar');
const $activeChips = $('active-chips');
const $checkBody = $('check-body');
const $checkNote = $('check-note');
const $symbol = $('symbol-input');
const $suggest = $('suggest-list');
const $periodSeg = $('period-seg');
const $showSignals = $('show-signals');
const $adxMode = $('adx-mode');

const COLOR = {
  amber: '#ffb547',
  blue: '#8fb4ff',
  mint: '#74f2cf',
  up: '#ff5d6c',
  down: '#35d39a',
  muted: '#8697ad',
  grid: '#1b2534',
  axis: '#1c2635',
  label: '#7f92b3',
};

const HORIZON = 20;

const state = {
  candles: [],
  meta: null,
  period: 'day',
  indicators: ['ma', 'macd'],
  adxMode: 'relative',   // fixed | relative
  chart: null,
  loading: false,
  requestSeq: 0,
};

/* ---------------- 指标定义 ---------------- */

function line(name, data, color, extra = {}) {
  return {
    name,
    type: 'line',
    data,
    showSymbol: false,
    lineStyle: { width: 1.3, color },
    itemStyle: { color },
    ...extra,
  };
}

function combine(up, down) {
  return up.map((v, i) => (v ? 1 : down[i] ? -1 : 0));
}

const CATALOG = {
  ma: {
    id: 'ma',
    label: '均线 MA20/60',
    kind: 'overlay',
    color: COLOR.amber,
    build(candles) {
      const closes = candles.map((c) => c.c);
      const ma20 = sma(closes, 20);
      const ma60 = sma(closes, 60);
      return {
        series: [line('MA20', ma20, COLOR.amber), line('MA60', ma60, COLOR.blue)],
        signals: crossSeries(ma20, ma60),
      };
    },
  },
  ema: {
    id: 'ema',
    label: 'EMA12/26',
    kind: 'overlay',
    color: COLOR.mint,
    build(candles) {
      const closes = candles.map((c) => c.c);
      const e12 = ema(closes, 12);
      const e26 = ema(closes, 26);
      return {
        series: [line('EMA12', e12, COLOR.mint), line('EMA26', e26, COLOR.blue)],
        signals: crossSeries(e12, e26),
      };
    },
  },
  boll: {
    id: 'boll',
    label: '布林带(20,2)',
    kind: 'overlay',
    color: COLOR.blue,
    build(candles) {
      const closes = candles.map((c) => c.c);
      const { mid, upper, lower } = boll(closes, 20, 2);
      return {
        series: [
          line('上轨', upper, 'rgba(143,180,255,.75)', { lineStyle: { width: 1, color: 'rgba(143,180,255,.75)' } }),
          line('中轨', mid, 'rgba(134,151,173,.85)', { lineStyle: { width: 1, type: 'dashed', color: 'rgba(134,151,173,.85)' } }),
          line('下轨', lower, 'rgba(143,180,255,.75)', { lineStyle: { width: 1, color: 'rgba(143,180,255,.75)' } }),
        ],
        signals: combine(crossSeries(closes, upper), crossSeries(closes, lower)),
      };
    },
  },
  donchian: {
    id: 'donchian',
    label: '唐奇安通道(20)',
    kind: 'overlay',
    color: COLOR.amber,
    build(candles) {
      const closes = candles.map((c) => c.c);
      const { upper, lower } = donchian(candles, 20);
      return {
        series: [
          line('前20根最高', upper, 'rgba(255,181,71,.8)', { lineStyle: { width: 1, type: 'dashed', color: 'rgba(255,181,71,.8)' } }),
          line('前20根最低', lower, 'rgba(255,181,71,.55)', { lineStyle: { width: 1, type: 'dashed', color: 'rgba(255,181,71,.55)' } }),
        ],
        signals: combine(crossSeries(closes, upper), crossSeries(closes, lower)),
      };
    },
  },
  macd: {
    id: 'macd',
    label: 'MACD(12,26,9)',
    kind: 'pane',
    color: COLOR.blue,
    build(candles) {
      const closes = candles.map((c) => c.c);
      const { dif, dea, hist } = macd(closes);
      return {
        series: [
          {
            name: 'MACD柱',
            type: 'bar',
            data: hist.map((v) => ({ value: v, itemStyle: { color: v >= 0 ? 'rgba(255,93,108,.6)' : 'rgba(53,211,154,.6)' } })),
            barMaxWidth: 6,
          },
          line('DIF', dif, COLOR.blue),
          line('DEA', dea, COLOR.amber),
        ],
        signals: crossSeries(dif, dea),
      };
    },
  },
  rsi: {
    id: 'rsi',
    label: 'RSI(14)',
    kind: 'pane',
    color: COLOR.mint,
    build(candles) {
      const closes = candles.map((c) => c.c);
      const r = rsi(closes, 14);
      return {
        series: [
          line('RSI14', r, COLOR.mint, {
            markLine: {
              silent: true,
              symbol: 'none',
              label: { show: false },
              lineStyle: { color: 'rgba(134,151,173,.45)', type: 'dashed' },
              data: [{ yAxis: 70 }, { yAxis: 30 }],
            },
          }),
        ],
        signals: crossLevel(r, 50),
        yMin: 0,
        yMax: 100,
      };
    },
  },
  adx: {
    id: 'adx',
    label: 'ADX(14)',
    kind: 'pane',
    color: COLOR.amber,
    build(candles, ctx = {}) {
      const { adx: adxLine, plusDI, minusDI } = adx(candles, 14);
      const cross = crossSeries(plusDI, minusDI);
      // 口径一：固定阈值（传统说法）
      const signalsFixed = cross.map((v, i) => (v && adxLine[i] !== null && adxLine[i] > 20 ? v : 0));
      // 口径二：相对基线 —— ADX 明显抬离自己近 120 根的常态中位数
      const baseline = rollingQuantile(adxLine, 120, 0.5);
      const signalsRelative = cross.map((v, i) =>
        v && baseline[i] !== null && adxLine[i] > baseline[i] * 1.3 ? v : 0,
      );
      const relative = ctx.adxMode === 'relative';
      const series = [
        line('ADX', adxLine, COLOR.amber),
        line('+DI', plusDI, COLOR.up),
        line('-DI', minusDI, COLOR.down),
      ];
      if (relative) {
        series.push(
          line('基线（近120根中位数）', baseline, 'rgba(143,180,255,.55)', {
            lineStyle: { width: 1, type: 'dashed', color: 'rgba(143,180,255,.55)' },
          }),
        );
      } else {
        series[0].markLine = {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { color: 'rgba(134,151,173,.45)', type: 'dashed' },
          data: [{ yAxis: 25 }],
        };
      }
      return {
        series,
        signals: relative ? signalsRelative : signalsFixed,
        signalsFixed,
        signalsRelative,
        baseline,
        yMin: 0,
      };
    },
  },
  obv: {
    id: 'obv',
    label: 'OBV 能量潮',
    kind: 'pane',
    color: COLOR.blue,
    build(candles) {
      const o = obv(candles);
      const ma = sma(o.map((v) => v ?? 0), 20);
      return {
        series: [line('OBV', o, COLOR.blue), line('OBV均线', ma, COLOR.amber)],
        signals: crossSeries(o, ma),
      };
    },
  },
  atr: {
    id: 'atr',
    label: 'ATR(14)',
    kind: 'pane',
    color: COLOR.mint,
    build(candles) {
      return { series: [line('ATR14', atr(candles, 14), COLOR.mint)], signals: null };
    },
  },
  vol: {
    id: 'vol',
    label: '成交量',
    kind: 'pane',
    color: COLOR.muted,
    build(candles) {
      const data = candles.map((c, i) => {
        const up = i === 0 ? c.c >= c.o : c.c >= candles[i - 1].c;
        return { value: c.v ?? 0, itemStyle: { color: up ? 'rgba(255,93,108,.55)' : 'rgba(53,211,154,.55)' } };
      });
      return { series: [{ name: '成交量', type: 'bar', data, barMaxWidth: 6 }], signals: null };
    },
  },
};

const OVERLAY_IDS = Object.values(CATALOG).filter((i) => i.kind === 'overlay').map((i) => i.id);
const PANE_IDS = Object.values(CATALOG).filter((i) => i.kind === 'pane').map((i) => i.id);

/* ---------------- 图表 ---------------- */

function ensureChart() {
  if (!state.chart) {
    state.chart = echarts.init($chart, null, { renderer: 'canvas' });
    window.addEventListener('resize', () => state.chart && state.chart.resize());
  }
  return state.chart;
}

function tooltipFor(built, candles) {
  return {
    trigger: 'axis',
    backgroundColor: 'rgba(9,14,22,.96)',
    borderColor: '#23303f',
    borderWidth: 1,
    textStyle: { color: '#dfe8f4', fontSize: 12 },
    extraCssText: 'box-shadow:0 16px 40px rgba(0,0,0,.55);border-radius:8px;padding:8px 10px;',
    axisPointer: { type: 'cross', crossStyle: { color: '#2b3a4d' }, label: { show: false } },
    formatter: (params) => {
      const list = Array.isArray(params) ? params : [params];
      if (!list.length) return '';
      const i = list[0].dataIndex;
      const c = candles[i];
      if (!c) return '';
      const diff = c.c - c.o;
      const pct = c.o ? (diff / c.o) * 100 : 0;
      const color = diff >= 0 ? COLOR.up : COLOR.down;
      const rows = [
        `<div style="color:#8fa1bb;font-size:12px;margin-bottom:3px">${c.d}</div>`,
        `<div style="display:flex;justify-content:space-between;gap:18px"><span>收盘</span><b style="color:${color}">${c.c.toFixed(2)}</b></div>`,
        `<div style="display:flex;justify-content:space-between;gap:18px;color:#8fa1bb"><span>开 / 高 / 低</span><span>${c.o.toFixed(2)} / ${c.h.toFixed(2)} / ${c.l.toFixed(2)}</span></div>`,
      ];
      const seen = new Set();
      for (const p of list) {
        if (p.seriesType === 'candlestick' || p.seriesType === 'scatter') continue;
        if (seen.has(p.seriesName)) continue;
        seen.add(p.seriesName);
        const v = p.value;
        if (v === null || v === undefined || (typeof v === 'object' && v.value === null)) continue;
        const num = typeof v === 'object' ? v.value : v;
        if (num === null || !Number.isFinite(Number(num))) continue;
        const shown = Math.abs(Number(num)) >= 10000 ? Number(num).toFixed(0) : Number(num).toFixed(2);
        rows.push(`<div style="display:flex;justify-content:space-between;gap:18px;color:#8fa1bb"><span>${p.seriesName}</span><span>${shown}</span></div>`);
      }
      return rows.join('');
    },
  };
}

function signalScatter(active, candles) {
  const series = [];
  for (const ind of active) {
    if (!ind.built.signals || !state.showSignals) continue;
    const points = [];
    ind.built.signals.forEach((dir, i) => {
      if (!dir) return;
      const c = candles[i];
      if (!c) return;
      points.push({
        value: [i, dir > 0 ? c.l * 0.996 : c.h * 1.004],
        symbolRotate: dir > 0 ? 0 : 180,
        itemStyle: { color: ind.color },
      });
    });
    if (!points.length) continue;
    series.push({
      name: `${ind.label} 信号`,
      type: 'scatter',
      data: points,
      symbol: 'triangle',
      symbolSize: 6,
      z: 8,
      tooltip: { show: false },
    });
  }
  return series;
}

function renderChart() {
  const candles = state.candles;
  if (!candles.length) return;
  const dates = candles.map((c) => c.d);

  const active = state.indicators.map((id) => ({ ...CATALOG[id], built: CATALOG[id].build(candles, state) }));
  const panes = active.filter((i) => i.kind === 'pane');

  const top = 26;
  const priceH = 300;
  const paneH = 96;
  const gap = 46;
  const bottom = 26;
  const grids = [{ left: 56, right: 66, top, height: priceH }];
  let y = top + priceH + gap;
  for (let i = 0; i < panes.length; i += 1) {
    grids.push({ left: 56, right: 66, top: y, height: paneH });
    y += paneH + gap;
  }
  const totalHeight = y - gap + bottom;
  $chartCard.style.height = `${totalHeight}px`;
  $chart.style.height = `${totalHeight}px`;
  const chart = ensureChart();
  chart.resize({ width: $chart.clientWidth, height: totalHeight });

  const xAxes = grids.map((g, idx) => ({
    type: 'category',
    gridIndex: idx,
    data: dates,
    boundaryGap: true,
    axisLine: { lineStyle: { color: COLOR.axis } },
    axisTick: { show: false },
    axisLabel: idx === grids.length - 1
      ? { color: COLOR.label, fontSize: 11, hideOverlap: true }
      : { show: false },
    splitLine: { show: false },
    axisPointer: { label: { show: idx === grids.length - 1 } },
  }));

  const yAxes = grids.map((g, idx) => {
    const ind = idx === 0 ? null : panes[idx - 1];
    const digits = idx === 0 ? 2 : 2;
    return {
      type: 'value',
      gridIndex: idx,
      scale: true,
      min: ind?.built.yMin,
      max: ind?.built.yMax,
      position: 'right',
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLOR.label, fontSize: 10.5, formatter: (v) => (Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + '万' : v.toFixed(digits)) },
      splitLine: { lineStyle: { color: COLOR.grid } },
      splitNumber: idx === 0 ? 5 : 3,
    };
  });

  const series = [
    {
      name: 'K线',
      type: 'candlestick',
      xAxisIndex: 0,
      yAxisIndex: 0,
      data: candles.map((c) => [c.o, c.c, c.l, c.h]),
      itemStyle: { color: COLOR.up, color0: COLOR.down, borderColor: '#ff7b87', borderColor0: '#4fe3b0', borderWidth: 1 },
      z: 3,
    },
  ];

  for (const ind of active.filter((i) => i.kind === 'overlay')) {
    for (const s of ind.built.series) series.push({ ...s, xAxisIndex: 0, yAxisIndex: 0, z: 4 });
  }
  if (state.showSignals) series.push(...signalScatter(active, candles));

  panes.forEach((ind, i) => {
    const gridIndex = i + 1;
    for (const s of ind.built.series) series.push({ ...s, xAxisIndex: gridIndex, yAxisIndex: gridIndex, z: 3 });
  });

  const priceTitle = {
    text: `${state.meta?.name ?? ''} · ${state.periodLabel ?? ''}`,
    left: 8,
    top: 4,
    textStyle: { color: '#8697ad', fontSize: 11, fontFamily: 'SF Mono, Consolas, monospace' },
  };
  const modeText = state.adxMode === 'relative' ? '相对基线 ×1.3' : '固定 20';
  const paneTitles = panes.map((ind, i) => ({
    text: `${ind.label}${ind.id === 'adx' ? `（${modeText}）` : ''}${ind.built.signals ? '　·　▲ 看多　▼ 看空' : ''}`,
    left: 8,
    top: grids[i + 1].top - 20,
    textStyle: { color: '#7a8ba3', fontSize: 10.5, fontFamily: 'SF Mono, Consolas, monospace' },
  }));
  const titles = [priceTitle, ...paneTitles];

  const option = {
    animation: false,
    title: titles,
    grid: grids,
    tooltip: tooltipFor(active, candles),
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    xAxis: xAxes,
    yAxis: yAxes,
    dataZoom: [
      {
        type: 'inside',
        xAxisIndex: grids.map((_, i) => i),
        start: candles.length > 300 ? 100 - (300 / candles.length) * 100 : 0,
        end: 100,
      },
    ],
    series,
  };

  chart.clear();
  chart.setOption(option, true);
  $chartHint.hidden = true;
  renderCheck(active);
}

/* ---------------- 信号检验表 ---------------- */

function renderCheck(active) {
  const withSignals = active.filter((i) => i.built.signals);
  if (!withSignals.length) {
    $checkBody.innerHTML = '<p class="check-empty">当前没有会发信号的指标。均线、MACD、RSI、ADX、唐奇安、布林带、OBV 会给出方向信号。</p>';
    return;
  }
  const candles = state.candles;
  // ADX 同时给出两种口径的成绩，方便直接对比
  const variants = [];
  for (const ind of withSignals) {
    if (ind.id === 'adx') {
      variants.push({ name: 'ADX · 固定 20', color: COLOR.amber, signals: ind.built.signalsFixed, active: state.adxMode !== 'relative', markActive: true });
      variants.push({ name: 'ADX · 相对基线 ×1.3', color: COLOR.mint, signals: ind.built.signalsRelative, active: state.adxMode === 'relative', markActive: true });
    } else {
      variants.push({ name: ind.label, color: ind.color, signals: ind.built.signals, active: true });
    }
  }
  const rows = variants.map((v) => {
    const stats = forwardStats(candles, v.signals, HORIZON);
    let last = null;
    for (let i = v.signals.length - 1; i >= 0; i -= 1) {
      if (v.signals[i]) {
        last = { dir: v.signals[i], d: candles[i].d };
        break;
      }
    }
    const hit = stats.hitRate;
    const aligned = stats.avgAligned;
    let judge = { text: '一般', cls: 'mid' };
    if (stats.count < 5) judge = { text: '样本太少', cls: 'mid' };
    else if (hit >= 0.55 && aligned > 0.005) judge = { text: '偏有效', cls: 'good' };
    else if (hit <= 0.45) judge = { text: '偏弱', cls: 'bad' };
    return {
      name: v.name,
      color: v.color,
      active: v.active,
      markActive: Boolean(v.markActive),
      count: stats.count,
      hit,
      aligned,
      last,
      judge,
    };
  });

  const head = `<table class="check">
    <thead><tr>
      <th>指标</th><th>信号次数</th><th>命中率</th><th>顺向平均${HORIZON}根</th><th>最近一次</th><th>判断</th>
    </tr></thead><tbody>`;
  const body = rows
    .map(
      (r) => `<tr>
        <td class="name"><span style="color:${r.color}">■</span> ${r.name}${r.markActive && r.active ? ' <span class="tag mid">当前</span>' : ''}</td>
        <td>${r.count}</td>
        <td>${r.hit === null ? '—' : (r.hit * 100).toFixed(0) + '%'}</td>
        <td>${r.aligned === null ? '—' : (r.aligned > 0 ? '+' : '') + (r.aligned * 100).toFixed(2) + '%'}</td>
        <td class="muted">${r.last ? `${r.last.d} ${r.last.dir > 0 ? '看多' : '看空'}` : '—'}</td>
        <td><span class="tag ${r.judge.cls}">${r.judge.text}</span></td>
      </tr>`,
    )
    .join('');
  $checkBody.innerHTML = head + body + '</tbody></table>';
  const span = state.candles.length;
  $checkNote.textContent = `${state.meta?.name ?? ''} · ${state.periodLabel ?? ''} · 共 ${span} 根，检验未来 ${HORIZON} 根的表现`;
}

/* ---------------- 指标选择 UI ---------------- */

function chip(label, onClick, used = false) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = label;
  btn.className = used ? 'used' : '';
  btn.disabled = used;
  if (!used) btn.addEventListener('click', onClick);
  return btn;
}

function renderChips() {
  $overlayChips.innerHTML = '';
  for (const id of OVERLAY_IDS) {
    const ind = CATALOG[id];
    $overlayChips.append(chip(ind.label, () => addIndicator(id), state.indicators.includes(id)));
  }
  $paneChips.innerHTML = '';
  for (const id of PANE_IDS) {
    const ind = CATALOG[id];
    $paneChips.append(chip(ind.label, () => addIndicator(id), state.indicators.includes(id)));
  }

  $activeChips.innerHTML = '';
  for (const id of state.indicators) {
    const ind = CATALOG[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = '点一下移掉';
    const name = document.createElement('b');
    name.textContent = ind.label;
    name.style.color = ind.color;
    const kind = document.createElement('i');
    kind.textContent = ind.kind === 'overlay' ? '叠加' : '独立一格';
    const x = document.createElement('span');
    x.className = 'x';
    x.textContent = '×';
    btn.append(name, kind, x);
    btn.addEventListener('click', () => removeIndicator(id));
    $activeChips.append(btn);
  }
  $activeBar.hidden = state.indicators.length === 0;
  const hasAdx = state.indicators.includes('adx');
  $adxMode.hidden = !hasAdx;
  for (const b of $adxMode.querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.adx === state.adxMode);
  }
}

function addIndicator(id) {
  if (state.indicators.includes(id)) return;
  state.indicators.push(id);
  saveState();
  renderChips();
  renderChart();
}

function removeIndicator(id) {
  state.indicators = state.indicators.filter((x) => x !== id);
  saveState();
  renderChips();
  if (state.candles.length) renderChart();
}

/* ---------------- 数据 ---------------- */

function saveState() {
  try {
    localStorage.setItem('trendlab', JSON.stringify({
      symbol: $symbol.value.trim(),
      period: state.period,
      indicators: state.indicators,
      adxMode: state.adxMode,
    }));
  } catch {
    /* 存不下就算了 */
  }
}

function restoreState() {
  try {
    const raw = localStorage.getItem('trendlab');
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.symbol) $symbol.value = saved.symbol;
    if (['day', 'week', 'month'].includes(saved.period)) state.period = saved.period;
    if (Array.isArray(saved.indicators)) {
      state.indicators = saved.indicators.filter((id) => CATALOG[id]);
    }
    if (saved.adxMode === 'fixed' || saved.adxMode === 'relative') state.adxMode = saved.adxMode;
  } catch {
    /* 坏了就用默认 */
  }
}

async function loadKline() {
  const symbol = $symbol.value.trim();
  if (!symbol) return;
  const seq = (state.requestSeq += 1);
  $chartHint.hidden = false;
  $chartHint.textContent = '读取中…';
  try {
    const res = await fetch(`/api/kline?symbol=${encodeURIComponent(symbol)}&period=${state.period}&adjust=none`);
    const data = await res.json();
    if (seq !== state.requestSeq) return;
    if (!data.ok) throw new Error(data.error || '取数失败');
    state.candles = data.candles;
    state.meta = data.symbol;
    state.periodLabel = data.periodLabel;
    $symbol.value = data.symbol.code || symbol;
    saveState();
    renderChart();
  } catch (err) {
    $chartHint.hidden = false;
    $chartHint.textContent = `取数失败：${err.message}`;
  }
}

/* ---------------- 标的搜索 ---------------- */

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
    const code = document.createElement('span');
    code.className = 's-code';
    code.textContent = item.code || '';
    const name = document.createElement('span');
    name.className = 's-name';
    name.textContent = item.name || '';
    const type = document.createElement('span');
    type.className = 's-type';
    type.textContent = item.market === 116 ? '港股' : item.market === 105 ? '美股' : item.type || '';
    btn.append(code, name, type);
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      $symbol.value = item.code || item.secid;
      closeSuggest();
      loadKline();
    });
    $suggest.append(btn);
  }
  $suggest.hidden = false;
}

function onSymbolInput() {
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

/* ---------------- 绑定 ---------------- */

function bind() {
  $('symbol-form').addEventListener('submit', (e) => {
    e.preventDefault();
    closeSuggest();
    loadKline();
  });
  $symbol.addEventListener('input', onSymbolInput);
  $periodSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-period]');
    if (!btn) return;
    for (const b of $periodSeg.querySelectorAll('button')) b.classList.toggle('on', b === btn);
    state.period = btn.dataset.period;
    saveState();
    if (state.candles.length) loadKline();
  });
  $adxMode.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-adx]');
    if (!btn) return;
    state.adxMode = btn.dataset.adx;
    saveState();
    renderChips();
    if (state.candles.length) renderChart();
  });
  $showSignals.addEventListener('change', () => {
    state.showSignals = $showSignals.checked;
    if (state.candles.length) renderChart();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.symbol-field')) closeSuggest();
  });
}

state.showSignals = true;

function boot() {
  restoreState();
  bind();
  renderChips();
  // 周期按钮按恢复的状态亮起来
  for (const b of $periodSeg.querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.period === state.period);
  }
  if (!$symbol.value) $symbol.value = '000300';
  loadKline();
}

boot();
