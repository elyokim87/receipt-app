// {id, name, emoji, parentId|null, order}. 맨 위(parentId가 null)는 카테고리, 그 안이 폴더. 영수증은 폴더에만 들어간다.
// 모든 함수는 새 배열을 돌려준다.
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

export const isFolder = (f) => !!f && f.parentId !== null;
/** 폴더만, 화면에 나열된 순서대로 */
export const foldersOf = (fs) => flatten(fs).filter((f) => f.depth > 0);

/** 안에 폴더가 있는 카테고리와 하나 남은 폴더는 지울 수 없다(null). 영수증은 부르는 쪽에서 먼저 옮긴다. */
export function removeFolder(fs, id) {
  if (childrenOf(fs, id).length) return null;
  const rest = fs.filter((f) => f.id !== id);
  return foldersOf(rest).length ? rest : null;
}

/**
 * 예전 방식이나 백업의 폴더를 '카테고리 > 폴더' 두 단계로 맞춘다. 영수증은 하나도 버리지 않는다.
 * 카테고리에 바로 들어 있던 영수증은 그 안에 폴더를 만들어 옮긴다. 이미 맞으면 changed가 false.
 */
export function tidy(fs, receipts, saveTo) {
  const known = new Set(fs.map((f) => f.id)), rooted = fs.map((f) => (f.parentId !== null && !known.has(f.parentId) ? { ...f, parentId: null } : f));
  const folders = childrenOf(rooted, null).flatMap((c) => {
    const all = flatten(rooted, c.id), deep = all.some((f) => f.depth > 0);
    return [c, ...all.map(({ depth, ...f }, i) => (deep ? { ...f, parentId: c.id, order: i } : f))];
  });
  const find = (id) => folders.find((f) => f.id === id);
  const boxIn = (c) => {
    const id = `${c.id}-etc`;
    if (!find(id)) folders.push({ id, name: childrenOf(folders, c.id).length ? '기타' : c.name, emoji: c.emoji, parentId: c.id, order: nextOrder(folders, c.id) });
    return id;
  };
  const catOf = (id) => find(id) || childrenOf(folders, null)[0];
  const moved = receipts.filter((r) => !isFolder(find(r.folderId))).map((r) => ({ ...r, folderId: boxIn(catOf(r.folderId)) }));
  let to = saveTo;
  if (!isFolder(find(to))) to = find(to) || !foldersOf(folders).length ? (childrenOf(folders, catOf(to).id)[0]?.id ?? boxIn(catOf(to))) : foldersOf(folders)[0].id;
  const changed = moved.length > 0 || folders.length !== fs.length || folders.some((f) => fs.find((x) => x.id === f.id)?.parentId !== f.parentId);
  return { folders, moved, saveTo: to, changed };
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
