// 앱 파일을 폰에 저장해 두고 인터넷 없이 연다. 파일을 고치면 버전을 올린다.
const V = 'receipts-v26'; // app.js의 APP_V와 같게
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/180.png', 'icons/512.png',
  'lib/alert.js', 'lib/backup.js', 'lib/bend.js', 'lib/cardline.js', 'lib/category.js', 'lib/clean.js', 'lib/db.js', 'lib/folders.js', 'lib/ocr.js', 'lib/parse.js', 'lib/pdf.js', 'lib/scan.js', 'lib/share.js', 'lib/trim.js', 'lib/zip.js',
  'vendor/tesseract.esm.min.js', 'vendor/worker.min.js', 'vendor/tesseract-core-simd-lstm.wasm.js', 'vendor/eng.traineddata.gz'];
self.addEventListener('install', (e) => e.waitUntil(
  caches.open(V).then(async (c) => {
    // 글자 인식 엔진(7MB)은 바뀌지 않으므로 이미 받아 둔 것을 옮겨 쓴다. 엔진을 바꿀 때는 파일 이름도 바꾼다
    const need = await Promise.all(FILES.map(async (f) => { const old = f.startsWith('vendor/') && await caches.match(f); if (!old) return f; await c.put(f, old); return null; }));
    await c.addAll(need.filter(Boolean).map((f) => new Request(f, { cache: 'reload' })));
  }).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('receipts-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(V).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});
