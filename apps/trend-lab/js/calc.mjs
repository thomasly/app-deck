/* 趋势指标的计算：都是对收盘价/最高最低价的再加工，纯函数，方便单独测试 */

/** 简单移动平均，前 n-1 个位置给 null */
export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  if (n <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** 指数移动平均，用前 n 个的均值做种子 */
export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  if (n <= 0 || values.length < n) return out;
  let seed = 0;
  for (let i = 0; i < n; i += 1) seed += values[i];
  let prev = seed / n;
  out[n - 1] = prev;
  const k = 2 / (n + 1);
  for (let i = n; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** 滚动标准差（总体口径），跟布林带一致 */
export function rollingStd(values, n) {
  const out = new Array(values.length).fill(null);
  if (n <= 1) return out;
  for (let i = n - 1; i < values.length; i += 1) {
    let sum = 0;
    for (let j = i - n + 1; j <= i; j += 1) sum += values[j];
    const mean = sum / n;
    let acc = 0;
    for (let j = i - n + 1; j <= i; j += 1) acc += (values[j] - mean) ** 2;
    out[i] = Math.sqrt(acc / n);
  }
  return out;
}

/** 布林带 */
export function boll(values, n = 20, k = 2) {
  const mid = sma(values, n);
  const std = rollingStd(values, n);
  const upper = mid.map((m, i) => (m === null || std[i] === null ? null : m + k * std[i]));
  const lower = mid.map((m, i) => (m === null || std[i] === null ? null : m - k * std[i]));
  return { mid, upper, lower };
}

/** RSI，Wilder 平滑 */
export function rsi(values, n = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / n;
  let avgLoss = loss / n;
  out[n] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = n + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (n - 1) + g) / n;
    avgLoss = (avgLoss * (n - 1) + l) / n;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/** MACD：返回 DIF、DEA 和柱子（柱子按国内习惯乘 2） */
export function macd(values, fast = 12, slow = 26, signal = 9) {
  const fastLine = ema(values, fast);
  const slowLine = ema(values, slow);
  const dif = values.map((_, i) =>
    fastLine[i] === null || slowLine[i] === null ? null : fastLine[i] - slowLine[i],
  );
  // DEA 是对 DIF 做 EMA，跳过前面的 null
  const firstValid = dif.findIndex((v) => v !== null);
  const dea = new Array(values.length).fill(null);
  if (firstValid >= 0) {
    const tail = dif.slice(firstValid).map((v) => v ?? 0);
    const tailDea = ema(tail, signal);
    for (let i = 0; i < tailDea.length; i += 1) {
      if (tailDea[i] !== null) dea[firstValid + i] = tailDea[i];
    }
  }
  const hist = dif.map((v, i) => (v === null || dea[i] === null ? null : (v - dea[i]) * 2));
  return { dif, dea, hist };
}

/** 真实波幅 */
export function trueRange(candles) {
  return candles.map((c, i) => {
    if (i === 0) return c.h - c.l;
    const prev = candles[i - 1].c;
    return Math.max(c.h - c.l, Math.abs(c.h - prev), Math.abs(c.l - prev));
  });
}

/** ATR，Wilder 平滑 */
export function atr(candles, n = 14) {
  const tr = trueRange(candles);
  const out = new Array(candles.length).fill(null);
  if (candles.length <= n) return out;
  let sum = 0;
  for (let i = 1; i <= n; i += 1) sum += tr[i];
  let prev = sum / n;
  out[n] = prev;
  for (let i = n + 1; i < candles.length; i += 1) {
    prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

/** 能量潮 OBV：涨日加量，跌日减量 */
export function obv(candles) {
  const out = new Array(candles.length).fill(null);
  if (!candles.length) return out;
  let acc = 0;
  out[0] = 0;
  for (let i = 1; i < candles.length; i += 1) {
    const v = candles[i].v ?? 0;
    if (candles[i].c > candles[i - 1].c) acc += v;
    else if (candles[i].c < candles[i - 1].c) acc -= v;
    out[i] = acc;
  }
  return out;
}

/** 唐奇安通道：前 n 根（不含当根）的最高价 / 最低价 */
export function donchian(candles, n = 20) {
  const upper = new Array(candles.length).fill(null);
  const lower = new Array(candles.length).fill(null);
  for (let i = n; i < candles.length; i += 1) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - n; j < i; j += 1) {
      if (candles[j].h > hi) hi = candles[j].h;
      if (candles[j].l < lo) lo = candles[j].l;
    }
    upper[i] = hi;
    lower[i] = lo;
  }
  return { upper, lower };
}

/** ADX / +DI / -DI，Wilder 口径 */
export function adx(candles, n = 14) {
  const len = candles.length;
  const out = { adx: new Array(len).fill(null), plusDI: new Array(len).fill(null), minusDI: new Array(len).fill(null) };
  if (len <= n) return out;
  const tr = trueRange(candles);
  const plusDM = new Array(len).fill(0);
  const minusDM = new Array(len).fill(0);
  for (let i = 1; i < len; i += 1) {
    const up = candles[i].h - candles[i - 1].h;
    const down = candles[i - 1].l - candles[i].l;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const smooth = (arr) => {
    const res = new Array(len).fill(null);
    let sum = 0;
    for (let i = 1; i <= n; i += 1) sum += arr[i];
    let prev = sum;
    res[n] = prev;
    for (let i = n + 1; i < len; i += 1) {
      prev = prev - prev / n + arr[i];
      res[i] = prev;
    }
    return res;
  };
  const trS = smooth(tr);
  const pS = smooth(plusDM);
  const mS = smooth(minusDM);
  const dx = new Array(len).fill(null);
  for (let i = n; i < len; i += 1) {
    if (!trS[i]) continue;
    const pdi = (pS[i] / trS[i]) * 100;
    const mdi = (mS[i] / trS[i]) * 100;
    out.plusDI[i] = pdi;
    out.minusDI[i] = mdi;
    const sum = pdi + mdi;
    dx[i] = sum === 0 ? 0 : (Math.abs(pdi - mdi) / sum) * 100;
  }
  // ADX 是 DX 的 Wilder 平滑，从第 2n 根开始
  let start = -1;
  for (let i = n; i < len; i += 1) {
    if (dx[i] !== null) {
      start = i;
      break;
    }
  }
  if (start < 0) return out;
  let acc = 0;
  let count = 0;
  let i = start;
  for (; i < len && count < n; i += 1) {
    acc += dx[i];
    count += 1;
  }
  if (count < n) return out;
  let prev = acc / n;
  out.adx[i - 1] = prev;
  for (; i < len; i += 1) {
    prev = (prev * (n - 1) + dx[i]) / n;
    out.adx[i] = prev;
  }
  return out;
}

/** 两条线交叉：a 上穿 b 记 +1，下穿记 -1，其余 0 */
export function crossSeries(a, b) {
  const out = new Array(a.length).fill(0);
  for (let i = 1; i < a.length; i += 1) {
    if (a[i] === null || b[i] === null || a[i - 1] === null || b[i - 1] === null) continue;
    if (a[i - 1] <= b[i - 1] && a[i] > b[i]) out[i] = 1;
    else if (a[i - 1] >= b[i - 1] && a[i] < b[i]) out[i] = -1;
  }
  return out;
}

/** 收盘价穿过某个值：上穿 +1，下穿 -1 */
export function crossLevel(values, level) {
  const out = new Array(values.length).fill(0);
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] === null || values[i - 1] === null) continue;
    if (values[i - 1] <= level && values[i] > level) out[i] = 1;
    else if (values[i - 1] >= level && values[i] < level) out[i] = -1;
  }
  return out;
}

