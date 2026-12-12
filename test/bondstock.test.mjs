/* 股债对照：数据层与接口自检（不联网，全部用假数据） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  buildSyntheticIndex,
  createBondStockStore,
  mergePoints,
  parBondDayReturn,
  toDayInt,
} from '../lib/bondstock.mjs';

test('toDayInt 认得三种日期写法', () => {
  assert.equal(toDayInt('2026-12-11'), 20261211);
  assert.equal(toDayInt('2026-1-5'), 20260105);
  assert.equal(toDayInt('12/11/2026'), 20261211);
  assert.equal(toDayInt('20261211'), 20261211);
  assert.equal(toDayInt('乱写'), null);
});

test('mergePoints：按日期排序、新的覆盖旧的、坏点丢掉', () => {
  const merged = mergePoints(
    [[20200102, 1], [20200103, 2], [20200106, 3]],
    [[20200103, 20], [20200107, 40], [20200108, null], ['x', 5]],
  );
  assert.deepEqual(merged, [[20200102, 1], [20200103, 20], [20200106, 3], [20200107, 40]]);
});

test('parBondDayReturn：收益率不变时，一天就是一天票息', () => {
  const r = parBondDayReturn(0.04, 0.04, 1 / 365.25);
  assert.ok(Math.abs(r - (1 + 0.04 / 365.25)) < 2e-5, `实际 ${r}`);
});

test('parBondDayReturn：收益率跳升一天会亏钱，跳降会赚钱', () => {
  const dt = 1 / 365.25;
  assert.ok(parBondDayReturn(0.04, 0.05, dt) < 1 - 0.05, '收益率 +100bp 应该跌掉一半久期左右');
  assert.ok(parBondDayReturn(0.04, 0.03, dt) > 1.05, '收益率 -100bp 应该涨 6% 上下');
});

test('buildSyntheticIndex：收益率恒定 5% 时，一年约涨 5%', () => {
  const points = [];
  const start = Date.UTC(2020, 0, 2);
  for (let i = 0; i < 366; i += 1) {
    const d = new Date(start + i * 86400000);
    points.push([d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), 5]);
  }
  const idx = buildSyntheticIndex(points);
  assert.equal(idx[0][1], 100);
  const last = idx[idx.length - 1][1];
  assert.ok(Math.abs(last - 105) < 0.15, `一年后 ${last}，应该接近 105`);
});

test('buildSyntheticIndex：收益率一路上行时指数走低', () => {
  const points = [];
  for (let i = 0; i < 200; i += 1) {
    const d = new Date(Date.UTC(2022, 0, 3) + i * 86400000);
    points.push([d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), 1.5 + i * 0.01]);
  }
  const idx = buildSyntheticIndex(points);
  assert.ok(idx[idx.length - 1][1] < 100, '收益率从 1.5 升到 3.5 应该亏');
});

test('buildSyntheticIndex：跳过坏点和重复日期', () => {
  const idx = buildSyntheticIndex([[20200102, 3], [20200102, 3], [20200103, 0], [20200106, NaN], [20200107, 3]]);
  assert.deepEqual(idx.map((p) => p[0]), [20200102, 20200107]);
});

test('store：没有存档时 read 给出空数据，不抛错', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bondstock-'));
  const store = createBondStockStore({ dataDir: dir, logger: {} });
  let refreshed = 0;
  store.refresh = async () => { refreshed += 1; return null; };
  const data = await store.read();
  assert.equal(data.ok, false);
  assert.equal(data.stale, true);
  assert.deepEqual(data.series, {});
  assert.equal(data.refreshing, true, '过期的空存档应在后台起一轮刷新');
  assert.ok(refreshed >= 0);
});

test('store：存档新鲜时 read 不再触发抓取', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bondstock-'));
  const now = Date.now();
  await writeFile(
    path.join(dir, 'bondstock.json'),
    JSON.stringify({
      generatedAt: new Date(now).toISOString(),
      generatedAtMs: now,
      series: { us_stock: { name: '标普500', unit: '点', source: '腾讯财经', points: [[20261210, 7000], [20261211, 7066]] } },
    }),
    'utf8',
  );
  let calls = 0;
  const collector = async () => { calls += 1; return { series: {}, warnings: [], mode: 'full' }; };
  const store = createBondStockStore({ dataDir: dir, collector, logger: {} });
  const data = await store.read();
  assert.equal(data.ok, true);
  assert.equal(data.stale, false);
  assert.equal(calls, 0, '数据还新，不该去抓');
  assert.equal(data.series.us_stock.points.length, 2);
});

test('store：refresh 会写入文件，并把 generatedAt 推到最新', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bondstock-'));
  let clock = Date.UTC(2026, 11, 12, 2, 0, 0);
  let added = 20261212;
  const collector = async ({ existing }) => {
    const prev = existing?.series?.us_stock?.points ?? [];
    const pts = mergePoints(prev, [[added, 7100 + added % 100]]);
    added += 1;
    return {
      series: { us_stock: { name: '标普500', unit: '点', source: '腾讯财经', points: pts } },
      warnings: [],
      mode: existing ? 'incremental' : 'full',
    };
  };
  const store = createBondStockStore({ dataDir: dir, now: () => clock, collector, logger: {} });
  await store.refresh();
  const raw = JSON.parse(await readFile(path.join(dir, 'bondstock.json'), 'utf8'));
  assert.equal(raw.series.us_stock.points.length, 1);
  assert.ok(raw.generatedAt.startsWith('2026-12-12'));

  clock += 3600 * 1000;
  await store.refresh();
  const raw2 = JSON.parse(await readFile(path.join(dir, 'bondstock.json'), 'utf8'));
  assert.equal(raw2.mode, 'incremental');
  assert.equal(raw2.series.us_stock.points.length, 2, '增量刷新应把新点并进老数据');
});

test('store：同一时间只跑一轮刷新', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bondstock-'));
  let running = 0;
  let maxRunning = 0;
  const collector = async () => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await new Promise((r) => setTimeout(r, 30));
    running -= 1;
    return { series: {}, warnings: [], mode: 'full' };
  };
  const store = createBondStockStore({ dataDir: dir, collector, logger: {} });
  await Promise.all([store.refresh(), store.refresh(), store.refresh()]);
  assert.equal(maxRunning, 1);
});
