/* 坐标轴与区间微调自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { padRange, resolveNumericRange, shrinkWindowByBars } from '../apps/regression-board/js/axes.mjs';

test('上下限正常解析', () => {
  assert.deepEqual(resolveNumericRange('100', '200'), { min: 100, max: 200, partial: false });
  assert.deepEqual(resolveNumericRange(100, 200), { min: 100, max: 200, partial: false });
});

test('上下限写反自动对调', () => {
  const r = resolveNumericRange('200', '100');
  assert.equal(r.min, 100);
  assert.equal(r.max, 200);
  assert.equal(r.swapped, true);
});

test('只填一头时透出单边', () => {
  const r = resolveNumericRange('100', '');
  assert.equal(r.min, 100);
  assert.equal(r.max, null);
  assert.equal(r.partial, true);
  const r2 = resolveNumericRange('', '500');
  assert.equal(r2.min, null);
  assert.equal(r2.max, 500);
});

test('两头都空返回 null，相同值报错，非数字当没填', () => {
  assert.equal(resolveNumericRange('', ''), null);
  assert.equal(resolveNumericRange('abc', 'def'), null);
  assert.equal(resolveNumericRange('100', '100').error, '上下限不能相同');
  assert.deepEqual(resolveNumericRange('abc', '200'), { min: null, max: 200, partial: true });
});

test('自动范围两端留白，单值也能撑开', () => {
  const r = padRange(100, 200);
  assert.ok(r.min < 100 && r.max > 200);
  assert.equal(Math.round((200 - 100) * 0.08 * 100) / 100, Math.round((r.max - 200) * 100) / 100);
  const single = padRange(50, 50);
  assert.ok(single.min < 50 && single.max > 50);
  assert.equal(padRange(NaN, 5), null);
});

test('按根数两头收窄', () => {
  assert.deepEqual(shrinkWindowByBars({ start: 0, end: 100 }, 10), { start: 10, end: 90 });
  assert.deepEqual(shrinkWindowByBars({ start: 0, end: 100 }, 0), { start: 0, end: 100 });
  assert.equal(shrinkWindowByBars({ start: 0, end: 10 }, 5), null);
  assert.equal(shrinkWindowByBars(null, 3), null);
});
