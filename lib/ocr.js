// 폰 안에서만 도는 글자 인식. 필요한 파일은 모두 vendor/에 있다.
import Tesseract from '../vendor/tesseract.esm.min.js';
import { tailAfterMask, fourDigits } from './cardline.js';
import { toGray, toRGBA, slope } from './scan.js';
import { clean } from './clean.js';
import { bendOf, unbend } from './bend.js';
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
  let m = toGray(g.getImageData(0, 0, c.width, c.height)); c.bend = bendOf(m); if (c.bend) m = unbend(m, c.bend);
  c.big = clean(m);
  g.putImageData(new ImageData(toRGBA(m), m.w, m.h), 0, 0);
  return c;
}

/** 번져서 뭉친 글씨의 획을 가늘게 한다 */
function thin(c) {
  const d = c.getContext('2d'), { g, w, h } = toGray(d.getImageData(0, 0, c.width, c.height)); let a = Float32Array.from(g);
  for (const step of [1, w, 1, w]) { const b = a.slice(); for (let i = step; i < a.length - step; i++) b[i] = (a[i - step] + a[i] * 2 + a[i + step]) / 4; a = b; }
  d.putImageData(new ImageData(toRGBA({ g: Uint8ClampedArray.from(a, (v) => (v - 40) * 4 + 128), w, h }), w, h), 0, 0);
}
const SIZES = [[44], [60, 1], [60], [44, 1], [36], [52]];

