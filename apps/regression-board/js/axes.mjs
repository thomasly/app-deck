/* 坐标轴与取值范围的小工具：数值区间解析、百分比内缩，方便单独测试 */

/** 把用户手填的上下限解析成 {min,max}；空、写错、写反、只有一个都按规则处理 */
export function resolveNumericRange(rawMin, rawMax) {
  const toNum = (v) => {
    if (v === null || v === undefined) return null;
    const text = String(v).trim();
    if (text === '') return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  };
  const a = toNum(rawMin);
  const b = toNum(rawMax);
  if (a === null && b === null) return null;
  // 只填了一头：另一头交给自动范围补，这里先透出单边
  if (a !== null && b === null) return { min: a, max: null, partial: true };
  if (a === null && b !== null) return { min: null, max: b, partial: true };
  if (a === b) return { error: '上下限不能相同' };
  return a < b ? { min: a, max: b, partial: false } : { min: b, max: a, partial: false, swapped: true };
}

/** 自动范围两端各留一点空白，避免线贴边 */
export function padRange(min, max, ratio = 0.08) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  let lo = min;
  let hi = max;
  if (lo === hi) {
    const step = Math.abs(lo) > 0 ? Math.abs(lo) * 0.01 : 1;
    lo -= step;
    hi += step;
  }
  const pad = (hi - lo) * ratio;
  return { min: lo - pad, max: hi + pad };
}

/** 从一段区间里两头各切掉 bars 根；切得只剩 1 根就不切了，返回 null 表示放弃 */
export function shrinkWindowByBars(win, bars) {
  if (!win) return null;
  const n = Number(bars);
  if (!Number.isFinite(n) || n <= 0) return { ...win };
  const start = win.start + Math.round(n);
  const end = win.end - Math.round(n);
  if (end - start + 1 < 3) return null;
  return { start, end };
}
