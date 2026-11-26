/* 拟合引擎自检：node --test test/ */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileFormula,
  fitCoefficients,
  formatCoefficient,
  parseFormula,
} from '../apps/regression-board/js/fit.mjs';

function makeSeries(n, fn) {
  const xs = [];
  const ts = [];
  const ys = [];
  for (let i = 0; i < n; i += 1) {
    const x = n === 1 ? 0 : i / (n - 1);
    xs.push(x);
    ts.push(i);
    ys.push(fn(x, i, n));
  }
  return { xs, ts, ys, N: n };
}

function fit(src, points, initial = null) {
  const parsed = parseFormula(src);
  const compiled = compileFormula(parsed);
  return fitCoefficients({ formula: { ...parsed, compiled }, points, initial });
}

test('解析出系数的名字与顺序', () => {
  const parsed = parseFormula('a + b*x + c*sin(d*t)');
  assert.deepEqual(parsed.params, ['a', 'b', 'c', 'd']);
});

test('自变量和常数不会被当成系数', () => {
  const parsed = parseFormula('x^2 + 2*pi*t/N + e');
  assert.deepEqual(parsed.params, []);
});

test('正常表达式不会被误判', () => {
  assert.doesNotThrow(() => parseFormula('a + b'));
});

test('语法错误会给出可读提示', () => {
  assert.throws(() => parseFormula('a + * b'), /缺东西|放错了地方/);
  assert.throws(() => parseFormula('foo(a)'), /没有「foo」这个函数/);
  assert.throws(() => parseFormula('sin(x'), /右括号/);
  assert.throws(() => parseFormula('a + b)'), /多出了看不懂的内容/);
  assert.throws(() => parseFormula(''), /请先写一条函数表达式/);
});

test('省略乘号也能算', () => {
  const compiled = compileFormula(parseFormula('2a x^2'));
  assert.equal(compiled.paramNames.length, 1);
  assert.equal(compiled.eval(2, 0, 10, [3]), 24);
});

test('线性拟合能还原系数', () => {
  const points = makeSeries(60, (x) => 0.5 + 0.8 * x);
  const res = fit('a + b*x', points);
  assert.ok(res.metrics.r2 > 0.999999, `r2=${res.metrics.r2}`);
  assert.ok(Math.abs(res.params[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(res.params[1] - 0.8) < 1e-6);
});

test('带噪声的二次曲线 R2 很高', () => {
  const points = makeSeries(120, (x) => 1 - 2 * x + 3 * x * x + 0.01 * Math.sin(x * 40));
  const res = fit('a + b*x + c*x^2', points);
  assert.ok(res.metrics.r2 > 0.99, `r2=${res.metrics.r2}`);
});

test('三角函数拟合', () => {
  const points = makeSeries(400, (x) => 0.3 + 0.9 * x + 0.2 * Math.sin(6 * x));
  const res = fit('a + b*x + c*sin(d*x)', points);
  assert.ok(res.metrics.r2 > 0.99, `r2=${res.metrics.r2}`);
});

test('高斯核拟合能还原中心', () => {
  const points = makeSeries(500, (x) => 2 + 3 * Math.exp(-(((x - 0.4) / 0.1) ** 2)));
  const res = fit('a + b*exp(-((x-mu)/s)^2)', points);
  assert.ok(res.metrics.r2 > 0.99, `r2=${res.metrics.r2}`);
});

test('用户给的初值会被用上', () => {
  const points = makeSeries(60, (x) => 3 + 2 * x);
  const res = fit('a + b*x', points, [2.9, 2.1]);
  assert.ok(Math.abs(res.params[0] - 3) < 1e-5);
  assert.ok(Math.abs(res.params[1] - 2) < 1e-5);
});

test('没有系数时给出明确错误', () => {
  const points = makeSeries(30, () => 1);
  assert.throws(() => fit('x + 2', points), /没有可拟合的系数/);
});

test('数据点少于系数就拒绝拟合', () => {
  const points = makeSeries(2, (x) => x);
  assert.throws(() => fit('a + b*x + c*x^2', points), /没法拟合/);
});

test('系数格式', () => {
  assert.equal(formatCoefficient(0), '0');
  assert.equal(formatCoefficient(1 / 3), '0.333333');
  assert.match(formatCoefficient(1e9), /e\+?9/);
});
