// 폴더의 영수증을 PDF 한 개 또는 이미지 여러 개로 만든다.
import { NO_SHOP } from './parse.js';
import * as db from './db.js';
import { makePdf, jpegInfo, fit } from './pdf.js';
import { safe, fileName } from './backup.js';

/** 기간 선택지: 전체, 연도, 월. value는 날짜의 앞부분 */
export function periods(receipts) {
  const months = [...new Set(receipts.map((r) => r.date.slice(0, 7)))].sort().reverse();
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  return [['', '전체 기간'], ...years.map((y) => [y, `${+y}년 전체`]), ...months.map((m) => [m, `${+m.slice(0, 4)}년 ${+m.slice(5)}월`])];
}
export const byDate = (a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;

/** 영수증 한 장에 이미지 파일 하나. 이름이 겹치면 번호를 붙인다. */
export async function imageFiles(receipts, onStep = () => {}) {
  const used = new Set(), out = [];
  for (const [i, r] of receipts.entries()) {
    onStep(i + 1);
    const img = await db.get('images', r.id); if (!img) throw new Error('사진을 찾을 수 없는 영수증이 있어요');
    const base = fileName(r); let name = base;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base} (${k})`;
    used.add(name.toLowerCase());
    out.push(new File([img.scan], `${name}.jpg`, { type: 'image/jpeg' }));
  }
  return out;
}

/** 한 쪽에 영수증 한 장: 위에는 날짜, 가게, 금액, 메모 */
export async function pdfFile(title, receipts, money, onStep = () => {}) {
  const M = 36, CW = 540, CH = 84;
  const blob = await makePdf((async function* () {
    for (const [i, r] of receipts.entries()) {
      onStep(i + 1);
      const img = await db.get('images', r.id); if (!img) throw new Error('사진을 찾을 수 없는 영수증이 있어요');
      const scan = new Uint8Array(img.scan), s = jpegInfo(scan);
      yield [{ jpeg: await caption(r, money, CW, CH), x: M, y: M, w: CW, h: CH },
        { jpeg: scan, ...fit(s.w, s.h, { x: M, y: M + CH + 10, w: CW, h: 792 - 2 * M - CH - 10 }) }];
    }
  })());
  return new File([blob], `${safe(title)}.pdf`, { type: 'application/pdf' });
}

function caption(r, money, w, h) {
  const c = document.createElement('canvas'), k = 3; c.width = w * k; c.height = h * k;
  const g = c.getContext('2d'); g.scale(k, k);
  const font = (n, b = '') => { g.font = `${b} ${n}px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif`; };
  const cut = (t, max) => { let a = [...t]; if (g.measureText(t).width <= max) return t; while (a.length && g.measureText(a.join('') + '…').width > max) a.pop(); return a.join('') + '…'; };
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#111';
  font(16, '700');
  const total = r.total === null ? '합계 –' : money(r.total), tw = g.measureText(total).width;
  g.fillText(total, w - tw, 18); g.fillText(cut(`${r.date}  ${r.merchant || NO_SHOP}`, w - tw - 20), 0, 18);
  font(12); g.fillStyle = '#444';
  g.fillText([['소계', r.subtotal], ['GST/HST', r.gst], ['PST', r.pst], ['팁', r.tip]].filter((x) => x[1] !== null).map(([n, v]) => `${n} ${money(v)}`).concat(r.card ? `카드 ${r.card}` : []).join('   '), 0, 39);
  font(13); g.fillStyle = '#111';
  g.fillText(cut(r.memo.replace(/\s+/g, ' ').trim(), w), 0, 61);
  g.fillStyle = '#999'; g.fillRect(0, h - 8, w, 0.7);
  return new Promise((ok, no) => c.toBlob((b) => (b ? b.arrayBuffer().then((x) => ok(new Uint8Array(x)), no) : no(new Error('PDF를 만들지 못했어요'))), 'image/jpeg', 0.9));
}
