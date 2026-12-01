/* 分时时间范围自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { presetRange, slicePoints } from '../apps/watchlist/js/timeRange.mjs';

const points = [
  { time: '09:30' }, { time: '10:00' }, { time: '11:30' },
  { time: '13:00' }, { time: '14:00' }, { time: '15:00' },
];

test('按起止时间切片，含两端', () => {
  assert.deepEqual(slicePoints(points, '10:00', '14:00').map((p) => p.time), ['10:00', '11:30', '13:00', '14:00']);
});

test('起止为空就取全段', () => {
  assert.equal(slicePoints(points, '', '').length, 6);
});

test('预设：全天 / 上午 / 下午', () => {
  assert.deepEqual(presetRange(points, 'all'), { from: '09:30', to: '15:00' });
  assert.deepEqual(presetRange(points, 'am'), { from: '09:30', to: '11:30' });
  assert.deepEqual(presetRange(points, 'pm'), { from: '13:00', to: '15:00' });
});

test('预设：最后 n 根', () => {
  assert.deepEqual(presetRange(points, 'tail', 2), { from: '14:00', to: '15:00' });
  // n 比总数还大时退回全段
  assert.deepEqual(presetRange(points, 'tail', 99), { from: '09:30', to: '15:00' });
});

test('空数据不炸', () => {
  assert.deepEqual(slicePoints([], '10:00', '11:00'), []);
  assert.deepEqual(presetRange([], 'all'), { from: '', to: '' });
});
