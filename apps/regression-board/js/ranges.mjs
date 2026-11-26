/* 日期区间换算：把用户选的起止日期落到K线的下标上，并提供“近1个月/1年/3年”这类快捷区间 */

/** 把 'YYYY-MM-DD' / 'YYYY/M/D' 统一成补零的 ISO 日期；认不出就返回 null */
export function normalizeDate(value) {
  const text = String(value || '').trim();
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 第一条日期 ≥ date 的下标；没有就返回 candles.length */
export function firstIndexOnOrAfter(candles, date) {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].d < date) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 最后一条日期 ≤ date 的下标；没有就返回 -1 */
export function lastIndexOnOrBefore(candles, date) {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].d <= date) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * 把起止日期落到实际有数据的下标区间。
 * 日期写反了会自动对调；区间里没有交易日则返回 null。
 */
export function resolveDateRange(candles, startDate, endDate) {
  if (!Array.isArray(candles) || !candles.length) return null;
  const a = normalizeDate(startDate);
  const b = normalizeDate(endDate);
  if (!a || !b) return null;
  const [from, to] = a <= b ? [a, b] : [b, a];
  const start = firstIndexOnOrAfter(candles, from);
  const end = lastIndexOnOrBefore(candles, to);
  if (start >= candles.length || end < 0 || start > end) return null;
  return { start, end, from, to, swapped: a > b };
}

/** 在 ISO 日期上加减月份，月底会自动压到目标月的最后一天 */
export function shiftMonths(dateStr, months) {
  const iso = normalizeDate(dateStr);
  if (!iso) return null;
  const [y, mo, d] = iso.split('-').map(Number);
  const total = y * 12 + (mo - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 快捷区间的跨度换算成月数 */
export const QUICK_SPANS = {
  '1m': { months: -1, label: '近1个月' },
  '1y': { months: -12, label: '近1年' },
  '3y': { months: -36, label: '近3年' },
};

/**
 * 生成快捷区间的起止日期：以数据最后一根K线的日期为终点往上推。
 * 数据太短时自动退到第一根，不会返回区间外的日期。
 */
export function quickRangeDates(candles, span) {
  const cfg = QUICK_SPANS[span];
  if (!cfg || !Array.isArray(candles) || !candles.length) return null;
  const end = candles[candles.length - 1].d;
  const first = candles[0].d;
  let start = shiftMonths(end, cfg.months);
  if (!start || start < first) start = first;
  return { start, end };
}