/**
 * 信号的事后检验：信号出现后 horizon 根的平均涨跌和命中率。
 * 只统计后面还有足够数据的信号，避免用不完整样本。
 */
export function forwardStats(candles, signals, horizon = 20) {
  let count = 0;
  let hits = 0;
  let sum = 0;
  let aligned = 0;
  for (let i = 0; i < signals.length; i += 1) {
    const dir = signals[i];
    if (!dir) continue;
    const end = i + horizon;
    if (end >= candles.length) continue;
    const ret = (candles[end].c - candles[i].c) / candles[i].c;
    count += 1;
    sum += ret;
    aligned += dir * ret;
    if ((dir > 0 && ret > 0) || (dir < 0 && ret < 0)) hits += 1;
  }
  return {
    count,
    hitRate: count ? hits / count : null,
    avgRet: count ? sum / count : null,
    avgAligned: count ? aligned / count : null,
    horizon,
  };
}

/** 中位数 */
export function median(values) {
  const list = values.filter((v) => v !== null && v !== undefined && Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = (list.length - 1) / 2;
  const lo = Math.floor(mid);
  const hi = Math.ceil(mid);
  return (list[lo] + list[hi]) / 2;
}

/** 分位数：q=0.5 就是中位数，q=0.2 取偏低的那一档 */
export function quantile(values, q = 0.5) {
  const list = values.filter((v) => v !== null && v !== undefined && Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  const pos = (list.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return list[lo];
  return list[lo] + (list[hi] - list[lo]) * (pos - lo);
}

/**
 * 滚动分位数：每个位置看它前面 n 根（含自己）的分位值。
 * 样本不足 minCount 时给 null，避免刚开始就画出不可靠的基线。
 */
export function rollingQuantile(values, n = 120, q = 0.5, minCount = 20) {
  const out = new Array(values.length).fill(null);
  for (let i = 0; i < values.length; i += 1) {
    const window = [];
    for (let j = Math.max(0, i - n + 1); j <= i; j += 1) {
      const v = values[j];
      if (v !== null && v !== undefined && Number.isFinite(v)) window.push(v);
    }
    if (window.length < Math.min(minCount, n)) continue;
    out[i] = quantile(window, q);
  }
  return out;
}