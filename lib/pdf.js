// JPEG를 그대로 넣는 간단한 PDF. 글자는 미리 그림으로 그려 넣어 한글 글꼴이 필요 없다.
/** JPEG 크기와 색 채널 수 */
export function jpegInfo(b) {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m))
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], n: b[i + 9] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  throw new Error('사진을 읽을 수 없어요');
}

/** box 안에 비율을 지켜 가운데 위로 맞춘다 */
export function fit(w, h, box) {
  const k = Math.min(box.w / w, box.h / h);
  return { x: box.x + (box.w - w * k) / 2, y: box.y, w: w * k, h: h * k };
}

/** pages: (async) iterable of [{jpeg, x, y, w, h}], 단위 pt, 왼쪽 위 기준. 종이는 레터. */
export async function makePdf(pages, W = 612, H = 792) {
  const enc = new TextEncoder(), parts = [], at = []; let off = 0;
  const add = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(new Blob([b])); off += b.length; };
  const obj = (id, head, data) => { at[id] = off; add(`${id} 0 obj\n${head}\n`); if (data) { add('stream\n'); add(data); add('\nendstream\n'); } add('endobj\n'); };
  add('%PDF-1.4\n'); add(Uint8Array.of(37, 226, 227, 207, 211, 10));
  const kids = []; let id = 3;
  const n = (v) => v.toFixed(2);
  for await (const imgs of pages) {
    const names = []; let draw = '';
    for (const m of imgs) {
      const j = jpegInfo(m.jpeg);
      obj(id, `<</Type/XObject/Subtype/Image/Width ${j.w}/Height ${j.h}/ColorSpace/${j.n === 1 ? 'DeviceGray' : 'DeviceRGB'}/BitsPerComponent 8/Filter/DCTDecode/Length ${m.jpeg.length}>>`, m.jpeg);
      names.push(`/I${id} ${id} 0 R`);
      draw += `q ${n(m.w)} 0 0 ${n(m.h)} ${n(m.x)} ${n(H - m.y - m.h)} cm /I${id} Do Q\n`; id++;
    }
    const c = enc.encode(draw);
    obj(id, `<</Length ${c.length}>>`, c);
    obj(id + 1, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<<${names.join(' ')}>>>>/Contents ${id} 0 R>>`);
    kids.push(`${id + 1} 0 R`); id += 2;
  }
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, `<</Type/Pages/Count ${kids.length}/Kids[${kids.join(' ')}]>>`);
  const x = off;
  add(`xref\n0 ${id}\n0000000000 65535 f \n${Array.from({ length: id - 1 }, (_, i) => String(at[i + 1]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${id}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
