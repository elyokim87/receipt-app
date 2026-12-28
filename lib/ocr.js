// 폰 안에서만 도는 글자 인식. 필요한 파일은 모두 vendor/에 있다.
import Tesseract from '../vendor/tesseract.esm.min.js';
import { tailAfterMask, fourDigits } from './cardline.js';
import { toGray } from './scan.js';
const at = (f) => new URL('../vendor/' + f, import.meta.url).href;
let worker;

const getWorker = () => (worker ??= Tesseract.createWorker('eng', 1, {
  workerPath: at('worker.min.js'), corePath: at('tesseract-core-simd-lstm.wasm.js'),
  langPath: at('').replace(/\/$/, ''), workerBlobURL: false, gzip: true,
}).then(async (w) => {
  await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
  return w;
}).catch((e) => { worker = null; throw e; }));

/** {text: 전체 글자, cardLines: 카드 번호를 찾을 줄들(가려진 번호는 따로 다시 읽은 값)} */
export async function readText(blob) {
  const w = await getWorker();
  // 4: 크기가 다른 글자가 섞인 한 단 문서
  await w.setParameters({ tessedit_pageseg_mode: '4' });
  const { data } = await w.recognize(blob, {}, { text: true, blocks: true });
  const lines = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  const url = URL.createObjectURL(blob), img = new Image(), cardLines = [];
  try {
    img.src = url; await img.decode();
    for (const l of lines) {
      const raw = l.text.trim(), h = l.bbox.y1 - l.bbox.y0, pad = Math.round(h * 0.12);
      const x = Math.max(0, l.bbox.x0 - pad), y = Math.max(0, l.bbox.y0 - pad);
      const W = Math.min(img.naturalWidth, l.bbox.x1 + h) - x, H = Math.min(img.naturalHeight, l.bbox.y1 + pad) - y;
      if (W < 20 || H < 8 || H > 300) { cardLines.push(raw); continue; }
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, -x, -y);
      const t = tailAfterMask(toGray(g.getImageData(0, 0, W, H)));
      if (!t) { cardLines.push(raw); continue; }
      const k = 44 / (t.y1 - t.y0 + 1), z = document.createElement('canvas');
      z.width = Math.round((t.x1 - t.x0 + 1) * k) + 60; z.height = 104;
      const d = z.getContext('2d'); d.fillStyle = '#fff'; d.fillRect(0, 0, z.width, z.height);
      d.drawImage(c, t.x0, t.y0, t.x1 - t.x0 + 1, t.y1 - t.y0 + 1, 30, 30, z.width - 60, 44);
      await w.setParameters({ tessedit_pageseg_mode: '7' });
      const four = fourDigits((await w.recognize(z)).data.text);
      // 못 읽었으면 틀린 번호 대신 비워 둔다
      cardLines.push(raw.replace(/\d/g, ' ') + (four ? ` ****${four}` : ''));
    }
  } finally { URL.revokeObjectURL(url); }
  return { text: data.text, cardLines };
}
