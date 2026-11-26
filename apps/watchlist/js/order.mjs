/* 自选排序：把某一项挪到另一项的前/后，纯函数，方便单测 */

export function moveItem(list, fromId, targetId, place = 'before', key = (x) => x.secid) {
  const next = [...list];
  const fromIdx = next.findIndex((x) => key(x) === fromId);
  if (fromIdx < 0) return next;
  const [moved] = next.splice(fromIdx, 1);
  if (fromId === targetId) return [...next.slice(0, fromIdx), moved, ...next.slice(fromIdx)];
  const targetIdx = next.findIndex((x) => key(x) === targetId);
  if (targetIdx < 0) {
    next.push(moved);
    return next;
  }
  const insertAt = place === 'after' ? targetIdx + 1 : targetIdx;
  next.splice(insertAt, 0, moved);
  return next;
}
