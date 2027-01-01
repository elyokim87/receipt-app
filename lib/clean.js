// 글자를 읽기 전에 방해되는 것을 지운다. 점선, 큰 로고, 그림자 자국이 글자와 붙으면
// 인식 엔진이 그 둘레를 통째로 그림으로 보고 건너뛰기 때문이다. 저장된 그림은 그대로 둔다.

/** 이어진 검은 덩어리들 {x0,x1,y0,y1,n,at: 시작점} */
export function marks({ g, w, h }, dark) {
  const id = new Int32Array(w * h), out = [], st = new Int32Array(w * h);
  for (let i = 0; i < g.length; i++) {
    if (id[i] || g[i] > dark) continue;
    const b = { x0: w, x1: 0, y0: h, y1: 0, n: 0, id: out.length + 1 }; let top = 0; st[top++] = i; id[i] = b.id;
    while (top) {
      const p = st[--top], x = p % w, y = (p / w) | 0; b.n++;
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) { const q = Y * w + X; if (!id[q] && g[q] <= dark) { id[q] = b.id; st[top++] = q; } }
    }
    out.push(b);
  }
  return { id, out };
}

/** 바깥 끝에 닿아 있고 여백 안에만 있는 얼룩을 지운다. paper(x, y): 확실히 종이 안쪽인가 */
export function specks(img, paper) {
  const { w, h } = img, { id, out } = marks(img, 200), gone = new Uint8Array(out.length + 1), m = w * 0.05;
  for (const b of out) {
    const edge = b.x0 < 4 || b.y0 < 4 || b.x1 > w - 5 || b.y1 > h - 5, thin = b.x1 < m || b.x0 > w - m || b.y1 < m || b.y0 > h - m;
    if (edge && thin && !paper((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)) gone[b.id] = 1;
  }
  erase(img, id, out, gone);
}

const W = (b) => b.x1 - b.x0 + 1, H = (b) => b.y1 - b.y0 + 1;

/** 고른 덩어리를 흐린 테두리까지 지운다. 남길 글자는 건드리지 않는다 */
function erase({ g, w, h }, id, out, gone) {
  for (const b of out) if (gone[b.id]) for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (id[y * w + x] === b.id)
    for (let Y = Math.max(0, y - 2); Y <= Math.min(h - 1, y + 2); Y++) for (let X = Math.max(0, x - 2); X <= Math.min(w - 1, x + 2); X++) { const q = Y * w + X; if (!id[q] || gone[id[q]]) g[q] = 255; }
}

/** 구겨진 종이의 주름 자국을 지운다. 글자는 속까지 까맣고 주름은 대부분 회색이다 */
export function creases(img) {
  const { g } = img, { id, out } = marks(img, 200), dark = new Uint32Array(out.length + 1), gone = new Uint8Array(out.length + 1);
  for (let i = 0; i < g.length; i++) if (id[i] && g[i] < 90) dark[id[i]]++;
  for (const b of out) if (dark[b.id] < b.n * 0.35) gone[b.id] = 1;
  erase(img, id, out, gone);
}

/** 점선을 지운다: 납작한 조각이 비슷한 높이로 여럿 이어진 것. 글자가 점선에 붙어 있으면 그 자리만 잘라 떼어 낸다 */
function dashes(img) {
  const { g, w } = img, { id, out } = marks(img, 150), gone = new Uint8Array(out.length + 1), mid = (b) => (b.y0 + b.y1) / 2;
  const flat = out.filter((b) => H(b) <= w * 0.013 && W(b) >= H(b) * 1.25 && W(b) >= w * 0.004 && W(b) <= w * 0.06).sort((a, b) => a.x0 - b.x0), rows = [];
  for (const b of flat) {
    const r = rows.find((c) => { const p = c.at(-1); return b.x0 - p.x1 > 0 && b.x0 - p.x1 < w * 0.03 && Math.abs(mid(p) - mid(b)) < w * 0.005; });
    if (r) r.push(b); else rows.push([b]);
  }
  for (const r of rows) {
    if (r.length < 8) continue;
    for (const b of r) gone[b.id] = 1;
    const a = r[0], z = r.at(-1), t = (mid(z) - mid(a)) / (z.x1 - a.x0), tall = r.map(H).sort((p, q) => p - q)[r.length >> 1] / 2 + 1, at = (x) => mid(a) + (x - a.x0) * t;
    // 옆 글자들까지 한 덩어리로 이어 붙인 자리
    for (const b of out) if (!gone[b.id] && W(b) > w * 0.06 && H(b) < w * 0.12 && b.y0 < at(b.x0) && b.y1 > at(b.x0) - tall * 2)
      for (let x = b.x0; x <= b.x1; x++) for (let y = Math.max(b.y0, Math.round(at(x) - tall)); y <= Math.min(b.y1, Math.round(at(x) + tall)); y++) if (id[y * w + x] === b.id) g[y * w + x] = 255;
  }
  erase(img, id, out, gone);
}

/** 그림 {g,w,h}에서 점선, 긴 줄, 큰 그림을 지운다. 지운 큰 덩어리들의 자리를 돌려준다 */
export function clean(img) {
  dashes(img);
  const { w } = img, { id, out } = marks(img, 150), gone = new Uint8Array(out.length + 1), big = [];
  for (const b of out) {
    const fill = b.n / (W(b) * H(b)), banner = fill > 0.5 && H(b) < w * 0.2 && W(b) > H(b) * 2; // 검은 띠 속의 흰 글씨는 남긴다
    if (H(b) > w * 0.17 && !banner) { gone[b.id] = 1; big.push(b); }
    else if (W(b) > w * 0.22 && (H(b) < w * 0.02 || (fill < 0.2 && W(b) > w * 0.35))) gone[b.id] = 1;
  }
  erase(img, id, out, gone);
  return big;
}
