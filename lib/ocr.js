// 폰 안에서만 도는 글자 인식. 필요한 파일은 모두 vendor/에 있다.
import Tesseract from '../vendor/tesseract.esm.min.js';
import { tailAfterMask, fourDigits } from './cardline.js';
import { toGray, toRGBA, slope } from './scan.js';
const at = (f) => new URL('../vendor/' + f, import.meta.url).href;
let worker;

const getWorker = () => (worker ??= Tesseract.createWorker('eng', 1, {
  workerPath: at('worker.min.js'), corePath: at('tesseract-core-simd-lstm.wasm.js'),
  langPath: at('').replace(/\/$/, ''), workerBlobURL: false, gzip: true,
}).then(async (w) => {
  await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
  return w;
}).catch((e) => { worker = null; throw e; }));

/** 흑백 영수증을 폭이 최소 minW가 되게 키운 캔버스. 글자가 작으면 엔진이 거의 못 읽는다. */
function enlarge(img, minW) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, k = Math.min(Math.max(1, minW / w), Math.max(1, 4000 / h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** 카드 번호를 찾을 줄들. 별표로 가려진 번호는 숫자 부분만 따로 다시 읽는다. */
async function readCardLines(w, page, blocks) {
  const g = page.getContext('2d'), out = [];
  for (const l of (blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))) {
    const raw = l.text.trim(), h = l.bbox.y1 - l.bbox.y0, pad = Math.round(h * 0.12);
    const x = Math.max(0, l.bbox.x0 - pad), y = Math.max(0, l.bbox.y0 - pad);
    const W = Math.min(page.width, l.bbox.x1 + h) - x, H = Math.min(page.height, l.bbox.y1 + pad) - y;
    const t = W < 20 || H < 8 || H > 300 ? null : tailAfterMask(toGray(g.getImageData(x, y, W, H)));
    if (!t) { out.push(raw); continue; }
    const tw = t.x1 - t.x0 + 1, th = t.y1 - t.y0 + 1, seen = []; let four = '';
    await w.setParameters({ tessedit_pageseg_mode: '7' });
    // 크기를 바꿔 가며 읽어 두 번 같게 나온 번호만 믿는다
    for (const tall of [44, 60, 36, 52]) {
      const z = document.createElement('canvas'), d = z.getContext('2d'); z.width = Math.round(tw * tall / th) + 60; z.height = tall + 60;
      d.fillStyle = '#fff'; d.fillRect(0, 0, z.width, z.height); d.imageSmoothingQuality = 'high';
      d.drawImage(page, x + t.x0, y + t.y0, tw, th, 30, 30, z.width - 60, tall);
      const v = fourDigits((await w.recognize(z)).data.text);
      if (v && seen.includes(v)) { four = v; break; }
      if (v) seen.push(v);
    }
    // 못 읽었으면 틀린 번호 대신 비워 둔다
    out.push(raw.replace(/\d/g, ' ') + (four ? ` ****${four}` : ''));
  }
  return out;
}

/** 비스듬히 깔린 상표 무늬를 돌려가며 읽는다. found(글자)가 참이면 멈추고 그 값을 돌려준다. */
export async function readMarks(marks, found) {
  const w = await getWorker();
  for (const deg of [18, -18]) for (const m of marks) {
    const t = document.createElement('canvas'), z = document.createElement('canvas'), d = z.getContext('2d');
    t.width = m.w; t.height = m.h; t.getContext('2d').putImageData(new ImageData(toRGBA(m), m.w, m.h), 0, 0);
    z.width = m.w + 400; z.height = m.h + 300; d.fillStyle = '#fff'; d.fillRect(0, 0, z.width, z.height);
    d.translate(z.width / 2, z.height / 2); d.rotate(deg * Math.PI / 180); d.drawImage(t, -m.w / 2, -m.h / 2);
    await w.setParameters({ tessedit_pageseg_mode: '11' }); // 흩어진 글자
    const hit = found((await w.recognize(z)).data.text);
    if (hit) return hit;
  }
  return null;
}

/** 두 장이 같이 찍힌 그림에서 한 장만 잘라 글줄을 수평으로 */
function cutPart(img, [x0, y0, x1, y1]) {
  const w = img.naturalWidth, h = img.naturalHeight, c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  c.width = Math.max(8, Math.round((x1 - x0) * w)); c.height = Math.max(8, Math.round((y1 - y0) * h));
  const draw = (t) => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.translate(c.width / 2, c.height / 2); g.rotate(-Math.atan(t)); g.drawImage(img, -c.width / 2 - x0 * w, -c.height / 2 - y0 * h); };
  draw(0); let t = slope(toGray(g.getImageData(0, 0, c.width, c.height))); if (Math.abs(t) > 0.005) draw(t); else t = 0;
  g.setTransform(1, 0, 0, 1, 0, 0);
  const a = Math.atan(t), cos = Math.cos(a), sin = Math.sin(a);
  // 자른 그림에서의 자리 → 전체 그림에서의 자리(비율)
  c.home = ([p, q, r, s]) => { const X = (p + r) / 2 - c.width / 2, Y = (q + s) / 2 - c.height / 2, x = x0 * w + c.width / 2 + X * cos - Y * sin, y = y0 * h + c.height / 2 + X * sin + Y * cos; return [(x - (r - p) / 2) / w, (y - (s - q) / 2) / h, (x + (r - p) / 2) / w, (y + (s - q) / 2) / h]; };
  return c;
}

