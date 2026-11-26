/* 自选列表读写自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeWatchStore, sanitizeWatchInput } from '../lib/watchStore.mjs';

const base = { secid: '1.000300', code: '000300', name: '沪深300', market: 1 };

test('正常输入原样保留', () => {
  const r = sanitizeWatchInput(base);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, base);
});

test('缺 secid 或格式不对会被拒绝', () => {
  assert.equal(sanitizeWatchInput(null).error, '内容不能为空');
  assert.equal(sanitizeWatchInput({}).error, '缺少标的代码');
  assert.equal(sanitizeWatchInput({ secid: '000300' }).error, '标的代码格式不对');
  assert.equal(sanitizeWatchInput({ secid: '../etc' }).error, '标的代码格式不对');
});

test('名字过长会截断，market 认不出就置空', () => {
  const r = sanitizeWatchInput({ ...base, name: 'x'.repeat(80), market: 'abc' });
  assert.equal(r.value.name.length, 40);
  assert.equal(r.value.market, null);
});

test('仓库：添加、去重、删除', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rb-watch-'));
  const file = path.join(dir, 'watchlist.json');
  try {
    const store = makeWatchStore(file);
    assert.deepEqual(await store.list(), []);

    const first = await store.add(sanitizeWatchInput(base).value);
    assert.equal(first.ok, true);
    assert.equal(first.duplicate, false);

    // 同一个 secid 再加一次不会多一条
    const again = await store.add(sanitizeWatchInput(base).value);
    assert.equal(again.duplicate, true);
    assert.equal((await store.list()).length, 1);

    // 第二个标的
    await store.add(sanitizeWatchInput({ secid: '0.159915', code: '159915', name: '创业板ETF', market: 0 }).value);
    assert.equal((await store.list()).length, 2);

    assert.equal((await store.remove('1.000300')).ok, true);
    assert.equal((await store.list()).length, 1);
    assert.equal((await store.remove('1.000300')).error, '自选里没有这个标的');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('仓库：文件坏了当空的，还能继续写', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rb-watch-'));
  const file = path.join(dir, 'watchlist.json');
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, '{坏掉', 'utf8');
    const store = makeWatchStore(file);
    assert.deepEqual(await store.list(), []);
    await store.add(sanitizeWatchInput(base).value);
    assert.equal((await store.list()).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
