/* 交易时段刻度自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { axisTimes, hhmmOf, minutesOf, sessionTemplate } from '../apps/watchlist/js/session.mjs';

test('分钟与 HH:MM 互转', () => {
  assert.equal(minutesOf('09:30'), 570);
  assert.equal(minutesOf('15:00'), 900);
  assert.equal(hhmmOf(570), '09:30');
  assert.equal(hhmmOf(900), '15:00');
});

test('A 股时段：09:30–11:30 + 13:00–15:00，共 242 个刻度', () => {
  const t = sessionTemplate(1);
  assert.equal(t[0], '09:30');
  assert.equal(t[t.length - 1], '15:00');
  assert.equal(t.length, 242);
  assert.ok(t.includes('11:30'));
  assert.ok(t.includes('13:00'));
  assert.ok(!t.includes('12:00'));
});

test('港股时段到 16:00', () => {
  const t = sessionTemplate(116);
  assert.equal(t[t.length - 1], '16:00');
  assert.ok(t.includes('12:00'));
});

test('不认识的时段返回 null，轴退回实际数据', () => {
  assert.equal(sessionTemplate(105), null);
  assert.deepEqual(axisTimes(105, ['21:31', '21:30']), ['21:30', '21:31']);
});

test('轴 = 时段 ∪ 数据时间，且始终铺满全时段', () => {
  const early = axisTimes(1, ['09:30', '09:31', '09:32']);
  assert.equal(early.length, 242);
  assert.equal(early[3], '09:33');
  // 数据里有超出时段的时间也要并进来
  const extra = axisTimes(1, ['09:30', '16:05']);
  assert.equal(extra[extra.length - 1], '16:05');
});
