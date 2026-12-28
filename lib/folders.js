// 폴더: {id, name, emoji, parentId|null, order}. 모든 함수는 새 배열을 돌려준다.
export const childrenOf = (fs, parentId) =>
  fs.filter((f) => f.parentId === parentId).sort((a, b) => a.order - b.order);

/** 화면 순서대로 펼친 목록 [{...folder, depth}] */
export const flatten = (fs, parentId = null, depth = 0) =>
  childrenOf(fs, parentId).flatMap((f) => [{ ...f, depth }, ...flatten(fs, f.id, depth + 1)]);

export const withDescendants = (fs, id) => [id, ...flatten(fs, id).map((f) => f.id)];
export const canMove = (fs, id, parentId) => parentId === null || !withDescendants(fs, id).includes(parentId);
export const nextOrder = (fs, parentId) => Math.max(-1, ...childrenOf(fs, parentId).map((f) => f.order)) + 1;

export function moveTo(fs, id, parentId) {
  if (!canMove(fs, id, parentId)) return fs;
  const cur = fs.find((f) => f.id === id);
  if (cur.parentId === parentId) return fs;
  const order = nextOrder(fs, parentId);
  return fs.map((f) => (f.id === id ? { ...f, parentId, order } : f));
}

/** dir: -1 위로, 1 아래로 */
export function shift(fs, id, dir) {
  const sib = childrenOf(fs, fs.find((f) => f.id === id).parentId).map((f) => f.id);
  const i = sib.indexOf(id), j = i + dir;
  if (j < 0 || j >= sib.length) return fs;
  [sib[i], sib[j]] = [sib[j], sib[i]];
  return fs.map((f) => (sib.includes(f.id) ? { ...f, order: sib.indexOf(f.id) } : f));
}

/** 삭제한 폴더의 하위 폴더와 영수증은 target으로 옮긴다. 마지막 폴더는 지울 수 없다. */
export function removeFolder(fs, id) {
  if (fs.length < 2) return null;
  const cur = fs.find((f) => f.id === id);
  let rest = fs;
  for (const c of childrenOf(fs, id)) rest = moveTo(rest, c.id, cur.parentId);
  rest = rest.filter((f) => f.id !== id);
  return { folders: rest, target: cur.parentId ?? flatten(rest)[0].id };
}

export function totals(fs, receipts, id) {
  const ids = new Set(withDescendants(fs, id));
  const t = { count: 0, total: 0, gst: 0, pst: 0, tip: 0 };
  for (const r of receipts) if (ids.has(r.folderId)) {
    t.count++;
    for (const k of ['total', 'gst', 'pst', 'tip']) t[k] += r[k] || 0;
  }
  return t;
}
