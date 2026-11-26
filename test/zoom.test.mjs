import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleRangeFromPercent, zoomPercentForBars } from '../apps/regression-board/js/zoom.mjs';

test('全段显示时首尾都取到', () => {
  assert.deepEqual(visibleRangeFromPercent(10, 0, 100), { start: 0, end: 9 });
});

test('只看最近一小段', () => {
  const { start, end } = visibleRangeFromPercent(250, 90, 100);
  assert.equal(end, 249);
  assert.equal(start, Math.round(0.9 * 249));
});

test('百分比颠倒时把 end 拉回 start', () => {
  const { start, end } = visibleRangeFromPercent(50, 80, 20);
  assert.equal(start, end);
});

test('百分比越界会被夹住', () => {
  assert.deepEqual(visibleRangeFromPercent(20, -30, 480), { start: 0, end: 19 });
});

test('非法数字退回整段', () => {
  assert.deepEqual(visibleRangeFromPercent(20, NaN, undefined), { start: 0, end: 19 });
});

test('默认窗口不足 bars 时就是整段', () => {
  assert.deepEqual(zoomPercentForBars(100, 250), { start: 0, end: 100 });
});

test('默认窗口取最后 bars 根', () => {
  const z = zoomPercentForBars(5304, 250);
  assert.equal(z.end, 100);
  const { start, end } = visibleRangeFromPercent(5304, z.start, z.end);
  assert.equal(end, 5303);
  assert.equal(end - start + 1, 250);
});

test('空数据不炸', () => {
  assert.deepEqual(visibleRangeFromPercent(0, 0, 100), { start: 0, end: 0 });
  assert.deepEqual(zoomPercentForBars(0, 250), { start: 0, end: 100 });
});
