/* 行情数据层：把用户在网页上输入的东西解析成标的口径，再向东方财富拉K线 */
import {
  ADJUSTS,
  ADJUST_LABELS,
  PERIODS,
  defaultAdjustForMarket,
  inferMarket,
  parseExplicitSymbol,
  pickSuggestItems,
  guessSecids,
} from './symbols.mjs';

const EM = {
  kline: 'https://push2his.eastmoney.com/api/qt/stock/kline/get',
  trends: 'https://push2his.eastmoney.com/api/qt/stock/trends2/get',
  suggest: 'https://searchapi.eastmoney.com/api/suggest/get',
};
const SUGGEST_TOKEN = 'D43BF722C8E33BDC906FB84D85E326E8';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// 东财 k线字段：f51 日期 f52 开 f53 收 f54 高 f55 低 f56 量 f57 额 f58 振幅 f59 涨跌幅 f60 涨跌额 f61 换手
const KLINE_FIELDS1 = 'f1,f2,f3,f4,f5,f6';
const KLINE_FIELDS2 = 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61';

const CACHE_TTL = 5 * 60 * 1000;
const CACHE_MAX = 80;
const cache = new Map();

function cacheGet(key, ttl = CACHE_TTL) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

function httpError(message, status = 502) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export async function fetchJSON(url, { timeout = 12000, retries = 1 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Referer: 'https://quote.eastmoney.com/', Accept: '*/*' },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`上游返回 ${res.status}`);
      return JSON.parse(await res.text());
    } catch (err) {
      lastErr = err;
      if (err?.name === 'AbortError') break;
    }
  }
  throw lastErr ?? new Error('上游请求失败');
}

