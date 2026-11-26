/* 自选排序逻辑自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { moveItem } from '../apps/watchlist/js/order.mjs';

const list = [{ secid: 'a' }, { secid: 'b' }, { secid: 'c' }, { secid: 'd' }];
const ids = (arr) => arr.map((x) => x.secid);

test('拖到某项前面', () => {
  assert.deepEqual(ids(moveItem(list, 'd', 'b', 'before')), ['a', 'd', 'b', 'c']);
});

test('拖到某项后面', () => {
  assert.deepEqual(ids(moveItem(list, 'a', 'c', 'after')), ['b', 'c', 'a', 'd']);
});

test('往前拖也正确', () => {
  assert.deepEqual(ids(moveItem(list, 'c', 'a', 'before')), ['c', 'a', 'b', 'd']);
});

test('拖到自己身上不动', () => {
  assert.deepEqual(ids(moveItem(list, 'b', 'b', 'before')), ['a', 'b', 'c', 'd']);
});

test('目标不存在就放到最后', () => {
  assert.deepEqual(ids(moveItem(list, 'a', 'nope', 'before')), ['b', 'c', 'd', 'a']);
});

test('来源不存在就原样返回', () => {
  assert.deepEqual(ids(moveItem(list, 'nope', 'a', 'before')), ['a', 'b', 'c', 'd']);
});

test('不改原数组', () => {
  const before = ids(list);
  moveItem(list, 'a', 'd', 'after');
  assert.deepEqual(ids(list), before);
});
