/* 缩放位置的换算：把 ECharts 的百分比换成本地K线下标，方便单独测试 */

/**
 * 把 dataZoom 的 [start%, end%] 换成闭区间的下标 [start, end]。
 * 百分比按 (n - 1) 分摊，和 ECharts 对类目轴的处理一致。
 */
export function visibleRangeFromPercent(n, startPct, endPct) {
  if (!Number.isInteger(n) || n <= 0) return { start: 0, end: 0 };
  const total = Math.max(1, n - 1);
  const clampPct = (v, fallback) => {
    const num = Number(v);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(100, Math.max(0, num));
  };
  let start = Math.round((clampPct(startPct, 0) / 100) * total);
  let end = Math.round((clampPct(endPct, 100) / 100) * total);
  start = Math.max(0, Math.min(n - 1, start));
  end = Math.max(start, Math.min(n - 1, end));
  return { start, end };
}

/** 默认打开时显示最后几根：把“保留根数”换回百分比 */
export function zoomPercentForBars(n, bars) {
  if (!Number.isInteger(n) || n <= 0) return { start: 0, end: 100 };
  if (n <= bars) return { start: 0, end: 100 };
  const total = n - 1;
  return { start: Math.max(0, ((n - bars) / total) * 100), end: 100 };
}

/** 下标窗口换回 dataZoom 的百分比（和 visibleRangeFromPercent 互为反函数） */
export function percentForRange(n, win) {
  if (!Number.isInteger(n) || n <= 0) return { start: 0, end: 100 };
  if (!win) return { start: 0, end: 100 };
  const total = Math.max(1, n - 1);
  const start = Math.max(0, Math.min(100, (win.start / total) * 100));
  const end = Math.max(0, Math.min(100, (win.end / total) * 100));
  return { start: Math.min(start, end), end: Math.max(start, end) };
}