/** 한 장마다 readText 결과 하나씩. parts: 그림에서 장마다의 자리(비율) */
export async function readParts(blob, score, parts = []) {
  if (parts.length < 2) return [await readText(blob, score)];
  const url = URL.createObjectURL(blob), img = new Image(), out = [];
  try { img.src = url; await img.decode(); for (const p of parts) out.push(await readImage(cutPart(img, p), score)); return out; }
  finally { URL.revokeObjectURL(url); }
}

/**
 * {texts: 읽을 때마다 나온 전체 글자, cardLines: 카드 번호를 찾을 줄들, words: 낱말마다 {t, conf, box: 그림에서의 비율}}
 * score(text)가 2 이상이면 잘 읽은 것으로 보고 멈춘다. 아니면 크기와 방식을 바꿔 세 번까지 읽는다.
 */
export async function readText(blob, score = () => 2) {
  const url = URL.createObjectURL(blob), img = new Image();
  try { img.src = url; await img.decode(); return await readImage(img, score); } finally { URL.revokeObjectURL(url); }
}
async function readImage(img, score) {
  const w = await getWorker(); let best = null; const texts = [];
  // 4: 크기가 다른 글자가 섞인 한 단 문서, 6: 고른 글자 덩어리
  for (const [minW, mode] of [[1200, '4'], [1700, '4'], [1200, '6']]) {
    const page = enlarge(img, minW);
    await w.setParameters({ tessedit_pageseg_mode: mode });
    const { data } = await w.recognize(page, {}, { text: true, blocks: true }), s = score(data.text);
    texts.push(data.text);
    if (!best || s > best.s) best = { s, page, data };
    if (s >= 2) break;
  }
  let cardLines = [];
  // 카드 번호를 못 읽어도 금액은 살린다
  try { cardLines = await readCardLines(w, best.page, best.data.blocks); } catch (e) { console.error(e); }
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, k = W / best.page.width, home = img.home || (([a, b, c, d]) => [a / W, b / H, c / W, d / H]);
  const words = (best.data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))).map((x) => ({ t: x.text, conf: x.confidence, box: home([x.bbox.x0 * k, x.bbox.y0 * k, x.bbox.x1 * k, x.bbox.y1 * k]) }));
  return { texts, cardLines, words };
}
