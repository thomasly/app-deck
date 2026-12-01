/* 分时图的时间范围：按 HH:MM 字符串切一段，或者按预设取上午/下午/最后 N 根 */

export function slicePoints(points, from, to) {
  if (!Array.isArray(points) || !points.length) return [];
  const start = from || points[0].time;
  const end = to || points[points.length - 1].time;
  return points.filter((p) => p.time >= start && p.time <= end);
}

/** 预设：all 全天 / am 上午 / pm 下午 / tail 最后 n 根 */
export function presetRange(points, preset, tail = 60) {
  if (!Array.isArray(points) || !points.length) return { from: '', to: '' };
  const first = points[0].time;
  const last = points[points.length - 1].time;
  if (preset === 'am') {
    const before = points.filter((p) => p.time < '12:00');
    if (before.length) return { from: first, to: before[before.length - 1].time };
    return { from: first, to: last };
  }
  if (preset === 'pm') {
    const after = points.filter((p) => p.time >= '12:00');
    if (after.length) return { from: after[0].time, to: last };
    return { from: first, to: last };
  }
  if (preset === 'tail') {
    const idx = Math.max(0, points.length - tail);
    return { from: points[idx].time, to: last };
  }
  return { from: first, to: last };
}
