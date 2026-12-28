// 영수증 스캔: 모서리 찾기 → 펴기 → 흑백. 이미지는 {data(RGBA), width, height}.
export function toGray({ data, width, height }) {
  const g = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  return { g, w: width, h: height };
}

function shrink({ g, w, h }, max) {
  const s = Math.max(1, Math.max(w, h) / max);
  const W = Math.round(w / s), H = Math.round(h / s), out = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor(x * s), x1 = Math.min(w, Math.max(x0 + 1, Math.floor((x + 1) * s)));
    const y0 = Math.floor(y * s), y1 = Math.min(h, Math.max(y0 + 1, Math.floor((y + 1) * s)));
    let sum = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += g[yy * w + xx];
    out[y * W + x] = sum / ((x1 - x0) * (y1 - y0));
  }
  return { g: out, w: W, h: H, s };
}

// 주변 최댓값(dilate)/최솟값(erode): 글자를 지워 종이를 한 덩어리로 만든다
function morph(g, w, h, r, pick) {
  const pass = (src, n, m, at) => {
    const out = new Uint8ClampedArray(src.length);
    for (let a = 0; a < n; a++) for (let b = 0; b < m; b++) {
      let v = src[at(a, b)];
      for (let k = Math.max(0, b - r); k <= Math.min(m - 1, b + r); k++) v = pick(v, src[at(a, k)]);
      out[at(a, b)] = v;
    }
    return out;
  };
  return pass(pass(g, h, w, (y, x) => y * w + x), w, h, (x, y) => y * w + x);
}

function otsu(g) {
  const hist = new Float64Array(256);
  for (const v of g) hist[v]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wb = 0, sb = 0, best = 0, t = 127, gap = 0;
  for (let i = 0; i < 256; i++) {
    wb += hist[i]; sb += i * hist[i];
    const wf = g.length - wb;
    if (!wb || !wf) continue;
    const d = (sum - sb) / wf - sb / wb, v = wb * wf * d * d;
    if (v > best) { best = v; t = i; gap = d; }
  }
  return { t, gap };
}

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
function hull(pts) {
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (ps) => {
    const out = [];
    for (const p of ps) { while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop(); out.push(p); }
    out.pop(); return out;
  };
  return [...half(pts), ...half(pts.reverse())];
}
export const quadArea = (q) => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p.x * n.y - n.x * p.y; }, 0)) / 2;

/** [왼위, 오른위, 오른아래, 왼아래] 순서로 정렬 */
export function orderCorners(q) {
  const cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
  const c = [...q].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  const i = c.reduce((m, p, k) => (p.x + p.y < c[m].x + c[m].y ? k : m), 0);
  return [...c.slice(i), ...c.slice(0, i)];
}

export const fullCorners = (w, h) => [{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }];

/** 밝은 종이 덩어리의 네 모서리. 확신이 없으면 사진 전체 + sure:false. */
export function detectCorners(img) {
  const fail = { corners: fullCorners(img.width, img.height), sure: false };
  const { g: small, w, h, s } = shrink(toGray(img), 360);
  const g = morph(morph(small, w, h, 5, Math.max), w, h, 5, Math.min);
  const { t, gap } = otsu(g);
  if (gap < 35) return fail;

  const label = new Int32Array(w * h), stack = [];
  let bestId = 0, bestN = 0, id = 0;
  for (let i = 0; i < g.length; i++) {
    if (g[i] <= t || label[i]) continue;
    label[i] = ++id; stack.push(i); let n = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % w; n++;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
        if (q >= 0 && q < g.length && g[q] > t && !label[q]) { label[q] = id; stack.push(q); }
    }
    if (n > bestN) { bestN = n; bestId = id; }
  }
  if (bestN < w * h * 0.06) return fail;

  const pts = [];
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (label[y * w + x] === bestId) { if (a < 0) a = x; b = x; }
    if (a >= 0) pts.push({ x: a, y }, { x: b, y });
  }
  const H = hull(pts);
  while (H.length > 24) {
    let k = 0, m = Infinity;
    H.forEach((p, i) => { const v = Math.abs(cross(H.at(i - 1), p, H[(i + 1) % H.length])); if (v < m) { m = v; k = i; } });
    H.splice(k, 1);
  }
  if (H.length < 4) return fail;
  let quad = null, area = 0;
  for (let a = 0; a < H.length; a++) for (let b = a + 1; b < H.length; b++)
    for (let c = b + 1; c < H.length; c++) for (let d = c + 1; d < H.length; d++) {
      const q = [H[a], H[b], H[c], H[d]], v = quadArea(q);
      if (v > area) { area = v; quad = q; }
    }
  const fill = bestN / area;
  if (!quad || fill < 0.85 || fill > 1.2 || area > w * h * 0.97) return fail;
  const corners = orderCorners(quad).map((p) => ({
    x: Math.min(img.width - 1, Math.round((p.x + 0.5) * s)), y: Math.min(img.height - 1, Math.round((p.y + 0.5) * s)) }));
  return { corners, sure: true };
}

// 결과 사각형(0..1) → 원본 좌표 투영 변환
function homography([p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, sy = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, h = (dx1 * sy - sx * dy1) / det;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
}

/** 네 모서리를 반듯한 직사각형으로 편 회색 이미지 {g,w,h} */
export function warp(img, corners, maxSide = 2200) {
  const src = toGray(img), d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const [p0, p1, p2, p3] = corners;
  let w = Math.max(d(p0, p1), d(p3, p2)), h = Math.max(d(p0, p3), d(p1, p2));
  const k = Math.min(1, maxSide / Math.max(w, h));
  w = Math.max(8, Math.round(w * k)); h = Math.max(8, Math.round(h * k));
  const m = homography(corners), out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x + 0.5) / w, v = (y + 0.5) / h, z = m[6] * u + m[7] * v + 1;
    const X = Math.min(src.w - 1.001, Math.max(0, (m[0] * u + m[1] * v + m[2]) / z));
    const Y = Math.min(src.h - 1.001, Math.max(0, (m[3] * u + m[4] * v + m[5]) / z));
    const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, i = y0 * src.w + x0;
    out[y * w + x] = (src.g[i] * (1 - fx) + src.g[i + 1] * fx) * (1 - fy) + (src.g[i + src.w] * (1 - fx) + src.g[i + src.w + 1] * fx) * fy;
  }
  return { g: out, w, h };
}

/** 그림자를 지운 흑백: 주변 평균 대비 밝기로 판단 */
export function toBlackWhite({ g, w, h }) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  const r = Math.max(8, Math.round(w / 24)), out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    const mean = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    out[y * w + x] = ((g[y * w + x] / (mean || 1) - 0.62) / 0.26) * 255;
  }
  return { g: out, w, h };
}

export function toRGBA({ g, w, h }) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < g.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g[i]; d[i * 4 + 3] = 255; }
  return d;
}
