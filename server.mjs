/* 站点服务：主页 + 各子 APP 的静态页面 + 行情/存档接口 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleKline, handleSuggest, handleTrends } from './lib/quotes.mjs';
import { makePresetStore, sanitizePresetInput, summarizePreset } from './lib/presetStore.mjs';
import { makeWatchStore, sanitizeWatchInput } from './lib/watchStore.mjs';
import { createBondStockStore } from './lib/bondstock.mjs';
import { SITE, findApp, isValidAppId, listApps, renderHome, resolveAppAsset } from './lib/apps.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APPS_DIR = path.join(ROOT, 'apps');
const SITE_DIR = path.join(ROOT, 'site');
const PORT = Number(process.env.PORT || 5273);
const HOST = process.env.HOST || '127.0.0.1';
// 存档落在站点目录的 data/ 下，方便直接备份或搬走
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const presetStore = makePresetStore(path.join(DATA_DIR, 'presets.json'));
const watchStore = makeWatchStore(path.join(DATA_DIR, 'watchlist.json'));
// 股债对照的行情存档：启动时读一次，过期就在后台补
const bondStore = createBondStockStore({ dataDir: DATA_DIR });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJSON(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function sendFile(res, filePath, { cache = false } = {}) {
  try {
    const body = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache ? 'public, max-age=86400' : 'no-store',
    });
    res.end(body);
  } catch {
    notFound(res);
  }
}

function sendHTML(res, html, status = 200) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

function notFound(res) {
  sendHTML(
    res,
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>没有这个页面</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f6fa;color:#16181d;
font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;font-size:14px}
a{color:#4f46e5;text-decoration:none}a:hover{text-decoration:underline}</style></head>
<body><div style="text-align:center"><p style="font-size:16px;margin:0 0 10px">没有这个页面</p>
<p style="color:#6b7280;margin:0"><a href="/">← 回应用台</a></p></div></body></html>`,
    404,
  );
}

/** 主页：读模板，把 {{...}} 换成真实的 APP 卡片 */
async function serveHome(res) {
  try {
    const template = await readFile(path.join(SITE_DIR, 'index.html'), 'utf8');
    sendHTML(res, renderHome(template, SITE, listApps()));
  } catch {
    notFound(res);
  }
}

/** /apps/<id>/... → apps/<id>/... */
async function serveApp(rest, res) {
  const [rawId, ...others] = rest.split('/');
  if (!isValidAppId(rawId) || !findApp(rawId)) return notFound(res);
  const appRoot = path.join(APPS_DIR, rawId);
  const rel = others.join('/');
  const resolved = resolveAppAsset(appRoot.replace(/\\/g, '/'), rel);
  if (resolved.error) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(resolved.error);
    return;
  }
  // 带版本的静态资源（echarts 之类）可以缓存，页面和脚本不缓存，改完刷新就能看到
  const ext = path.extname(resolved.path).toLowerCase();
  return sendFile(res, resolved.path, { cache: ext !== '.html' && !resolved.path.includes('/js/') && ext !== '.css' });
}

