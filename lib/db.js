// IndexedDB 저장소. receipts(정보), images(사진 원본/흑백), folders, meta(설정)
let dbp;
const open = () => (dbp ??= new Promise((ok, no) => {
  const q = indexedDB.open('receipts', 1);
  q.onupgradeneeded = () => {
    for (const s of ['receipts', 'images', 'folders']) q.result.createObjectStore(s, { keyPath: 'id' });
    q.result.createObjectStore('meta');
  };
  q.onsuccess = () => ok(q.result);
  q.onerror = () => { dbp = null; no(q.error); };
}));

async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(stores, mode);
    const req = fn(t);
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => no(t.error || new Error('저장하지 못했어요'));
  });
}

export const all = (store) => tx(store, 'readonly', (t) => t.objectStore(store).getAll());
export const get = (store, id) => tx(store, 'readonly', (t) => t.objectStore(store).get(id));
export const put = (store, v) => tx(store, 'readwrite', (t) => { t.objectStore(store).put(v); });
export const getMeta = (k) => get('meta', k);
export const setMeta = (k, v) => tx('meta', 'readwrite', (t) => { t.objectStore('meta').put(v, k); });

/** 영수증 정보와 사진을 함께 저장 (둘 다 되거나 둘 다 안 되거나) */
export const putReceipt = (r, img) => tx(['receipts', 'images'], 'readwrite', (t) => {
  t.objectStore('receipts').put(r); t.objectStore('images').put({ id: r.id, ...img });
});
export const deleteReceipt = (id) => tx(['receipts', 'images'], 'readwrite', (t) => {
  t.objectStore('receipts').delete(id); t.objectStore('images').delete(id);
});
/** 폴더 전체를 교체하고, 옮겨진 영수증도 같이 저장 */
export const saveFolders = (folders, receipts = []) => tx(['folders', 'receipts'], 'readwrite', (t) => {
  const s = t.objectStore('folders'); s.clear();
  folders.forEach((f) => s.put(f)); receipts.forEach((r) => t.objectStore('receipts').put(r));
});
