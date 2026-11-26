/* 存档：把「标的 + 区间 + 核函数 + 系数」存成一个可复用的方案，落在本地 JSON 文件里 */

import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

const MAX_ITEMS = 500;

/** 只留真正的数字，挡掉 null、空串、布尔和 NaN / Infinity */
function cleanNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean' || typeof v === 'object') return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function cleanText(v, maxLength) {
  const text = String(v ?? '').trim();
  if (!text) return '';
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

/**
 * 把前端传来的存档洗成固定结构。
 * 认不出必要字段就返回 { error }，由调用方回 400。
 */
export function sanitizePresetInput(input) {
  if (!input || typeof input !== 'object') return { error: '存档内容不能为空' };
  const symbol = input.symbol;
  if (!symbol || typeof symbol !== 'object') return { error: '缺少标的' };
  const secid = cleanText(symbol.secid, 40);
  if (!secid) return { error: '缺少标的代码' };
  const formula = cleanText(input.formula, 2000);
  if (!formula) return { error: '缺少核函数表达式' };

  const values = {};
  const rawValues = input.values ?? {};
  if (typeof rawValues === 'object' && rawValues !== null) {
    for (const [name, raw] of Object.entries(rawValues)) {
      const key = cleanText(name, 40);
      if (!key) continue;
      const n = cleanNumber(raw);
      if (n !== null) values[key] = n;
    }
  }

  const period = ['day', 'week', 'month'].includes(input.period) ? input.period : 'day';
  const adjust = ['qfq', 'hfq', 'none'].includes(input.adjust) ? input.adjust : '';

  const range = {};
  const rawRange = input.range ?? {};
  if (typeof range === 'object' && rawRange !== null) {
    const from = cleanText(rawRange.from, 10);
    const to = cleanText(rawRange.to, 10);
    if (from) range.from = from;
    if (to) range.to = to;
  }

  const metrics = {};
  const rawMetrics = input.metrics ?? {};
  if (typeof rawMetrics === 'object' && rawMetrics !== null) {
    const r2 = cleanNumber(rawMetrics.r2);
    const rmse = cleanNumber(rawMetrics.rmse);
    const mae = cleanNumber(rawMetrics.mae);
    if (r2 !== null) metrics.r2 = r2;
    if (rmse !== null) metrics.rmse = rmse;
    if (mae !== null) metrics.mae = mae;
  }

  return {
    ok: true,
    value: {
      name: cleanText(input.name, 80) || '未命名存档',
      symbol: {
        secid,
        code: cleanText(symbol.code, 20),
        name: cleanText(symbol.name, 40),
        market: cleanNumber(symbol.market),
      },
      period,
      adjust,
      formula,
      values,
      range,
      metrics,
      note: cleanText(input.note, 300),
      // 带 id 就是更新已有存档
      id: cleanText(input.id, 40) || null,
    },
  };
}

/** 列表里展示用的摘要，不把大字段全带出去 */
export function summarizePreset(p) {
  return {
    id: p.id,
    name: p.name,
    savedAt: p.savedAt,
    formula: p.formula,
    symbol: p.symbol,
    period: p.period,
    adjust: p.adjust,
    range: p.range,
    metrics: p.metrics,
    valueCount: Object.keys(p.values || {}).length,
    note: p.note ?? '',
  };
}

/** 新的在前，同日按名字排 */
export function sortPresets(items) {
  return [...items].sort((a, b) => {
    const t = String(b.savedAt || '').localeCompare(String(a.savedAt || ''));
    if (t !== 0) return t;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
  });
}

function newId() {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 存档仓库：读写一个 JSON 文件，写入先写临时文件再改名，避免半截文件 */
export function makePresetStore(filePath) {
  let cache = null;

  async function load() {
    if (cache) return cache;
    try {
      const text = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(text);
      cache = Array.isArray(parsed?.items) ? parsed.items.filter((x) => x && x.id && x.formula) : [];
    } catch {
      cache = [];
    }
    return cache;
  }

  async function persist(items) {
    await mkdir(path.dirname(filePath), { recursive: true });
    const body = JSON.stringify({ version: 1, items }, null, 2);
    const tmp = `${filePath}.tmp`;
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, filePath);
    cache = items;
  }

  return {
    async list() {
      return sortPresets(await load());
    },
    async get(id) {
      return (await load()).find((x) => x.id === id) ?? null;
    },
    async save(value) {
      const items = await load();
      const now = new Date().toISOString();
      if (value.id) {
        const idx = items.findIndex((x) => x.id === value.id);
        if (idx < 0) return { error: '没有这条存档，可能已被删除' };
        const merged = { ...items[idx], ...value, id: value.id, savedAt: now };
        items[idx] = merged;
        await persist(items);
        return { ok: true, item: merged };
      }
      const item = { ...value, id: newId(), savedAt: now };
      items.push(item);
      if (items.length > MAX_ITEMS) {
        // 超出上限时丢最旧的，避免文件无限长
        items.sort((a, b) => String(a.savedAt).localeCompare(String(b.savedAt)));
        items.splice(0, items.length - MAX_ITEMS);
      }
      await persist(items);
      return { ok: true, item };
    },
    async remove(id) {
      const items = await load();
      const idx = items.findIndex((x) => x.id === id);
      if (idx < 0) return { error: '没有这条存档' };
      items.splice(idx, 1);
      await persist(items);
      return { ok: true };
    },
  };
}
