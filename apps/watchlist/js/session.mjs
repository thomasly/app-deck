/* 交易时段：把一天的时间刻度铺满，K 线缩略图和分时图共用同一套 */

const SESSIONS = {
  0: [['09:30', '11:30'], ['13:00', '15:00']],   // 深市
  1: [['09:30', '11:30'], ['13:00', '15:00']],   // 沪市
  116: [['09:30', '12:00'], ['13:00', '16:00']], // 港股
};

export function minutesOf(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

export function hhmmOf(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** 某个市场的完整时段刻度；不认识的返回 null */
export function sessionTemplate(market) {
  const sessions = SESSIONS[market];
  if (!sessions) return null;
  const out = [];
  for (const [start, end] of sessions) {
    for (let t = minutesOf(start); t <= minutesOf(end); t += 1) out.push(hhmmOf(t));
  }
  return out;
}

/**
 * 坐标轴刻度 = 完整交易时段 ∪ 实际数据里出现的时间。
 * 这样早盘时右边留白，收盘后正好铺满；没有时段表的市场退回用实际数据。
 */
export function axisTimes(market, dataTimes = []) {
  const base = sessionTemplate(market) ?? [];
  const set = new Set(base);
  for (const t of dataTimes) set.add(t);
  return [...set].sort();
}