/** 读取请求体，限制大小，防止误传大对象把内存打满 */
function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求内容太大了'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('请求内容不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function handleWatchlist(req, res, url) {
  const secid = decodeURIComponent(url.pathname.replace(/^\/api\/watchlist\/?/, ''));
  if (req.method === 'GET' && !secid) {
    return sendJSON(res, 200, { ok: true, items: await watchStore.list() });
  }
  if (req.method === 'POST' && !secid) {
    const body = await readBody(req);
    const clean = sanitizeWatchInput(body);
    if (clean.error) return sendJSON(res, 400, { ok: false, error: clean.error });
    const result = await watchStore.add(clean.value);
    return sendJSON(res, 200, { ok: true, item: result.item, duplicate: Boolean(result.duplicate), items: await watchStore.list() });
  }
  if (req.method === 'PUT' && secid === 'order') {
    const body = await readBody(req);
    const result = await watchStore.reorder(body?.secids);
    if (result.error) return sendJSON(res, 400, { ok: false, error: result.error });
    return sendJSON(res, 200, { ok: true, items: result.items });
  }
  if (req.method === 'DELETE' && secid) {
    const result = await watchStore.remove(secid);
    if (result.error) return sendJSON(res, 404, { ok: false, error: result.error });
    return sendJSON(res, 200, { ok: true, items: await watchStore.list() });
  }
  return sendJSON(res, 405, { ok: false, error: '这个接口不支持该请求方式' });
}
async function handlePresets(req, res, url) {
  const id = url.pathname.replace(/^\/api\/presets\/?/, '');
  if (req.method === 'GET' && !id) {
    const items = await presetStore.list();
    return sendJSON(res, 200, { ok: true, items: items.map(summarizePreset) });
  }
  if (req.method === 'GET' && id) {
    const item = await presetStore.get(id);
    if (!item) return sendJSON(res, 404, { ok: false, error: '没有这条存档' });
    return sendJSON(res, 200, { ok: true, item });
  }
  if (req.method === 'POST' && !id) {
    const body = await readBody(req);
    const clean = sanitizePresetInput(body);
    if (clean.error) return sendJSON(res, 400, { ok: false, error: clean.error });
    const result = await presetStore.save(clean.value);
    if (result.error) return sendJSON(res, 404, { ok: false, error: result.error });
    const list = await presetStore.list();
    return sendJSON(res, 200, { ok: true, item: result.item, items: list.map(summarizePreset) });
  }
  if (req.method === 'DELETE' && id) {
    const result = await presetStore.remove(id);
    if (result.error) return sendJSON(res, 404, { ok: false, error: result.error });
    const list = await presetStore.list();
    return sendJSON(res, 200, { ok: true, items: list.map(summarizePreset) });
  }
  return sendJSON(res, 405, { ok: false, error: '这个接口不支持该请求方式' });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    try {
      if (pathname === '/api/kline') return sendJSON(res, 200, await handleKline(url.searchParams));
      if (pathname === '/api/trends') return sendJSON(res, 200, await handleTrends(url.searchParams));
      if (pathname === '/api/suggest') return sendJSON(res, 200, await handleSuggest(url.searchParams));
      if (pathname === '/api/health') return sendJSON(res, 200, { ok: true, uptime: process.uptime(), apps: listApps().length });
      if (pathname === '/api/apps') return sendJSON(res, 200, { ok: true, site: SITE, apps: listApps() });
      if (pathname === '/api/bondstock') return sendJSON(res, 200, await bondStore.read());
      if (pathname === '/api/bondstock/refresh') {
        if (req.method !== 'POST') return sendJSON(res, 405, { ok: false, error: '这个接口只接受 POST' });
        // 默认增量：只补最近 45 天，几秒钟就好；?full=1 才整段重抓（约 2 分钟）
        const full = url.searchParams.get('full') === '1';
        const task = bondStore.refresh({ force: full });
        task.catch(() => {});
        return sendJSON(res, 202, { ok: true, started: true, full });
      }
      if (pathname.startsWith('/api/presets')) return await handlePresets(req, res, url);
      if (pathname.startsWith('/api/watchlist')) return await handleWatchlist(req, res, url);

      if (pathname === '/' || pathname === '') return await serveHome(res);
      if (pathname === '/site.css') return await sendFile(res, path.join(SITE_DIR, 'site.css'));
      // 站级共享的静态资源（echarts 之类），几个 APP 共用一个文件，省得各拷一份
      if (pathname.startsWith('/assets/')) {
        const target = path.resolve(SITE_DIR, 'assets', pathname.slice('/assets/'.length));
        const base = path.resolve(SITE_DIR, 'assets');
        if (target !== base && !target.startsWith(base + path.sep)) return notFound(res);
        return await sendFile(res, target, { cache: true });
      }

      // /apps/<id> 少一个斜杠时补上，保证页面里的相对路径能找到资源
      const shortApp = pathname.match(/^\/apps\/([a-z0-9-]+)$/);
      if (shortApp) {
        res.writeHead(301, { Location: `/apps/${shortApp[1]}/` });
        res.end();
        return;
      }
      if (pathname.startsWith('/apps/')) return await serveApp(pathname.slice('/apps/'.length), res);

      return notFound(res);
    } catch (err) {
      sendJSON(res, err?.status ?? 502, { ok: false, error: err?.message ?? '服务出错了' });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  createServer().listen(PORT, HOST, () => {
    console.log(`应用台已启动：http://${HOST}:${PORT}（${listApps().length} 个 APP，数据目录 ${DATA_DIR}）`);
  });
  // 股债对照：启动时读存档，过期就后台补一轮；之后每 3 小时兜底检查（没人开页面也能更新）
  bondStore
    .load()
    .then(() => {
      if (bondStore.isStale()) bondStore.refresh().catch(() => {});
    })
    .catch(() => {});
  const timer = setInterval(() => {
    if (bondStore.isStale() && !bondStore.refreshing) bondStore.refresh().catch(() => {});
  }, 3 * 3600 * 1000);
  timer.unref?.();
}
