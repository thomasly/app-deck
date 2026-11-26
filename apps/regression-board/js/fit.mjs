/*
 * 核函数解析与系数拟合
 * ---------------------------------------------------------------------------
 * 用户在网页里输入一条函数表达式，例如 “a + b*x + c*x^2” 或 “a*exp(-((x-mu)/s)^2)”，
 * 这里负责把字符串变成可执行函数，找出其中的未知系数，再用最小二乘法求最佳系数。
 *
 * 变量约定（在网页上也会写清楚）：
 *   x — 当前K线在整个数据里的位置，第一根是 0，最后一根是 1
 *   t — 第几根K线（0 起）
 *   N — 总根数
 * 常数：pi、e
 * 函数：exp ln log log10 sqrt abs sin cos tan tanh pow min max floor ceil sigmoid softplus mod
 * 其余不认识的名字（如 a、b、c、mu、s）都当作待拟合系数。
 */

const PARSE_LIMIT = 20000;

export class FormulaError extends Error {}

/* ---------------- 分词 ---------------- */

const NUMBER_RE = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*/;

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = NUMBER_RE.exec(src.slice(i));
      if (!m) throw new FormulaError(`第 ${i + 1} 个字符附近不是有效数字`);
      tokens.push({ type: 'num', value: Number(m[0]), pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = IDENT_RE.exec(src.slice(i));
      tokens.push({ type: 'id', value: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if ('+-*/^(),'.includes(ch)) {
      tokens.push({ type: ch, pos: i });
      i += 1;
      continue;
    }
    throw new FormulaError(`第 ${i + 1} 个字符「${ch}」放错了地方：只能写字母、数字和 + - * / ^ ( ) ,`);
  }
  tokens.push({ type: 'eof', pos: src.length });
  return tokens;
}

/* ---------------- 语法分析 ---------------- */

const VARS = new Set(['x', 't', 'N']);
const CONSTANTS = new Map([
  ['pi', Math.PI],
  ['e', Math.E],
]);

const FUNCS = {
  sin: { n: 1, js: (a) => `M.sin(${a})` },
  cos: { n: 1, js: (a) => `M.cos(${a})` },
  tan: { n: 1, js: (a) => `M.tan(${a})` },
  tanh: { n: 1, js: (a) => `M.tanh(${a})` },
  exp: { n: 1, js: (a) => `M.exp(${a})` },
  ln: { n: 1, js: (a) => `M.log(${a})` },
  log: { n: 1, js: (a) => `M.log(${a})` },
  log10: { n: 1, js: (a) => `M.log10(${a})` },
  sqrt: { n: 1, js: (a) => `M.sqrt(${a})` },
  abs: { n: 1, js: (a) => `M.abs(${a})` },
  floor: { n: 1, js: (a) => `M.floor(${a})` },
  ceil: { n: 1, js: (a) => `M.ceil(${a})` },
  pow: { n: 2, js: (a, b) => `M.pow(${a},${b})` },
  min: { n: 2, js: (a, b) => `M.min(${a},${b})` },
  max: { n: 2, js: (a, b) => `M.max(${a},${b})` },
  mod: { n: 2, js: (a, b) => `mod(${a},${b})` },
  sigmoid: { n: 1, js: (a) => `sigmoid(${a})` },
  softplus: { n: 1, js: (a) => `softplus(${a})` },
};

const HELPERS = 'const M=Math;const mod=(a,b)=>a-M.floor(a/b)*b;const sigmoid=(v)=>1/(1+M.exp(-v));const softplus=(v)=>M.log1p(M.exp(v));';

function describe(t) {
  if (!t || t.type === 'eof') return '表达式结尾';
  if (t.type === 'num') return `数字 ${t.value}`;
  if (t.type === 'id') return `名字 ${t.value}`;
  return `符号「${t.type}」`;
}

/** 把“哪一段出问题”写成看得懂的话 */
function whereText(t, src) {
  if (!t || t.type === 'eof') return '表达式结尾处';
  const before = String(src).slice(0, t.pos).trimEnd();
  const after = String(src).slice(t.pos);
  if (!before) return `开头「${after.slice(0, 6)}」`;
  return `「${before.slice(-8)}」之后`;
}

function parseTokens(tokens, params, srcText = '') {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const expect = (type, what) => {
    const t = peek();
    if (t.type !== type) throw new FormulaError(`${what}（问题出在 ${describe(t)}）`);
    return next();
  };
  const startsPrimary = (t) => t.type === 'num' || t.type === 'id' || t.type === '(';

  function parseExpression() {
    let node = parseTerm();
    while (peek().type === '+' || peek().type === '-') {
      const op = next().type;
      node = { type: 'bin', op, l: node, r: parseTerm() };
    }
    return node;
  }

  function parseTerm() {
    let node = parseUnary();
    for (;;) {
      const t = peek();
      if (t.type === '*' || t.type === '/') {
        const op = next().type;
        node = { type: 'bin', op, l: node, r: parseUnary() };
      } else if (startsPrimary(t)) {
        // 省略乘号：2x、3sin(x)、(x+1)(x-1)
        node = { type: 'bin', op: '*', l: node, r: parseUnary() };
      } else {
        return node;
      }
    }
  }

  function parseUnary() {
    if (peek().type === '-') {
      next();
      return { type: 'neg', v: parseUnary() };
    }
    if (peek().type === '+') {
      next();
      return parseUnary();
    }
    return parsePower();
  }

  function parsePower() {
    const base = parsePrimary();
    if (peek().type === '^') {
      next();
      return { type: 'bin', op: '^', l: base, r: parseUnary() };
    }
    return base;
  }

  function parsePrimary() {
    const t = peek();
    if (t.type === 'num') {
      next();
      return { type: 'num', value: t.value };
    }
    if (t.type === '(') {
      next();
      const node = parseExpression();
      expect(')', '少了一个右括号');
      return node;
    }
    if (t.type === 'id') {
      next();
      const name = t.value;
      const lower = name.toLowerCase();
      if (peek().type === '(') {
        const fn = FUNCS[lower];
        if (!fn) throw new FormulaError(`没有「${name}」这个函数，可用函数见页面说明`);
        next();
        const args = [];
        if (peek().type !== ')') {
          args.push(parseExpression());
          while (peek().type === ',') {
            next();
            args.push(parseExpression());
          }
        }
        expect(')', `函数 ${name} 少了一个右括号`);
        if (args.length !== fn.n) throw new FormulaError(`函数 ${name} 需要 ${fn.n} 个参数，这里给了 ${args.length} 个`);
        return { type: 'call', name: lower, args };
      }
      if (VARS.has(name)) return { type: 'var', name };
      if (CONSTANTS.has(lower)) return { type: 'num', value: CONSTANTS.get(lower) };
      if (FUNCS[lower]) throw new FormulaError(`${name} 是函数，后面要跟括号，例如 ${lower}(x)`);
      if (!/^[A-Za-z_]/.test(name)) throw new FormulaError(`系数名「${name}」不合法`);
      if (!params.has(name)) params.set(name, params.size);
      return { type: 'coef', name };
    }
    throw new FormulaError(`${whereText(t, srcText)}缺东西：这里要有个数字、x 或者一对括号`);
  }

  const node = parseExpression();
  if (peek().type !== 'eof') throw new FormulaError(`${whereText(peek(), srcText)}又多出了看不懂的内容`);
  return node;
}

/* ---------------- 代码生成 ---------------- */

function toJS(node, paramIndex) {
  switch (node.type) {
    case 'num': {
      const v = node.value;
      if (!Number.isFinite(v)) return 'NaN';
      return Number.isInteger(v) ? String(v) : `(${v})`;
    }
    case 'var':
      return node.name;
    case 'coef':
      return `p[${paramIndex.get(node.name)}]`;
    case 'neg':
      return `(-${toJS(node.v, paramIndex)})`;
    case 'call':
      return FUNCS[node.name].js(...node.args.map((a) => toJS(a, paramIndex)));
    case 'bin': {
      const l = toJS(node.l, paramIndex);
      const r = toJS(node.r, paramIndex);
      return node.op === '^' ? `M.pow(${l},${r})` : `(${l}${node.op}${r})`;
    }
    default:
      throw new FormulaError('表达式里有无法识别的部分');
  }
}

/** 解析一条函数表达式，得到系数名单与语法树 */
export function parseFormula(src) {
  const text = String(src ?? '');
  if (!text.trim()) throw new FormulaError('请先写一条函数表达式');
  if (text.length > PARSE_LIMIT) throw new FormulaError('表达式太长了');
  const params = new Map();
  const ast = parseTokens(tokenize(text), params, text);
  return { text, ast, params: [...params.keys()], paramIndex: params };
}

/** 编译成可反复求值的函数 */
export function compileFormula(parsed) {
  const index = parsed.paramIndex ?? new Map(parsed.params.map((name, i) => [name, i]));
  const code = toJS(parsed.ast, index);
  let raw;
  try {
    raw = new Function('x', 't', 'N', 'p', `"use strict";\n${HELPERS}\nreturn (${code});`);
  } catch (err) {
    throw new FormulaError(`表达式无法执行：${err.message}`);
  }
  return {
    paramNames: [...index.keys()],
    eval(x, t, N, p) {
      const value = raw(x, t, N, p);
      return Number.isFinite(value) ? value : null;
    },
    /** 一次算出一整条曲线，算不出有限值的点返回 null */
    curve(xs, ts, N, p) {
      const out = new Array(xs.length);
      for (let i = 0; i < xs.length; i += 1) {
        const v = raw(xs[i], ts[i], N, p);
        out[i] = Number.isFinite(v) ? v : null;
      }
      return out;
    },
  };
}

/* ---------------- 线性方程求解 ---------------- */

function solveLinear(A, b, n) {
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    let best = Math.abs(A[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(A[r][col]);
      if (v > best) {
        best = v;
        pivot = r;
      }
    }
    if (!(best > 1e-13) || !Number.isFinite(best)) return null;
    if (pivot !== col) {
      [A[col], A[pivot]] = [A[pivot], A[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const diag = A[col][col];
    for (let r = col + 1; r < n; r += 1) {
      const factor = A[r][col] / diag;
      if (factor === 0) continue;
      for (let c = col; c < n; c += 1) A[r][c] -= factor * A[col][c];
      b[r] -= factor * b[col];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r -= 1) {
    let sum = b[r];
    for (let c = r + 1; c < n; c += 1) sum -= A[r][c] * x[c];
    const diag = A[r][r];
    if (!Number.isFinite(diag) || Math.abs(diag) < 1e-13) return null;
    x[r] = sum / diag;
  }
  return x.every((v) => Number.isFinite(v)) ? x : null;
}

/* ---------------- 拟合 ---------------- */

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickSamples(count, limit) {
  if (count <= limit) return null;
  const idx = [];
  for (let i = 0; i < limit; i += 1) idx.push(Math.min(count - 1, Math.floor((i * count) / limit)));
  if (idx[idx.length - 1] !== count - 1) idx[idx.length - 1] = count - 1;
  return idx;
}

/**
 * 用最小二乘（多起点 Levenberg–Marquardt）求最佳系数。
 *
 * points: { xs, ts, ys, N } —— 三个数组长度一致
 * initial: number[] | null —— 用户给的初始系数（顺序与 paramNames 一致）
 */
export function fitCoefficients({ formula, points, initial = null }) {
  const compiled = formula.compiled ?? compileFormula(formula);
  const names = compiled.paramNames;
  const P = names.length;
  if (P === 0) throw new FormulaError('表达式里没有可拟合的系数，至少要有一个字母系数，例如 a+b*x');

  const { xs, ts, ys, N } = points;
  const n = xs.length;
  if (n < P + 1) throw new FormulaError(`数据只有 ${n} 个点，系数有 ${P} 个，没法拟合，换一段更长的数据试试`);

  // 用于拟合的抽样子集，控制计算量
  const sampleIdx = pickSamples(n, 900);
  const sx = sampleIdx ? sampleIdx.map((i) => xs[i]) : xs;
  const st = sampleIdx ? sampleIdx.map((i) => ts[i]) : ts;
  const sy = sampleIdx ? sampleIdx.map((i) => ys[i]) : ys;
  const m = sx.length;

  let yScale = 0;
  let ySum = 0;
  for (const y of ys) {
    yScale = Math.max(yScale, Math.abs(y));
    ySum += y;
  }
  if (!(yScale > 0)) yScale = 1;
  const meanY = ySum / n;

  const predict = (p) => compiled.curve(sx, st, N, p);
  const residualsOf = (p) => {
    const pred = predict(p);
    const out = new Array(m);
    for (let i = 0; i < m; i += 1) {
      const v = pred[i];
      out[i] = v === null ? 1e6 / yScale : (v - sy[i]) / yScale;
    }
    return out;
  };
  const costOf = (p) => {
    const pred = predict(p);
    let c = 0;
    for (let i = 0; i < m; i += 1) {
      const v = pred[i];
      const r = v === null ? 1e6 / yScale : (v - sy[i]) / yScale;
      c += r * r;
    }
    return 0.5 * c;
  };

  /* ---- 多起点搜索 ---- */

  const starts = [];
  if (initial && initial.length === P && initial.every((v) => Number.isFinite(v))) {
    starts.push(initial.slice());
    starts.push(initial.map((v) => (Math.abs(v) > 1e-9 ? v * 1.2 : 0.1)));
    starts.push(initial.map((v) => (Math.abs(v) > 1e-9 ? v * 0.8 : -0.1)));
  }
  starts.push(new Array(P).fill(0));
  starts.push(new Array(P).fill(1));
  starts.push(new Array(P).fill(0).map((_, i) => (i === 0 ? meanY : 1)));
  const span = Math.max(...ys) - Math.min(...ys);
  starts.push(new Array(P).fill(0).map((_, i) => (i === 0 ? meanY : i === 1 ? span : 1)));

  // 每个参数用不同量级的“结构化”起点：
  // 曲线的常数项通常接近价格量级，振幅接近价格区间，形状参数（如高斯宽度的倒数）通常是个小数字。
  // 只用一套尺度随机撒点，容易让“振幅”这种参数永远落在错误量级，所以这里按参数位置混搭。
  const yScaleSets = [yScale, span, span / 2, 1];
  const shapeScales = [1, 0.3, 0.1, 0.03, 0.01, 1 / Math.max(1, m)];
  const cheapCandidates = [];
  const rand = seededRandom(20261108);
  const randomCount = Math.min(220, 60 + P * 40);
  for (let s = 0; s < randomCount; s += 1) {
    const levelScale = yScaleSets[Math.floor(rand() * yScaleSets.length)];
    const p = new Array(P).fill(0).map(() => {
      const useLevel = rand() < 0.35;
      const mag = useLevel ? levelScale * Math.pow(10, -1 + rand() * 2.2) : shapeScales[Math.floor(rand() * shapeScales.length)];
      return (rand() < 0.5 ? -1 : 1) * mag;
    });
    const cost = costOf(p);
    if (Number.isFinite(cost)) cheapCandidates.push({ p, cost });
  }
  cheapCandidates.sort((a, b) => a.cost - b.cost);
  const topK = Math.min(8, cheapCandidates.length);
  for (let i = 0; i < topK; i += 1) starts.push(cheapCandidates[i].p);

  /* ---- 对每个起点做 LM 精修 ---- */

  const deadline = Date.now() + 2500;
  let best = null;
  let tried = 0;

  for (const start of starts) {
    tried += 1;
    const run = lmRun({ costOf, residualsOf, P, start, maxIter: 160, deadline: best ? null : deadline });
    if (run && Number.isFinite(run.cost) && (!best || run.cost < best.cost)) {
      best = { ...run, start };
    }
    if (best && best.cost < 1e-16) break;
    if (!best && Date.now() > deadline) break;
  }
  if (!best) throw new FormulaError('这组系数怎么都拟合不出来，检查一下表达式是不是在这一段上算不出数');

  /* ---- 结果指标 ---- */

  const params = best.params;
  const fullPred = compiled.curve(xs, ts, N, params);
  let ssRes = 0;
  let ssTot = 0;
  let mae = 0;
  let maxAbs = 0;
  let valid = 0;
  for (let i = 0; i < n; i += 1) {
    const p = fullPred[i];
    if (p === null) continue;
    valid += 1;
    const err = p - ys[i];
    ssRes += err * err;
    ssTot += (ys[i] - meanY) ** 2;
    mae += Math.abs(err);
    maxAbs = Math.max(maxAbs, Math.abs(err));
  }
  if (valid === 0) throw new FormulaError('这条函数在数据上没有算出有效值');
  const rmse = Math.sqrt(ssRes / valid);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  return {
    paramNames: names,
    params,
    metrics: {
      r2,
      rmse,
      mae: mae / valid,
      maxAbs,
      used: valid,
      total: n,
      rmsePct: (rmse / (Math.abs(meanY) || 1)) * 100,
    },
    iterations: best.iterations,
    startsTried: tried,
    converged: best.converged,
    curve: fullPred,
  };
}

/** 一次完整的 LM：先算雅可比，再解带阻尼的正规方程 */
export function lmRun({ costOf, residualsOf, P, start, maxIter = 160, deadline = null }) {
  let params = start.slice();
  let cost = costOf(params);
  if (!Number.isFinite(cost)) return null;
  let lambda = 1e-3;
  let iterations = 0;
  let converged = false;

  while (iterations < maxIter) {
    iterations += 1;
    if (deadline && Date.now() > deadline) break;

    // 数值雅可比：J[i][j] = ∂r_i/∂p_j
    const J = new Array(P);
    for (let j = 0; j < P; j += 1) {
      const h = 1e-6 * Math.max(1, Math.abs(params[j]));
      const up = params.slice();
      const down = params.slice();
      up[j] += h;
      down[j] -= h;
      const ru = residualsOf(up);
      const rd = residualsOf(down);
      const col = new Array(ru.length);
      for (let i = 0; i < ru.length; i += 1) {
        const v = (ru[i] - rd[i]) / (2 * h);
        col[i] = Number.isFinite(v) ? v : 0;
      }
      J[j] = col;
    }

    const A = new Array(P);
    const g = new Array(P).fill(0);
    for (let a = 0; a < P; a += 1) A[a] = new Array(P).fill(0);
    const r = residualsOf(params);
    for (let i = 0; i < r.length; i += 1) {
      for (let a = 0; a < P; a += 1) {
        const va = J[a][i];
        g[a] += va * r[i];
        for (let b = a; b < P; b += 1) A[a][b] += va * J[b][i];
      }
    }
    for (let a = 0; a < P; a += 1) for (let b = 0; b < a; b += 1) A[a][b] = A[b][a];

    let accepted = false;
    let newParams = null;
    let newCost = cost;
    let damping = lambda;
    for (let attempt = 0; attempt < 14; attempt += 1) {
      const M = A.map((row, i) => {
        const copy = row.slice();
        copy[i] += damping * (Math.abs(row[i]) + 1e-9);
        return copy;
      });
      const step = solveLinear(M, g.map((v) => -v), P);
      if (!step) {
        damping *= 10;
        continue;
      }
      const trial = params.map((v, i) => v + step[i]);
      if (!trial.every((v) => Number.isFinite(v))) {
        damping *= 10;
        continue;
      }
      const trialCost = costOf(trial);
      if (Number.isFinite(trialCost) && trialCost < cost) {
        accepted = true;
        newParams = trial;
        newCost = trialCost;
        break;
      }
      damping *= 10;
      if (damping > 1e14) break;
    }

    if (!accepted) break;
    const gain = cost - newCost;
    params = newParams;
    cost = newCost;
    lambda = Math.max(1e-12, damping / 3);
    if (!(gain > 1e-12 * Math.max(1e-12, cost))) converged = true;
    if (converged) break;
  }
  return { params, cost, iterations, converged };
}

/** 参数值的展示格式：太大或太小就用科学计数法 */
export function formatCoefficient(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs === 0) return '0';
  if (abs >= 1e7 || abs < 1e-3) return value.toExponential(4);
  if (abs >= 1) return value.toFixed(4);
  return value.toFixed(6);
}

/** 点一下「+ / −」时用的步长：取当前值的 2%，绝对值为 0 时退回 0.01 */
export function stepForCoefficient(value) {
  const abs = Math.abs(value);
  if (!Number.isFinite(abs) || abs === 0) return 0.01;
  return Math.max(1e-9, abs * 0.02);
}
