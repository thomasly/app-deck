/* 股债对照的数据层：抓行情 → 合并 → 落盘 → 给接口读
 *
 * 序列口径（和网页上的说明一一对应）：
 *   cn_stock      沪深300       腾讯财经      2005-04 起
 *   cn_stock_sh   上证综指      腾讯财经      1990-12 起
 *   cn_bond       上证国债指数  腾讯财经      2003-02 起（票息计入指数）
 *   us_stock      标普500       腾讯财经      1990-01 起
 *   us_bond_ief   7-10年美债ETF 雪球          2002-07 起（纯价格 / 前复权两种）
 *   us_bond_tlt   20年+美债ETF  雪球          2002-07 起
 *   cn_y10/cn_y2  中债收益率    东方财富      2002-01 起
 *   us_y10/us_y2  美债收益率    美国财政部    1990-01 起
 *   us_bond_synth10  美国10年期国债(合成)  按财政部 10 年期收益率还原，1990-01 起
 *
 * 刷新：完整抓取（一年一批）或增量抓取（只补最近一段），合并后原子写入 data/bondstock.json。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const TENCENT = 'https://web.ifzq.gtimg.cn/appstock/app/kline/kline';
const XQ_HOME = 'https://xueqiu.com/';
const XQ_KLINE = 'https://stock.xueqiu.com/v5/stock/chart/kline.json';
const TREASURY_CSV = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv';
const EM_DATA = 'https://datacenter-web.eastmoney.com/api/data/v1/get';

const DAY = 86400000;
const STALE_MS = 12 * 3600 * 1000;
const SPRINGFILE = 'bondstock.json';

export const SERIES_META = {
  cn_stock: { name: '沪深300', unit: '点', source: '腾讯财经' },
  cn_stock_sh: { name: '上证综指', unit: '点', source: '腾讯财经' },
  cn_bond: { name: '上证国债指数', unit: '点', source: '腾讯财经' },
  us_stock: { name: '标普500', unit: '点', source: '腾讯财经' },
  us_bond_synth10: { name: '美国10年期国债(合成)', unit: '指数', source: '美国财政部·推算' },
  us_bond_ief_tr: { name: '美国7-10年国债IEF(含分红)', unit: '美元', source: '雪球' },
  us_bond_tlt_tr: { name: '美国20年+国债TLT(含分红)', unit: '美元', source: '雪球' },
  us_bond_ief: { name: '美国7-10年国债IEF(纯价格)', unit: '美元', source: '雪球' },
  us_bond_tlt: { name: '美国20年+国债TLT(纯价格)', unit: '美元', source: '雪球' },
  cn_y10: { name: '中国10年期国债收益率', unit: '%', source: '东方财富(中债)' },
  cn_y2: { name: '中国2年期国债收益率', unit: '%', source: '东方财富(中债)' },
  us_y10: { name: '美国10年期国债收益率', unit: '%', source: '美国财政部' },
  us_y2: { name: '美国2年期国债收益率', unit: '%', source: '美国财政部' },
};

/* ---------------- 基础工具 ---------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getText(url, { headers = {}, timeout = 20000, retries = 3 } = {}) {
  let lastErr = null;
  for (let i = 0; i <= retries; i += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, ...headers },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (i < retries) await sleep(400 * (i + 1));
    }
  }
  throw lastErr ?? new Error('请求失败');
}

async function getJSON(url, opts) {
  return JSON.parse(await getText(url, opts));
}

/** 2026-12-11 / 12/11/2026 / 20261211 → 20261211 */
export function toDayInt(text) {
  const s = String(text ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return Number(m[1] + m[2].padStart(2, '0') + m[3].padStart(2, '0'));
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return Number(m[3] + m[1].padStart(2, '0') + m[2].padStart(2, '0'));
  m = s.match(/^(\d{8})$/);
  if (m) return Number(m[1]);
  return null;
}

export function dayIntToDate(n) {
  return new Date(Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100));
}