function num(raw) {
  if (raw === undefined || raw === null || raw === '' || raw === '-') return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

export function buildKlineUrl(secid, klt, fqt) {
  const params = new URLSearchParams({
    secid,
    fields1: KLINE_FIELDS1,
    fields2: KLINE_FIELDS2,
    klt: String(klt),
    fqt: String(fqt),
    beg: '0',
    end: '20500101',
  });
  return `${EM.kline}?${params.toString()}`;
}

export function normalizeCandles(klines) {
  const rows = [];
  for (const line of klines || []) {
    if (typeof line !== 'string') continue;
    const parts = line.split(',');
    if (parts.length < 6) continue;
    const candle = {
      d: parts[0],
      o: num(parts[1]),
      c: num(parts[2]),
      h: num(parts[3]),
      l: num(parts[4]),
      v: num(parts[5]),
      chgPct: num(parts[8]),
    };
    if (candle.o === null || candle.c === null) continue;
    if (candle.h === null) candle.h = Math.max(candle.o, candle.c);
    if (candle.l === null) candle.l = Math.min(candle.o, candle.c);
    if (candle.h < candle.l) candle.h = candle.l;
    rows.push(candle);
  }
  rows.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  const unique = [];
  for (const row of rows) {
    if (unique.length && unique[unique.length - 1].d === row.d) continue;
    unique.push(row);
  }
  return unique;
}

export async function fetchKline(secid, klt, fqt) {
  const key = `kline:${secid}:${klt}:${fqt}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  let payload;
  try {
    payload = await fetchJSON(buildKlineUrl(secid, klt, fqt));
  } catch (err) {
    return { ok: false, reason: `上游连不上：${err.message}` };
  }
  if (!payload || payload.rc !== 0 || !payload.data || !Array.isArray(payload.data.klines)) {
    return { ok: false, reason: '上游没有这个标的的K线' };
  }
  const candles = normalizeCandles(payload.data.klines);
  if (candles.length < 2) return { ok: false, reason: 'K线少于两条' };
  const value = {
    ok: true,
    code: String(payload.data.code ?? ''),
    name: String(payload.data.name ?? ''),
    market: Number(payload.data.market),
    decimal: Number(payload.data.decimal),
    candles,
  };
  cacheSet(key, value);
  return value;
}

async function suggestCandidates(raw) {
  const key = `suggest:${raw}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const url = `${EM.suggest}?input=${encodeURIComponent(raw)}&type=14&token=${SUGGEST_TOKEN}&count=20`;
  const payload = await fetchJSON(url);
  const list = pickSuggestItems(payload, 20);
  cacheSet(key, list);
  return list;
}

export async function resolveCandidates(input, explicitSecid = null) {
  if (explicitSecid) return [{ secid: explicitSecid, kind: 'explicit', name: '', code: '' }];
  const explicit = parseExplicitSymbol(input);
  if (explicit) return [{ ...explicit, kind: 'explicit', name: '', code: '' }];
  let suggestions = [];
  try {
    suggestions = await suggestCandidates(String(input || '').trim());
  } catch {
    suggestions = [];
  }
  const list = suggestions.map((s) => ({ ...s, kind: 'suggest' }));
  for (const secid of guessSecids(input)) {
    if (!list.some((item) => item.secid === secid)) list.push({ secid, kind: 'guess', name: '', code: String(input).trim() });
  }
  return list;
}

export function sanitizeParams(searchParams) {
  const period = String(searchParams.get('period') || 'day');
  if (!PERIODS[period]) throw httpError('周期只能是 day / week / month', 400);
  const adjustRaw = String(searchParams.get('adjust') || '');
  if (adjustRaw && !(adjustRaw in ADJUSTS)) throw httpError('复权方式只能是 qfq / none / hfq', 400);
  const symbol = String(searchParams.get('symbol') || '').trim();
  const secid = String(searchParams.get('secid') || '').trim();
  if (!symbol && !secid) throw httpError('请先填写标的代码或名称', 400);
  return { period, adjust: adjustRaw || null, symbol, secid: secid || null };
}

export async function handleKline(searchParams) {
  const { period, adjust, symbol, secid } = sanitizeParams(searchParams);
  const candidates = await resolveCandidates(symbol, secid);
  if (!candidates.length) {
    throw httpError(`没找到「${symbol}」这个标的。可以试试加市场前缀，例如 sh600519、sz000001、hk00700`, 404);
  }
  const klt = PERIODS[period].klt;
  const tried = [];
  let resolved = null;
  let chosen = null;
  for (const cand of candidates.slice(0, 6)) {
    const market = cand.market ?? inferMarket(cand.secid);
    const useAdjust = adjust || defaultAdjustForMarket(market);
    const result = await fetchKline(cand.secid, klt, ADJUSTS[useAdjust]);
    if (result.ok) {
      resolved = result;
      chosen = { secid: cand.secid, market: result.market || market, adjust: useAdjust };
      break;
    }
    tried.push(cand.secid);
    // 用户明确指定了标的，失败就把原因抛出来，别去猜别的代码
    if (cand.kind === 'explicit') break;
  }
  if (!resolved) {
    throw httpError(`没能取到「${symbol}」的行情数据${tried.length ? `（试过 ${tried.join('、')}）` : ''}`, 404);
  }
  return {
    ok: true,
    symbol: {
      input: symbol,
      secid: chosen.secid,
      code: resolved.code,
      name: resolved.name,
      market: chosen.market,
      adjust: chosen.adjust,
      adjustLabel: ADJUST_LABELS[chosen.adjust],
    },
    period,
    periodLabel: PERIODS[period].label,
    count: resolved.candles.length,
    decimal: Number.isFinite(resolved.decimal) ? resolved.decimal : 2,
    from: resolved.candles[0].d,
    to: resolved.candles[resolved.candles.length - 1].d,
    candles: resolved.candles,
    candidates: candidates.map((c) => ({
      secid: c.secid,
      code: c.code ?? '',
      name: c.name ?? '',
      type: c.type ?? '',
      market: c.market ?? inferMarket(c.secid),
    })),
  };
}

export async function handleSuggest(searchParams) {
  const q = String(searchParams.get('q') || '').trim();
  if (!q) return { ok: true, items: [] };
  let items = [];
  try {
    items = await suggestCandidates(q);
  } catch {
    items = [];
  }
  return {
    ok: true,
    items: items.slice(0, 8).map((i) => ({ secid: i.secid, code: i.code, name: i.name, type: i.type, market: i.market })),
  };
}

/* ---------------- 分时 ---------------- */

export function buildTrendsUrl(secid, ndays = 1) {
  const params = new URLSearchParams({
    secid,
    fields1: 'f1,f2,f3,f4,f5,f6,f7,f8',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58',
    iscr: '0',
    ndays: String(ndays),
  });
  return `${EM.trends}?${params.toString()}`;
}

/** 东财分时字段：f51 时间 f52 开 f53 收 f54 高 f55 低 f56 量 f57 额 f58 均价 */
export function normalizeTrends(lines) {
  const points = [];
  for (const line of lines || []) {
    if (typeof line !== 'string') continue;
    const parts = line.split(',');
    if (parts.length < 3) continue;
    const stamp = parts[0];
    const price = num(parts[2]);
    if (price === null) continue;
    const avg = num(parts[7]);
    points.push({
      date: stamp.slice(0, 10),
      time: stamp.slice(11, 16),
      price,
      avg: avg !== null ? avg : price,
      volume: num(parts[5]) ?? 0,
    });
  }
  return points;
}

export async function fetchTrends(secid, ndays = 1) {
  const key = `trends:${secid}:${ndays}`;
  const cached = cacheGet(key, 60 * 1000);
  if (cached) return cached;
  let payload;
  try {
    payload = await fetchJSON(buildTrendsUrl(secid, ndays));
  } catch (err) {
    return { ok: false, reason: `上游连不上：${err.message}` };
  }
  if (!payload || payload.rc !== 0 || !payload.data) return { ok: false, reason: '上游没有这个标的的分时数据' };
  const points = normalizeTrends(payload.data.trends);
  if (!points.length) return { ok: false, reason: '分时数据是空的' };
  const value = {
    ok: true,
    code: String(payload.data.code ?? ''),
    name: String(payload.data.name ?? ''),
    market: Number(payload.data.market),
    decimal: Number(payload.data.decimal),
    preClose: num(payload.data.preClose),
    date: points[points.length - 1].date,
    points,
  };
  cacheSet(key, value);
  return value;
}

export async function handleTrends(searchParams) {
  const symbol = String(searchParams.get('symbol') || '').trim();
  const secid = String(searchParams.get('secid') || '').trim();
  if (!symbol && !secid) throw httpError('请先填写标的代码或名称', 400);
  const candidates = await resolveCandidates(symbol, secid);
  if (!candidates.length) throw httpError(`没找到「${symbol}」这个标的`, 404);
  let result = null;
  let chosen = null;
  const tried = [];
  for (const cand of candidates.slice(0, 6)) {
    const got = await fetchTrends(cand.secid, 1);
    if (got.ok) {
      result = got;
      chosen = cand;
      break;
    }
    tried.push(cand.secid);
    if (cand.kind === 'explicit') break;
  }
  if (!result) throw httpError(`没能取到「${symbol}」的分时数据${tried.length ? `（试过 ${tried.join('、')}）` : ''}`, 404);

  const prices = result.points.map((p) => p.price);
  const last = prices[prices.length - 1];
  const preClose = result.preClose ?? prices[0];
  const change = preClose ? last - preClose : 0;
  return {
    ok: true,
    symbol: {
      secid: chosen.secid,
      code: result.code,
      name: result.name,
      market: Number.isFinite(result.market) ? result.market : inferMarket(chosen.secid),
      decimal: Number.isFinite(result.decimal) ? result.decimal : 2,
    },
    date: result.date,
    preClose,
    last,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    change,
    changePct: preClose ? (change / preClose) * 100 : 0,
    points: result.points,
  };
}