/** 엔진이 별표까지 읽었을 때 그 뒤 숫자 네 개의 자리 */
function lastFour(l) {
  const sy = l.words.flatMap((w) => w.symbols || []), at = sy.map((s) => s.text[0]).join('').search(/(?<=[*x•+#]{2})\d{4}(?!\d)/i);
  // 'Card/PAN seq.: 1234 00'처럼 별표 없이 네 자리만 찍는 양식
  const pan = at < 0 && /\bpan\b/i.test(l.text) && l.words.find((w) => /^\d{4}$/.test(w.text)); if (at < 0 && !pan) return null;
  const b = pan ? [pan.bbox] : sy.slice(at, at + 4).map((s) => s.bbox), x = Math.min(...b.map((v) => v.x0)) - 1, y = Math.min(...b.map((v) => v.y0)) - 1;
  return { x, y, w: Math.max(...b.map((v) => v.x1)) - x + 1, h: Math.max(...b.map((v) => v.y1)) - y + 1 };
}

/** 카드 번호를 찾을 줄들. 별표로 가려진 번호는 숫자 부분만 따로 다시 읽는다. */
async function readCardLines(w, page, blocks) {
  const g = page.getContext('2d'), out = Object.assign([], { maybe: [] }); // maybe: 확실하지 않은 번호들
  for (const l of (blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))) {
    const raw = l.text.trim(), h = l.bbox.y1 - l.bbox.y0, pad = Math.round(h * 0.12);
    if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b.{0,8}\b20[2-3]\d\s*\W*$/i.test(raw) && !/[*•xX]{3}/.test(raw)) { out.push(raw); continue; } // 날짜로 끝나는 줄의 연도는 카드 번호가 아니다
    const x = Math.max(0, l.bbox.x0 - pad), y = Math.max(0, l.bbox.y0 - pad);
    const W = Math.min(page.width, l.bbox.x1 + h) - x, H = Math.min(page.height, l.bbox.y1 + pad) - y;
    const t = W < 20 || H < 8 || H > 300 ? null : tailAfterMask(toGray(g.getImageData(x, y, W, H)));
    const spot = t ? { x: x + t.x0, y: y + t.y0, w: t.x1 - t.x0 + 1, h: t.y1 - t.y0 + 1 } : lastFour(l);
    if (!spot) { out.push(raw); continue; }
    const tw = spot.w, th = spot.h, seen = []; let four = '';
    await w.setParameters({ tessedit_pageseg_mode: '7' });
    // 크기를 바꿔 가며 읽어 두 번 같게 나온 번호만 믿는다
    for (const [tall, slim] of SIZES) {
      const z = document.createElement('canvas'), d = z.getContext('2d'); z.width = Math.round(tw * tall / th) + 60; z.height = tall + 60;
      d.fillStyle = '#fff'; d.fillRect(0, 0, z.width, z.height); d.imageSmoothingQuality = 'high';
      d.drawImage(page, spot.x, spot.y, tw, th, 30, 30, z.width - 60, tall);
      if (slim) thin(z);
      const v = fourDigits((await w.recognize(z)).data.text);
      if (v && seen.includes(v)) { four = v; break; }
      if (v) seen.push(v);
    }
    if (!four) out.maybe.push(...seen, ...(raw.match(/\d{4}(?!\d)/g) || []));
    // 못 읽었으면 틀린 번호 대신 비워 둔다
    out.push(raw.replace(/\d/g, ' ') + (four ? ` ****${four}` : ''));
  }
  return out;
}

/** 로고 그림 아래에 작게 적힌 이름은 본문과 같이 읽으면 자주 빠진다. 주소나 날짜 줄보다 위쪽만 키워서 다시 읽는다 */
async function readHead(w, page, blocks) {
  if (!page.big.some((b) => b.y1 < page.height * 0.4 && b.y0 > 2 && b.x0 > page.width * 0.1 && b.x1 < page.width * 0.9)) return '';
  const first = (blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).filter((l) => (l.text.match(/\d/g) || []).length >= 3 && l.confidence > 50).map((l) => l.bbox.y0).sort((a, b) => a - b)[0];
  const y1 = Math.min(first ?? page.height * 0.35, page.height * 0.45); if (y1 < 40) return '';
  // 줄마다 따로, 글자 크기를 맞춰서 읽는다
  const m = toGray(page.getContext('2d').getImageData(0, 0, page.width, Math.round(y1))), rows = [], out = [];
  for (let y = 0, on = null; y <= m.h; y++) {
    let x0 = m.w, x1 = -1; if (y < m.h) for (let x = 0; x < m.w; x++) if (m.g[y * m.w + x] < 140) { if (x < x0) x0 = x; x1 = x; }
    if (x1 >= 0) { if (on) { on.x0 = Math.min(on.x0, x0); on.x1 = Math.max(on.x1, x1); on.y1 = y; } else on = { x0, x1, y0: y, y1: y }; } else if (on) { if (on.y1 - on.y0 >= 9 && on.x1 - on.x0 > (on.y1 - on.y0) * 1.3) rows.push(on); on = null; }
  }
  await w.setParameters({ tessedit_pageseg_mode: '7' });
  for (const r of rows.slice(0, 5)) {
    let top = null; const rw = r.x1 - r.x0 + 1, rh = r.y1 - r.y0 + 1;
    for (const [tall, slim] of [[48], [48, 1], [34], [64, 1]]) {
      const z = document.createElement('canvas'), d = z.getContext('2d'); z.width = Math.round(rw * tall / rh) + 60; z.height = tall + 60;
      d.fillStyle = '#fff'; d.fillRect(0, 0, z.width, z.height); d.imageSmoothingQuality = 'high'; d.drawImage(page, r.x0, r.y0, rw, rh, 30, 30, z.width - 60, tall); if (slim) thin(z);
      const { data } = await w.recognize(z), t = data.text.trim();
      if ((t.match(/[a-z]/gi) || []).length >= 3 && (!top || data.confidence > top.c)) top = { t, c: data.confidence };
      if (top?.c >= 88) break;
    }
    if (top?.c >= (out.length ? 80 : 60)) out.push(top.t); // 둘째 줄은 더 또렷할 때만
  }
  return out.join('\n');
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
export async function readParts(blob, score, parts = [], quick = false) {
  if (parts.length < 2) return [await readText(blob, score, quick)];
  const url = URL.createObjectURL(blob), img = new Image(), out = [];
  try { img.src = url; await img.decode(); for (const p of parts) out.push(await readImage(cutPart(img, p), score, quick)); return out; }
  finally { URL.revokeObjectURL(url); }
}

/**
 * {texts: 읽을 때마다 나온 전체 글자, cardLines: 카드 번호를 찾을 줄들, maybe: 확실하지 않은 카드 번호들, head: 로고 아래의 이름, words: 낱말마다 {t, conf, box: 그림에서의 비율}}
 * quick: 글자가 어디 있는지만 알면 될 때. 한 번만 읽는다
 * score(text)가 2 이상이면 잘 읽은 것으로 보고 멈춘다. 아니면 크기와 방식을 바꿔 세 번까지 읽는다.
 */
export async function readText(blob, score = () => 2, quick = false) {
  const url = URL.createObjectURL(blob), img = new Image();
  try { img.src = url; await img.decode(); return await readImage(img, score, quick); } finally { URL.revokeObjectURL(url); }
}
/** 읽은 글자에서 바닥 무늬를 글자로 잘못 읽은 줄을 뺀다. 가게 이름은 맨 위에서 찾으므로 첫머리는 더 엄하게 본다 */
function plain(data) {
  const ls = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)); if (!ls.length) return data.text;
  const top = ls.findIndex((l) => l.confidence >= 70 && (l.text.match(/[a-z0-9]/gi) || []).length >= 4);
  return ls.filter((l, i) => l.confidence >= (i < top ? 55 : 0)).map((l) => l.text.trimEnd()).join('\n');
}
async function readImage(img, score, quick) {
  const w = await getWorker(); let best = null; const texts = [];
  // 4: 크기가 다른 글자가 섞인 한 단 문서, 6: 고른 글자 덩어리
  for (const [minW, mode, slim] of [[1200, '4'], [1200, '6', 1], [1700, '4', 1], [1700, '4'], [1200, '6']]) { // slim: 뭉친 글씨는 획을 가늘게 해서
    const page = enlarge(img, minW); if (slim) thin(page);
    await w.setParameters({ tessedit_pageseg_mode: mode });
    const { data } = await w.recognize(page, {}, { text: true, blocks: true }), text = plain(data), s = score(text);
    texts.push(text);
    if (!best || s > best.s) best = { s, page, data };
    if (s >= 2 || quick) break;
  }
  let cardLines = [], head = ''; const skip = quick && best.s < 2; // 어차피 다시 읽는다
  // 카드 번호를 못 읽어도 금액은 살린다
  if (!skip) try { cardLines = await readCardLines(w, best.page, best.data.blocks); } catch (e) { console.error(e); }
  if (!skip) try { head = await readHead(w, best.page, best.data.blocks); } catch (e) { console.error(e); }
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, k = W / best.page.width, home = img.home || (([a, b, c, d]) => [a / W, b / H, c / W, d / H]);
  const up = (b) => (best.page.bend ? best.page.bend((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2) : 0); // 펴기 전의 자리로
  const words = (best.data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))).map((x) => ({ t: x.text, conf: x.confidence, box: home([x.bbox.x0 * k, (x.bbox.y0 + up(x.bbox)) * k, x.bbox.x1 * k, (x.bbox.y1 + up(x.bbox)) * k]) }));
  return { texts, cardLines, maybe: cardLines.maybe || [], words, head };
}
