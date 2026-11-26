/* 标的代码解析：把用户输入的写法统一成东财行情 id（形如 1.600519） */

export const MARKET_PREFIX = { sh: 1, sz: 0, bj: 0, hk: 116, us: 105 };

export const PERIODS = {
  day: { klt: 101, label: '日线', defaultBars: 250 },
  week: { klt: 102, label: '周线', defaultBars: 80 },
  month: { klt: 103, label: '月线', defaultBars: 60 },
};

export const ADJUSTS = { qfq: 1, none: 0, hfq: 2 };
export const ADJUST_LABELS = { qfq: '前复权', none: '不复权', hfq: '后复权' };

/** 东财能取到K线的市场号：0/1 沪深京，105 美股，116 港股 */
const USABLE_MARKETS = new Set([0, 1, 105, 116]);

/** 带市场前缀或 secid 的显式写法；认不出来返回 null */
export function parseExplicitSymbol(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const secidDirect = text.match(/^(\d{1,3})\.([A-Za-z0-9_-]+)$/);
  if (secidDirect) return { secid: `${Number(secidDirect[1])}.${secidDirect[2].toUpperCase()}` };
  const prefix = text.match(/^(SH|SZ|BJ|HK|US)([A-Za-z0-9_.-]+)$/i);
  if (prefix) {
    return { secid: `${MARKET_PREFIX[prefix[1].toLowerCase()]}.${prefix[2].toUpperCase()}` };
  }
  const suffix = text.match(/^([A-Za-z0-9_-]+)\.(SH|SZ|BJ|HK|US)$/i);
  if (suffix) {
    return { secid: `${MARKET_PREFIX[suffix[2].toLowerCase()]}.${suffix[1].toUpperCase()}` };
  }
  return null;
}

/** 猜市场：纯数字按首位猜沪深京/港股，字母按美股 */
export function guessSecids(raw) {
  const text = String(raw || '').trim().toUpperCase();
  if (/^\d{4,6}$/.test(text)) {
    const first = text[0];
    const market = '69'.includes(first) ? 1 : text.length === 5 ? 116 : 0;
    return [`${market}.${text}`];
  }
  if (/^[A-Z][A-Z0-9.-]{0,11}$/.test(text)) {
    return [`105.${text}`, `116.${text}`];
  }
  return [];
}

export function inferMarket(secid) {
  return Number(String(secid).split('.')[0]);
}

/** 挑选要展示的候选：只要沪深京、港股、美股，跳过债券 */
export function pickSuggestItems(payload, limit = 20) {
  const rows = payload?.QuotationCodeTable?.Data;
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  const domestic = [];
  const hk = [];
  const us = [];
  for (const row of rows) {
    const quoteId = String(row.QuoteID || '');
    const market = Number(quoteId.split('.')[0]);
    if (!USABLE_MARKETS.has(market)) continue;
    if (row.Classify === 'Bond' || String(row.SecurityTypeName || '').includes('债')) continue;
    if (seen.has(quoteId)) continue;
    seen.add(quoteId);
    const item = {
      secid: quoteId,
      code: row.Code,
      name: row.Name,
      market,
      type: row.SecurityTypeName || row.Classify || '',
    };
    if (market === 116) hk.push(item);
    else if (market === 105) us.push(item);
    else domestic.push(item);
  }
  return [...domestic, ...hk, ...us].slice(0, limit);
}

/** 沪深京标的默认后复权（避免早年出现负价），指数与港美股不处理 */
export function defaultAdjustForMarket(market) {
  return market === 0 || market === 1 ? 'hfq' : 'none';
}
