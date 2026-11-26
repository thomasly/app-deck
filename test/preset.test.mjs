/* 存档的读写与清洗自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makePresetStore, sanitizePresetInput, sortPresets, summarizePreset } from '../lib/presetStore.mjs';

const base = {
  name: '沪深300 抛物线',
  symbol: { secid: '1.000300', code: '000300', name: '沪深300', market: 1 },
  period: 'day',
  adjust: 'hfq',
  formula: 'a + b*x + c*x^2',
  values: { a: 4444.97, b: 1619.93, c: -1865.33 },
  range: { from: '2025-10-29', to: '2026-11-09' },
  metrics: { r2: 0.581, rmse: 133.47, mae: 106.19 },
};

test('正常存档原样保留', () => {
  const r = sanitizePresetInput(base);
  assert.equal(r.ok, true);
  assert.equal(r.value.name, '沪深300 抛物线');
  assert.equal(r.value.symbol.secid, '1.000300');
  assert.deepEqual(r.value.values, base.values);
  assert.equal(r.value.id, null);
});

test('缺标或缺表达式会被拒绝', () => {
  assert.equal(sanitizePresetInput(null).error, '存档内容不能为空');
  assert.equal(sanitizePresetInput({ formula: 'a+b*x' }).error, '缺少标的');
  assert.equal(sanitizePresetInput({ symbol: { secid: '1.000300' } }).error, '缺少核函数表达式');
  assert.equal(sanitizePresetInput({ symbol: {}, formula: 'a+b*x' }).error, '缺少标的代码');
});

test('非法数值被丢掉，周期与复权回落到默认', () => {
  const r = sanitizePresetInput({ ...base, period: 'hour', adjust: 'zzz', values: { a: 1, b: 'abc', c: null, d: Infinity } });
  assert.equal(r.value.period, 'day');
  assert.equal(r.value.adjust, '');
  assert.deepEqual(r.value.values, { a: 1 });
});

test('名字为空给默认名，过长会截断', () => {
  assert.equal(sanitizePresetInput({ ...base, name: '   ' }).value.name, '未命名存档');
  const long = 'x'.repeat(200);
  assert.equal(sanitizePresetInput({ ...base, name: long }).value.name.length, 80);
});

test('摘要只带必要字段', () => {
  const p = { ...base, id: 'p_1', savedAt: '2026-11-09T00:00:00.000Z', note: '备注' };
  const s = summarizePreset(p);
  assert.equal(s.id, 'p_1');
  assert.equal(s.valueCount, 3);
  assert.equal(s.formula, base.formula);
  assert.equal(s.savedAt, '2026-11-09T00:00:00.000Z');
});

test('排序：新的在前', () => {
  const items = [
    { name: 'b', savedAt: '2026-01-01T00:00:00.000Z' },
    { name: 'c', savedAt: '2026-11-01T00:00:00.000Z' },
    { name: 'a', savedAt: '2026-01-01T00:00:00.000Z' },
  ];
  const s = sortPresets(items);
  assert.equal(s[0].name, 'c');
});

test('仓库：保存、读取、更新、删除都落到文件', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rb-presets-'));
  const file = path.join(dir, 'presets.json');
  try {
    const store = makePresetStore(file);

    // 空文件时列表是空数组
    assert.deepEqual(await store.list(), []);

    const saved = await store.save(sanitizePresetInput(base).value);
    assert.equal(saved.ok, true);
    assert.ok(saved.item.id);

    const list = await store.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, base.name);

    // 落盘内容可读
    const onDisk = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(onDisk.version, 1);
    assert.equal(onDisk.items.length, 1);

    // 更新同名存档
    const updated = await store.save({ ...sanitizePresetInput(base).value, id: saved.item.id, name: '改过的名字' });
    assert.equal(updated.ok, true);
    assert.equal(updated.item.id, saved.item.id);
    assert.equal((await store.get(saved.item.id)).name, '改过的名字');
    assert.equal((await store.list()).length, 1);

    // 更新不存在的 id 报错
    const miss = await store.save({ ...sanitizePresetInput(base).value, id: 'p_nope' });
    assert.equal(miss.error, '没有这条存档，可能已被删除');

    // 删除
    assert.equal((await store.remove(saved.item.id)).ok, true);
    assert.deepEqual(await store.list(), []);
    assert.equal((await store.remove(saved.item.id)).error, '没有这条存档');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('仓库：文件坏了就当空的，不炸', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rb-presets-'));
  const file = path.join(dir, 'presets.json');
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, '{ not json', 'utf8');
    const store = makePresetStore(file);
    assert.deepEqual(await store.list(), []);
    // 仍可继续写入
    const saved = await store.save(sanitizePresetInput(base).value);
    assert.equal(saved.ok, true);
    assert.equal((await store.list()).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
