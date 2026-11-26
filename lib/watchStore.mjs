/* 自选列表：存用户关注的股票/指数，落在本地 JSON 文件里 */

import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

const MAX_ITEMS = 200;

function cleanText(v, maxLength) {
  const text = String(v ?? '').trim();
  if (!text) return '';
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

/** 自选只需要四个字段；secid 是唯一键 */
export function sanitizeWatchInput(input) {
  if (!input || typeof input !== 'object') return { error: '内容不能为空' };
  const secid = cleanText(input.secid, 40);
  if (!secid) return { error: '缺少标的代码' };
  if (!/^[0-9A-Za-z]+\.[0-9A-Za-z]+$/.test(secid)) return { error: '标的代码格式不对' };
  const marketRaw = Number(input.market);
  return {
    ok: true,
    value: {
      secid,
      code: cleanText(input.code, 20),
      name: cleanText(input.name, 40),
      market: Number.isFinite(marketRaw) ? marketRaw : null,
    },
  };
}

function newId(secid) {
  return `w_${secid.replace(/[^0-9A-Za-z]/g, '_')}`;
}

export function makeWatchStore(filePath) {
  let cache = null;

  async function load() {
    if (cache) return cache;
    try {
      const parsed = JSON.parse(await readFile(filePath, 'utf8'));
      cache = Array.isArray(parsed?.items) ? parsed.items.filter((x) => x && x.secid) : [];
    } catch {
      cache = [];
    }
    return cache;
  }

  async function persist(items) {
    await mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    await writeFile(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
    await rename(tmp, filePath);
    cache = items;
  }

  return {
    async list() {
      return [...(await load())];
    },
    /** 已经加过就原样返回，不重复添加 */
    async add(value) {
      const items = await load();
      const exists = items.find((x) => x.secid === value.secid);
      if (exists) return { ok: true, item: exists, duplicate: true };
      const item = { ...value, id: newId(value.secid), addedAt: new Date().toISOString() };
      items.push(item);
      if (items.length > MAX_ITEMS) items.splice(0, items.length - MAX_ITEMS);
      await persist(items);
      return { ok: true, item, duplicate: false };
    },
    async remove(secid) {
      const items = await load();
      const idx = items.findIndex((x) => x.secid === secid);
      if (idx < 0) return { error: '自选里没有这个标的' };
      items.splice(idx, 1);
      await persist(items);
      return { ok: true };
    },
  };
}