function todayInt() {
  const now = new Date(Date.now() + 8 * 3600 * 1000); // 按北京时间取「今天」
  return now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
}

/** 合并两段 [[day, value]]，新的覆盖旧的，按日期升序 */
export function mergePoints(oldPts = [], newPts = []) {
  const map = new Map();
  for (const p of oldPts) if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) map.set(p[0], p[1]);
  for (const p of newPts || []) if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) map.set(p[0], p[1]);
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
}

export function lastDay(points = []) {
  return points.length ? points[points.length - 1][0] : null;
}

function shiftDays(dayInt, days) {
  const d = new Date(dayIntToDate(dayInt).getTime() + days * DAY);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

/* ---------------- 腾讯财经：指数日线（分段取，单次最多 2000 根） ---------------- */

export async function fetchTencentSeries(code, startYear, endYear = new Date().getFullYear(), { chunkYears = 4, startDay = null, endDay = null } = {}) {
  const out = [];
  if (startDay && endDay) {
    const url = `${TENCENT}?param=${code},day,${fmtYmd(startDay)},${fmtYmd(endDay)},2000`;
    const payload = await getJSON(url, { headers: { Referer: 'https://gu.qq.com/' } });
    const node = payload?.data?.[code] ?? {};
    for (const row of node.day || node.qfqday || []) {
      const d = toDayInt(row[0]);
      if (d && Number.isFinite(Number(row[2]))) out.push([d, Number(row[2])]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }
  for (let y = startYear; y <= endYear; y += chunkYears) {
    const a = y;
    const b = Math.min(y + chunkYears - 1, endYear);
    const url = `${TENCENT}?param=${code},day,${a}-01-01,${b}-12-31,2000`;
    try {
      const payload = await getJSON(url, { headers: { Referer: 'https://gu.qq.com/' } });
      const node = payload?.data?.[code] ?? {};
      for (const row of node.day || node.qfqday || []) {
        const d = toDayInt(row[0]);
        if (d && Number.isFinite(Number(row[2]))) out.push([d, Number(row[2])]);
      }
    } catch {
      // 某一段拿不到就跳过，别把整轮刷新拖垮
    }
    await sleep(120);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

function fmtYmd(dayInt) {
  const s = String(dayInt);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/* ---------------- 雪球：美股 ETF（前复权 = 含分红，normal = 纯价格） ---------------- */

let xqCookie = '';

export async function xueqiuCookie(force = false) {
  if (xqCookie && !force) return xqCookie;
  const res = await fetch(XQ_HOME, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  const jar = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  xqCookie = jar.map((c) => c.split(';')[0]).join('; ');
  return xqCookie;
}

export async function fetchXueqiuSeries(symbol, type = 'before', { pages = 12, count = -800, untilDay = null } = {}) {
  const out = [];
  let begin = untilDay ? dayIntToDate(untilDay).getTime() + DAY : Date.now();
  let cookie = await xueqiuCookie();
  let tries = 0;
  for (let page = 0; page < pages; page += 1) {
    const url = `${XQ_KLINE}?symbol=${symbol}&begin=${begin}&period=day&type=${type}&count=${count}&indicator=kline`;
    let payload = null;
    try {
      payload = await getJSON(url, { headers: { Referer: 'https://xueqiu.com/', Cookie: cookie } });
    } catch (err) {
      // 403 多半是 cookie 过期，换一次再试
      if (tries < 2) {
        tries += 1;
        cookie = await xueqiuCookie(true);
        page -= 1;
        continue;
      }
      break;
    }
    const items = payload?.data?.item || [];
    if (!items.length) break;
    for (const it of items) {
      const ts = it[0];
      const close = it[5];
      if (!Number.isFinite(close) || !close) continue;
      const d = new Date(ts + 8 * 3600 * 1000);
      out.push([d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), close]);
    }
    begin = items[0][0] - DAY;
    if (items.length < 10) break;
    await sleep(150);
  }
  return mergePoints([], out);
}

/* ---------------- 美国财政部：每日国债收益率曲线 ---------------- */

export async function fetchTreasuryYields(years) {
  const ten = [];
  const two = [];
  for (const y of years) {
    const url = `${TREASURY_CSV}/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`;
    let text = '';
    try {
      text = await getText(url, { timeout: 30000 });
    } catch {
      continue;
    }
    const lines = text.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) continue;
    const head = lines[0].split(',');
    const i10 = head.findIndex((h) => h.trim().replace(/"/g, '') === '10 Yr');
    const i2 = head.findIndex((h) => h.trim().replace(/"/g, '') === '2 Yr');
    if (i10 < 0 || i2 < 0) continue;
    for (const line of lines.slice(1)) {
      const p = line.split(',');
      const d = toDayInt(p[0]);
      if (!d) continue;
      const v10 = Number(p[i10]);
      const v2 = Number(p[i2]);
      if (Number.isFinite(v10) && v10 > 0) ten.push([d, v10]);
      if (Number.isFinite(v2) && v2 > 0) two.push([d, v2]);
    }
  }
  return { ten: mergePoints([], ten), two: mergePoints([], two) };
}

/* ---------------- 东方财富：中债收益率 ---------------- */

export async function fetchCnYields({ sinceDay = null, pageSize = 500 } = {}) {
  const fields = ['EMM00588704', 'EMM00166462', 'EMM00166466', 'EMM00166469'];
  const out = { cn_y2: [], cn_y10: [] };
  const filter = sinceDay ? `&filter=${encodeURIComponent(`(SOLAR_DATE>='${fmtYmd(sinceDay)}')`)}` : '';
  let page = 1;
  for (; page < 80; page += 1) {
    const url = `${EM_DATA}?reportName=RPTA_WEB_TREASURYYIELD&columns=SOLAR_DATE,${fields.join(',')}`
      + `&pageNumber=${page}&pageSize=${pageSize}&sortColumns=SOLAR_DATE&sortTypes=1${filter}`;
    const payload = await getJSON(url, { headers: { Referer: 'https://data.eastmoney.com/' } });
    const rows = payload?.result?.data || [];
    if (!rows.length) break;
    for (const r of rows) {
      const d = toDayInt(r.SOLAR_DATE);
      if (!d) continue;
      if (Number.isFinite(r.EMM00166466)) out.cn_y10.push([d, r.EMM00166466]);
      if (Number.isFinite(r.EMM00588704)) out.cn_y2.push([d, r.EMM00588704]);
    }
    if (page >= (payload?.result?.pages || 0)) break;
    await sleep(120);
  }
  return { cn_y10: mergePoints([], out.cn_y10), cn_y2: mergePoints([], out.cn_y2) };
}

/* ---------------- 合成指数：把 10 年期收益率还原成价格 ---------------- */

/**
 * 持有一天的总回报倍数。
 * 假设上日收盘买入一只「面值 100、票面利率 = 上日收益率、10 年到期」的平价国债，
 * 今日按今日收益率折现剩余现金流，再加上这期间到账的票息。
 */
export function parBondDayReturn(yPrev, yNow, dtYears) {
  const c = yPrev / 2;
  let pv = 0;
  let cash = 0;
  for (let k = 1; k <= 20; k += 1) {
    const tau = 0.5 * k - dtYears;
    if (tau > 0) pv += (c * 100) / Math.pow(1 + yNow / 2, 2 * tau);
    else cash += c * 100;
  }
  const tauLast = 10 - dtYears;
  if (tauLast > 0) pv += 100 / Math.pow(1 + yNow / 2, 2 * tauLast);
  return (pv + cash) / 100;
}

/** 收益率序列（百分数）→ 恒定 10 年久期的全收益指数，起点 100 */
export function buildSyntheticIndex(yieldPoints = []) {
  const out = [];
  let idx = 100;
  let prev = null;
  for (const [day, pct] of yieldPoints) {
    if (!Number.isFinite(pct) || pct <= 0) continue;
    if (prev) {
      if (day <= prev.day) continue; // 重复或乱序的日期直接跳过
      const dt = (dayIntToDate(day).getTime() - dayIntToDate(prev.day).getTime()) / DAY / 365.25;
      if (dt > 0 && dt < 0.2) idx *= parBondDayReturn(prev.pct / 100, pct / 100, dt);
    }
    out.push([day, Math.round(idx * 10000) / 10000]);
    prev = { day, pct };
  }
  return out;
}

/* ---------------- 抓取编排 ---------------- */

const TEN_YEAR_SERIES = [
  ['cn_stock', 'sh000300', 2005],
  ['cn_stock_sh', 'sh000001', 1990],
  ['cn_bond', 'sh000012', 2003],
  ['us_stock', 'us.INX', 1990],
];

const XQ_SERIES = [
  ['us_bond_ief_tr', 'IEF', 'before'],
  ['us_bond_tlt_tr', 'TLT', 'before'],
  ['us_bond_ief', 'IEF', 'normal'],
  ['us_bond_tlt', 'TLT', 'normal'],
];

/**
 * 抓一轮数据。existing 有值时走增量：只补最近一段再合并。
 * 返回 { series, warnings, mode }
 */
export async function collect({ existing = null, force = false } = {}) {
  const warnings = [];
  const mode = existing && !force ? 'incremental' : 'full';
  const series = {};
  const yearNow = new Date().getFullYear();
  const old = existing?.series || {};

  const carry = (key) => (Array.isArray(old[key]?.points) ? old[key].points : []);
  const near = (key) => {
    const d = lastDay(carry(key));
    return d ? shiftDays(d, -45) : null;
  };

  // 1) 腾讯的指数
  for (const [key, code, fromYear] of TEN_YEAR_SERIES) {
    try {
      let pts;
      const since = near(key);
      if (mode === 'incremental' && since) {
        pts = mergePoints(carry(key), await fetchTencentSeries(code, 0, 0, { startDay: since, endDay: todayInt() }));
      } else {
        pts = await fetchTencentSeries(code, fromYear, yearNow);
      }
      if (!pts.length) throw new Error('没取到数据');
      series[key] = { ...SERIES_META[key], points: pts };
    } catch (err) {
      series[key] = { ...SERIES_META[key], points: carry(key) };
      warnings.push(`${SERIES_META[key].name}：${err.message}`);
    }
  }

  // 2) 雪球的 ETF
  for (const [key, symbol, type] of XQ_SERIES) {
    try {
      const since = near(key);
      const incremental = mode === 'incremental' && since;
      const pts = mergePoints(
        incremental ? carry(key) : [],
        await fetchXueqiuSeries(symbol, type, incremental ? { count: -90, pages: 2, untilDay: null } : {}),
      );
      if (!pts.length) throw new Error('没取到数据');
      series[key] = { ...SERIES_META[key], points: pts };
    } catch (err) {
      series[key] = { ...SERIES_META[key], points: carry(key) };
      warnings.push(`${SERIES_META[key].name}：${err.message}`);
    }
  }

  // 3) 美国财政部收益率（1990 起按年抓；增量只补今年和去年）
  try {
    const years = mode === 'incremental' ? [yearNow - 1, yearNow] : Array.from({ length: yearNow - 1990 + 1 }, (_, i) => 1990 + i);
    const { ten, two } = await fetchTreasuryYields(years);
    const tenPts = mode === 'incremental' ? mergePoints(carry('us_y10'), ten) : ten;
    const twoPts = mode === 'incremental' ? mergePoints(carry('us_y2'), two) : two;
    series.us_y10 = { ...SERIES_META.us_y10, points: tenPts };
    series.us_y2 = { ...SERIES_META.us_y2, points: twoPts };
  } catch (err) {
    series.us_y10 = { ...SERIES_META.us_y10, points: carry('us_y10') };
    series.us_y2 = { ...SERIES_META.us_y2, points: carry('us_y2') };
    warnings.push(`美债收益率：${err.message}`);
  }

  // 4) 中债收益率
  try {
    const since = mode === 'incremental' ? near('cn_y10') : null;
    const got = await fetchCnYields({ sinceDay: since });
    series.cn_y10 = { ...SERIES_META.cn_y10, points: mergePoints(since ? carry('cn_y10') : [], got.cn_y10) };
    series.cn_y2 = { ...SERIES_META.cn_y2, points: mergePoints(since ? carry('cn_y2') : [], got.cn_y2) };
  } catch (err) {
    series.cn_y10 = { ...SERIES_META.cn_y10, points: carry('cn_y10') };
    series.cn_y2 = { ...SERIES_META.cn_y2, points: carry('cn_y2') };
    warnings.push(`中债收益率：${err.message}`);
  }

  // 5) 合成 10 年期美债指数：始终用最新的美债收益率重算
  const synth = buildSyntheticIndex(series.us_y10.points.filter((p) => p[0] >= 19900102));
  series.us_bond_synth10 = { ...SERIES_META.us_bond_synth10, points: synth };

  return { series, warnings, mode };
}

/* ---------------- 落盘与状态 ---------------- */

export function createBondStockStore({ dataDir, now = () => Date.now(), logger = console, collector = collect } = {}) {
  const file = path.join(dataDir, SPRINGFILE);
  let state = null; // { generatedAt, generatedAtMs, series, warnings }
  let refreshing = null;
  let lastError = '';

  async function load() {
    if (state) return state;
    try {
      const raw = await readFile(file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.series) {
        state = {
          generatedAt: parsed.generatedAt || '',
          generatedAtMs: Date.parse(parsed.generatedAt) || 0,
          series: parsed.series,
          warnings: parsed.warnings || [],
        };
      }
    } catch {
      state = null;
    }
    return state;
  }

  async function save(next) {
    await mkdir(dataDir, { recursive: true });
    const payload = JSON.stringify(next);
    const tmp = `${file}.tmp`;
    await writeFile(tmp, payload, 'utf8');
    await rename(tmp, file);
    state = next;
  }

  function isStale() {
    if (!state) return true;
    return now() - state.generatedAtMs > STALE_MS;
  }

  /** 起一轮刷新；已有刷新在跑就复用同一个 Promise */
  function refresh({ force = false } = {}) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const started = now();
      try {
        const existing = state;
        const { series, warnings, mode } = await collector({ existing, force });
        const next = {
          generatedAt: new Date(started).toISOString(),
          generatedAtMs: started,
          series,
          warnings,
          mode,
        };
        await save(next);
        lastError = '';
        logger.log?.(`股债对照数据已更新（${mode}）：${Object.keys(series).length} 条序列，${warnings.length} 个提醒`);
        return next;
      } catch (err) {
        lastError = err?.message || '刷新失败';
        logger.warn?.(`股债对照数据刷新失败：${lastError}`);
        throw err;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  /** 读数据：过期就先在后台起一轮刷新，但立刻把现有数据给出去 */
  async function read() {
    await load();
    if (isStale() && !refreshing) refresh().catch(() => {});
    return {
      ok: Boolean(state),
      generatedAt: state?.generatedAt || '',
      generatedAtMs: state?.generatedAtMs || 0,
      stale: isStale(),
      refreshing: Boolean(refreshing),
      mode: state?.mode || '',
      warnings: state?.warnings || [],
      error: lastError,
      series: state?.series || {},
    };
  }

  return { file, load, read, refresh, isStale, get refreshing() { return Boolean(refreshing); } };
}
