// 폰 안에서만 도는 글자 인식. 필요한 파일은 모두 vendor/에 있다.
import Tesseract from '../vendor/tesseract.esm.min.js';
import { tailAfterMask, fourDigits } from './cardline.js';
import { toGray, toRGBA } from './scan.js';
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
  const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(Math.max(1, minW / w), Math.max(1, 4000 / h));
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
    const tw = t.x1 - t.x0 + 1, th = t.y1 - t.y0 + 1, z = document.createElement('canvas');
    z.width = Math.round(tw * 44 / th) + 60; z.height = 104;
    const d = z.getContext('2d'); d.fillStyle = '#fff'; d.fillRect(0, 0, z.width, z.height);
    d.drawImage(page, x + t.x0, y + t.y0, tw, th, 30, 30, z.width - 60, 44);
    await w.setParameters({ tessedit_pageseg_mode: '7' });
    const four = fourDigits((await w.recognize(z)).data.text);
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

/**
 * {texts: 읽을 때마다 나온 전체 글자, cardLines: 카드 번호를 찾을 줄들}
 * score(text)가 2 이상이면 잘 읽은 것으로 보고 멈춘다. 아니면 크기와 방식을 바꿔 세 번까지 읽는다.
 */
export async function readText(blob, score = () => 2) {
  const w = await getWorker(), url = URL.createObjectURL(blob), img = new Image();
  try {
    img.src = url; await img.decode();
    let best = null; const texts = [];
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
    return { texts, cardLines };
  } finally { URL.revokeObjectURL(url); }
}
