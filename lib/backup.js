import { NO_SHOP } from './parse.js';
import { makeZip, readZip } from './zip.js';
import * as db from './db.js';

export const safe = (s) => s.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim() || '이름없음';
export const fileName = (r) => safe(`${r.date} ${r.merchant || NO_SHOP}${r.total === null ? '' : ' ' + (r.total / 100).toFixed(2)}`);
const pathOf = (folders, id) => {
  const names = [];
  for (let f = folders.find((x) => x.id === id); f; f = folders.find((x) => x.id === f.parentId)) names.unshift(safe(f.name));
  return names.join('/');
};

/** 폴더 구조 그대로 사진이 들어 있는 ZIP. data.json으로 앱에서 복원할 수 있다. */
export function exportBackup(folders, receipts) {
  const files = {};
  for (const r of receipts) {
    const name = fileName(r) + ` (${r.id.slice(0, 6)}).jpg`;
    files[r.id] = { scan: `${pathOf(folders, r.folderId)}/${name}`, original: `원본/${r.id}.jpg` };
  }
  return makeZip((async function* () {
    yield { name: 'data.json', bytes: new TextEncoder().encode(JSON.stringify({ app: 'receipts', version: 1, folders, receipts, files })) };
    for (const r of receipts) {
      const img = await db.get('images', r.id);
      if (!img) continue;
      yield { name: files[r.id].scan, bytes: new Uint8Array(img.scan) };
      yield { name: files[r.id].original, bytes: new Uint8Array(img.original) };
    }
  })());
}

/** 이미 있는 영수증과 폴더는 건드리지 않고 없는 것만 더한다. */
export async function importBackup(file, folders, receipts) {
  const zip = await readZip(file);
  if (!zip.has('data.json')) throw new Error('이 앱의 백업 파일이 아니에요');
  const d = JSON.parse(new TextDecoder().decode(await zip.get('data.json')()));
  if (d.app !== 'receipts' || d.version !== 1) throw new Error('이 앱의 백업 파일이 아니에요');

  const merged = receipts.length ? [...folders, ...d.folders.filter((f) => !folders.some((x) => x.id === f.id))] : d.folders;
  const ids = new Set(merged.map((f) => f.id));
  const next = merged.map((f) => (f.parentId && !ids.has(f.parentId) ? { ...f, parentId: null } : f));
  await db.saveFolders(next);

  const have = new Set(receipts.map((r) => r.id));
  let added = 0;
  for (const r of d.receipts) {
    const f = d.files[r.id];
    if (have.has(r.id) || !zip.has(f?.scan) || !zip.has(f?.original)) continue;
    const buf = async (n) => (await zip.get(n)()).buffer;
    await db.putReceipt({ ...r, folderId: ids.has(r.folderId) ? r.folderId : next[0].id }, { scan: await buf(f.scan), original: await buf(f.original) });
    added++;
  }
  return { added, skipped: d.receipts.length - added };
}
