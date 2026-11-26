/* 日期区间换算自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  firstIndexOnOrAfter,
  lastIndexOnOrBefore,
  normalizeDate,
  quickRangeDates,
  resolveDateRange,
  shiftMonths,
} from '../apps/regression-board/js/ranges.mjs';

function candles(dates) {
  return dates.map((d, i) => ({ d, c: 100 + i }));
}

const SAMPLE = candles([
  '2024-01-02',
  '2024-01-05',
  '2024-02-01',
  '2024-03-01',
  '2024-06-03',
  '2025-01-02',
  '2026-11-06',
]);

test('日期格式统一', () => {
  assert.equal(normalizeDate('2024-1-5'), '2024-01-05');
  assert.equal(normalizeDate('2024/01/05'), '2024-01-05');
  assert.equal(normalizeDate(' 2024-01-05 '), '2024-01-05');
  assert.equal(normalizeDate('2024-13-05'), null);
  assert.equal(normalizeDate('abc'), null);
  assert.equal(normalizeDate(''), null);
});

test('起点落在区间内第一条交易日', () => {
  // 2024-01-03 之后第一条是 01-05
  assert.equal(firstIndexOnOrAfter(SAMPLE, '2024-01-03'), 1);
  assert.equal(firstIndexOnOrAfter(SAMPLE, '2023-12-01'), 0);
  assert.equal(firstIndexOnOrAfter(SAMPLE, '2027-01-01'), SAMPLE.length);
});

test('终点落在区间内最后一条交易日', () => {
  assert.equal(lastIndexOnOrBefore(SAMPLE, '2024-01-31'), 1);
  assert.equal(lastIndexOnOrBefore(SAMPLE, '2026-12-31'), 6);
  assert.equal(lastIndexOnOrBefore(SAMPLE, '2023-12-01'), -1);
});

test('正常区间解析', () => {
  const r = resolveDateRange(SAMPLE, '2024-02-01', '2025-01-31');
  assert.equal(r.start, 2);
  assert.equal(r.end, 5);
  assert.equal(r.swapped, false);
});

test('起止写反会自动对调', () => {
  const r = resolveDateRange(SAMPLE, '2025-01-31', '2024-02-01');
  assert.equal(r.start, 2);
  assert.equal(r.end, 5);
  assert.equal(r.swapped, true);
});

test('区间里没有交易日就返回 null', () => {
  // 2023 年那段一条数据都没有
  assert.equal(resolveDateRange(SAMPLE, '2023-01-01', '2023-12-31'), null);
  assert.equal(resolveDateRange(SAMPLE, '2024-01-06', '2024-01-31'), null);
});

test('空数据或坏日期返回 null', () => {
  assert.equal(resolveDateRange([], '2024-01-01', '2024-12-31'), null);
  assert.equal(resolveDateRange(SAMPLE, 'bad', '2024-12-31'), null);
});

test('加减月份和月底压缩', () => {
  assert.equal(shiftMonths('2026-11-06', -12), '2025-11-06');
  assert.equal(shiftMonths('2026-11-06', -36), '2023-11-06');
  assert.equal(shiftMonths('2024-03-31', -1), '2024-02-29'); // 闰年 2 月
  assert.equal(shiftMonths('2024-01-31', -1), '2023-12-31');
  assert.equal(shiftMonths('bad', -1), null);
});

test('快捷区间以最后一根K线为终点', () => {
  const q = quickRangeDates(SAMPLE, '1y');
  assert.equal(q.end, '2026-11-06');
  assert.equal(q.start, '2025-11-06');
  // 样本里 2025-11-06 之后只剩最后一根，所以区间就落在那一根上
  const r = resolveDateRange(SAMPLE, q.start, q.end);
  assert.equal(r.start, 6);
  assert.equal(r.end, 6);

  const q3 = quickRangeDates(SAMPLE, '3y');
  // 样本最早只有 2024-01-02，3 年往前推到 2023-11-06 后会夹到第一根
  assert.equal(q3.start, '2024-01-02');
  const r3 = resolveDateRange(SAMPLE, q3.start, q3.end);
  assert.equal(r3.start, 0);
  assert.equal(r3.end, 6);
});

test('数据比你选的时间短时退到第一根', () => {
  const q = quickRangeDates(SAMPLE, '3y');
  // 3 年往前推到 2023-11-06，比样本第一天还早，所以起点退回第一根
  assert.deepEqual(q, { start: '2024-01-02', end: '2026-11-06' });
  const short = candles(['2024-01-02', '2024-02-01']);
  assert.deepEqual(quickRangeDates(short, '3y'), { start: '2024-01-02', end: '2024-02-01' });
});

test('未知跨度返回 null', () => {
  assert.equal(quickRangeDates(SAMPLE, '5y'), null);
});
