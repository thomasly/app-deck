/* 趋势指标计算自检 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adx, atr, boll, crossLevel, crossSeries, donchian, ema, forwardStats, macd, median, obv, quantile, rollingQuantile, rsi, sma,
} from '../apps/trend-lab/js/calc.mjs';

test('SMA：前 n-1 个是 null，之后是均值', () => {
  const out = sma([1, 2, 3, 4, 5], 3);
  assert.deepEqual(out, [null, null, 2, 3, 4]);
});

test('EMA：种子取前 n 个均值，之后递推', () => {
  const out = ema([1, 2, 3, 4, 5], 3);
  assert.equal(out[0], null);
  assert.equal(out[2], 2);
  // k = 0.5：4*0.5 + 2*0.5 = 3，5*0.5 + 3*0.5 = 4
  assert.equal(out[3], 3);
  assert.equal(out[4], 4);
});

test('布林带：中间是均线，上下轨对称', () => {
  const values = [10, 12, 11, 13, 12, 14, 13, 15, 14, 16, 15, 17, 16, 18, 17, 19, 18, 20, 19, 21];
  const { mid, upper, lower } = boll(values, 5, 2);
  const i = 19;
  assert.ok(Math.abs((upper[i] - mid[i]) - (mid[i] - lower[i])) < 1e-9);
  assert.ok(upper[i] > mid[i]);
});

test('RSI：一路上涨接近 100，一路下跌接近 0', () => {
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  const down = Array.from({ length: 30 }, (_, i) => 100 - i);
  const rUp = rsi(up, 14);
  const rDown = rsi(down, 14);
  assert.ok(rUp.at(-1) > 99);
  assert.ok(rDown.at(-1) < 1);
});

test('MACD：快慢线差就是 DIF，柱子乘 2', () => {
  const values = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 5) * 10 + i * 0.3);
  const { dif, dea, hist } = macd(values);
  const i = values.length - 1;
  assert.ok(Number.isFinite(dif[i]));
  assert.ok(Number.isFinite(dea[i]));
  assert.ok(Math.abs(hist[i] - (dif[i] - dea[i]) * 2) < 1e-9);
});

test('ATR：横盘时接近固定振幅', () => {
  const candles = Array.from({ length: 40 }, (_, i) => ({ o: 10, h: 10.5, l: 9.5, c: 10 }));
  const out = atr(candles, 14);
  assert.ok(Math.abs(out.at(-1) - 1) < 1e-9);
});

test('OBV：涨日加量、跌日减量', () => {
  const candles = [
    { c: 10, v: 100 },
    { c: 11, v: 50 },
    { c: 10, v: 30 },
    { c: 10, v: 999 },
  ];
  assert.deepEqual(obv(candles), [0, 50, 20, 20]);
});

test('唐奇安通道：用前 n 根、不含当根', () => {
  const candles = [
    { h: 10, l: 8 }, { h: 11, l: 9 }, { h: 12, l: 10 }, { h: 20, l: 19 },
  ];
  const { upper, lower } = donchian(candles, 3);
  assert.equal(upper[3], 12);
  assert.equal(lower[3], 8);
});

test('ADX：单边上涨时 ADX 走高、+DI 大于 -DI', () => {
  const candles = Array.from({ length: 60 }, (_, i) => {
    const c = 100 + i;
    return { o: c - 0.5, h: c + 1, l: c - 1, c };
  });
  const out = adx(candles, 14);
  const i = candles.length - 1;
  assert.ok(out.adx[i] > 40);
  assert.ok(out.plusDI[i] > out.minusDI[i]);
});

test('crossSeries：上穿 +1、下穿 -1', () => {
  const a = [1, 2, 3, 2, 1];
  const b = [2, 2, 2, 2, 2];
  assert.deepEqual(crossSeries(a, b), [0, 0, 1, 0, -1]);
});

test('crossLevel：穿过固定水平线', () => {
  // 49→51 上穿，51→48 下穿，48→50 只是碰线不算\n  assert.deepEqual(crossLevel([40, 49, 51, 48, 50], 50), [0, 0, 1, -1, 0]);
});

test('forwardStats：信号后 20 根的平均涨跌和命中率', () => {
  const candles = Array.from({ length: 40 }, (_, i) => ({ c: 100 + i }));
  const signals = new Array(40).fill(0);
  signals[5] = 1;
  signals[6] = -1;
  const stats = forwardStats(candles, signals, 20);
  assert.equal(stats.count, 2);
  assert.equal(stats.hitRate, 0.5);
  assert.ok(stats.avgRet > 0.05);
  // 尾部的信号因为后面不够 20 根，不计入
  signals[35] = 1;
  assert.equal(forwardStats(candles, signals, 20).count, 2);
});

test('中位数与分位数', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(quantile([1, 2, 3, 4, 5], 0), 1);
  assert.equal(quantile([1, 2, 3, 4, 5], 1), 5);
  assert.equal(median([]), null);
});

test('rollingQuantile：前 20 根没样本，之后是窗口内中位数', () => {
  const values = Array.from({ length: 30 }, (_, i) => i + 1);
  const out = rollingQuantile(values, 20, 0.5, 20);
  assert.equal(out[18], null);
  assert.equal(out[19], 10.5);   // 1..20 的中位数
  assert.equal(out[29], 20.5);   // 11..30 的中位数
});