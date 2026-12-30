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

/**
 * 휘거나 말린 종이는 옆선이 볼록해서 네 점을 곧게 이으면 글자가 잘린다.
 * 각 변을 바깥으로 밀어 종이 전체와 약간의 여백이 들어오게 한다.
 */
export function enclose(q, pts) {
  const len = (i) => Math.hypot(q[(i + 1) % 4].x - q[i].x, q[(i + 1) % 4].y - q[i].y);
  const lines = q.map((a, i) => {
    const b = q[(i + 1) % 4], L = len(i) || 1, nx = (b.y - a.y) / L, ny = -(b.x - a.x) / L; // 바깥쪽
    const across = (len((i + 1) % 4) + len((i + 3) % 4)) / 2;
    const bulge = Math.max(0, ...pts.map((p) => (p.x - a.x) * nx + (p.y - a.y) * ny));
    const d = Math.min(bulge, across * 0.08) + Math.min(across, L) * 0.012;
    return { x: a.x + nx * d, y: a.y + ny * d, dx: b.x - a.x, dy: b.y - a.y };
  });
  return q.map((p, i) => {
    const m = lines[(i + 3) % 4], n = lines[i], det = m.dx * n.dy - m.dy * n.dx;
    if (Math.abs(det) < 1e-6) return p;
    const t = ((n.x - m.x) * n.dy - (n.y - m.y) * n.dx) / det;
    return { x: m.x + m.dx * t, y: m.y + m.dy * t };
  });
}

/** 밝기 t보다 밝은 가장 큰 덩어리와 그것을 감싸는 사각형. 종이 모양이 아니면 null */
function blob(g, w, h, t) {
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
  if (bestN < w * h * 0.02) return null;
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
  if (H.length < 4) return null;
  let quad = null, area = 0;
  for (let a = 0; a < H.length; a++) for (let b = a + 1; b < H.length; b++)
    for (let c = b + 1; c < H.length; c++) for (let d = c + 1; d < H.length; d++) {
      const q = [H[a], H[b], H[c], H[d]], v = quadArea(q);
      if (v > area) { area = v; quad = q; }
    }
  const fill = bestN / area;
  if (!quad || fill < 0.85 || fill > 1.2 || area > w * h * 0.97) return null;
  return { quad: orderCorners(quad), H, area, has: (x, y) => label[y * w + x] === bestId };
}

/**
 * 네 변이 정말 종이 끝인지 본다. 종이 끝은 밝기가 갑자기 바뀌고, 그늘은 서서히 바뀐다.
 * 변마다 {ok: 또렷한 비율, touch: 사진 끝에 닿았나}
 */
function edges(g, w, h, { quad, has }) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h, at = (x, y) => g[Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))];
  return quad.map((a, i) => {
    const b = quad[(i + 1) % 4], L = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (b.y - a.y) / L, ny = -(b.x - a.x) / L, far = Math.round(Math.max(w, h) * 0.08);
    let ok = 0, touch = 0, n = 0;
    for (let k = 0.08; k < 0.93; k += 0.04) {
      const X = a.x + (b.x - a.x) * k, Y = a.y + (b.y - a.y) * k; let e = null;
      for (let d = far; d >= -far; d--) { const x = Math.round(X + nx * d), y = Math.round(Y + ny * d); if (inside(x, y) && has(x, y)) { e = d; break; } }
      n++; if (e === null) continue;
      const v = (d) => at(X + nx * (e + d), Y + ny * (e + d));
      if (!inside(Math.round(X + nx * (e + 3)), Math.round(Y + ny * (e + 3)))) { touch++; continue; }
      const step = Math.abs(v(-2) - v(3));
      if (step >= 8 && step >= 1.6 * Math.max(Math.abs(v(-2) - v(-7)), Math.abs(v(3) - v(8)))) ok++;
    }
    return { ok: ok / Math.max(1, n - touch), touch: touch > n / 2 };
  });
}

/**
 * 종이의 네 모서리. 여러 밝기로 나눠 보고 네 변이 가장 또렷한 것을 고른다.
 * 확신이 없으면 사진 전체 + sure:false. cut: 영수증이 사진 밖으로 이어짐
 */
export function detectCorners(img) {
  const found = findPaper(img);
  // 화면 캡처는 이미 반듯하다. 안에서 흰 종이를 찾은 게 아니면 자르지 않는다
  if (isScreen(img) && !(found.sure && middle(warp(img, found.corners, 200, 700).g) > 140 && (quadArea(found.corners) > img.width * img.height * 0.4 || bare(img, found.corners)))) return { corners: fullCorners(img.width, img.height), sure: true, cut: false };
  return found;
}
function findPaper(img) {
  const { g: small, w, h, s } = shrink(toGray(img), 360);
  const g = morph(morph(small, w, h, 5, Math.max), w, h, 5, Math.min);
  let best = null, part = null;
  for (const t of [otsu(g).t, ...Array.from({ length: 23 }, (_, i) => 70 + i * 8)]) {
    const b = blob(g, w, h, t); if (!b) continue;
    const e = edges(g, w, h, b), real = e.filter((x) => !x.touch);
    const soft = e.map((x, i) => (!x.touch && x.ok < 0.55 ? i : -1)).filter((i) => i >= 0);
    if (soft.length === 1 && real.length === 4 && (!part || b.area > part.area)) part = { ...b, soft: soft[0] };
    if (real.length < 2 || soft.length) continue;
    const score = real.reduce((n, x) => n + x.ok, 0) / real.length - (4 - real.length) * 0.1 + b.area / (w * h) * 0.2;
    if (!best || score > best.score) best = { ...b, score, cut: real.length < 4 };
  }
  // 세 변은 또렷한데 한쪽이 그늘에 묻혔으면 그쪽은 사진 끝까지 남긴다
  if (!best && part) {
    const q = part.quad, i = part.soft, j = (i + 1) % 4;
    const reach = (p, from) => { const dx = p.x - from.x, dy = p.y - from.y, to = (v, d, m) => (d > 0 ? (m - v) / d : d < 0 ? -v / d : Infinity), k = Math.max(0, Math.min(to(p.x, dx, w - 1), to(p.y, dy, h - 1))); return { x: p.x + dx * k, y: p.y + dy * k }; };
    const quad = q.map((p, k) => (k === i ? reach(p, q[(i + 3) % 4]) : k === j ? reach(p, q[(j + 1) % 4]) : p));
    best = { quad, H: part.H, cut: false };
  }
  if (!best) return { corners: fullCorners(img.width, img.height), sure: false, cut: false };
  const corners = enclose(best.quad, best.H).map((p) => ({
    x: Math.max(0, Math.min(img.width - 1, Math.round((p.x + 0.5) * s))), y: Math.max(0, Math.min(img.height - 1, Math.round((p.y + 0.5) * s))) }));
  return { corners, sure: true, cut: best.cut };
}

/** 어두운 화면 캡처인가. 카메라 사진과 달리 바탕이 티 하나 없이 고르다. 밝은 화면은 흰 탁자 사진과 헷갈릴 수 있어 사진처럼 다룬다. */
export function isScreen({ data, width: w, height: h }) {
  const at = (x, y) => { const j = (y * w + x) * 4; return (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8; }, hist = new Uint32Array(256);
  let flat = 0, n = 0;
  for (let y = 0; y < h - 4; y += 4) for (let x = 0; x < w - 4; x += 4) { const v = at(x, y); n++; hist[v]++; if (v === at(x + 1, y) && v === at(x, y + 1) && v === at(x + 4, y) && v === at(x, y + 4)) flat++; }
  const { v, share } = ground(hist, n);
  return v < 110 && flat / n > 0.7 && share > 0.45;
}
/** 찾은 종이 바깥에 글자가 없는가. 화면 캡처 속의 상품 사진이면 바깥에 글자가 있다 */
function bare({ data, width: w, height: h }, q) {
  const pad = w * 0.02, x0 = Math.min(...q.map((p) => p.x)) - pad, x1 = Math.max(...q.map((p) => p.x)) + pad, y0 = Math.min(...q.map((p) => p.y)) - pad, y1 = Math.max(...q.map((p) => p.y)) + pad;
  let n = 0, lit = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (x < x0 || x > x1 || y < y0 || y > y1) { n++; if (data[(y * w + x) * 4 + 1] > 170) lit++; }
  return lit < n * 0.002;
}
/** 가장 넓은 바탕의 밝기와 차지하는 비율 */
function ground(hist, n) { let v = 0, m = 0; for (let i = 0; i < 256; i++) { const s = hist[i] + (hist[i - 1] || 0) + (hist[i + 1] || 0); if (s > m) { m = s; v = i; } } return { v, share: m / n }; }
const middle = (g) => { const hist = new Uint32Array(256); for (const v of g) hist[v]++; let k = g.length / 2, v = 0; while ((k -= hist[v]) > 0) v++; return v; };

/** 잘라낸 안쪽이 어두운 화면인가. 새까만 바닥에 놓인 영수증은 아니다 */
export const isDarkShot = (img, corners) => isScreen(img) && middle(warp(img, corners, 200, 700).g) < 110;

/** 글자 획보다 넓은 흰 덩어리만 남긴다. 줄마다 이어진 길이를 세어 빠르게 */
function solid(g, w, h, r) {
  const need = 2 * r + 1; let m = new Uint8Array(w * h);
  const run = (src, ok, n, len, at) => { const o = new Uint8Array(w * h); for (let a = 0; a < n; a++) for (let b = 0, s = 0; b <= len; b++) if (b === len || !ok(src[at(a, b)])) { if (b - s >= need) for (let k = s; k < b; k++) o[at(a, k)] = 1; s = b + 1; } return o; };
  const X = (y, x) => y * w + x, Y = (x, y) => y * w + x;
  m = run(g, (v) => v > 215, h, w, X); m = run(m, (v) => v, w, h, Y); return run(m, (v) => v, h, w, X);
}

/** 어두운 화면은 뒤집고 살짝만 손본다. 상품 사진 같은 흰 상자는 뒤집지 않는다. */
function softScreen({ g, w, h }) {
  const hist = new Uint32Array(256); for (const v of g) hist[v]++;
  const bg = ground(hist, g.length).v, keep = new Uint8Array(w * h);
  const r = Math.max(4, Math.round(w / 110)), m = solid(g, w, h, r), seen = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) if (m[i] && !seen[i]) {
    const q = [i]; seen[i] = 1; let x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (q.length) { const j = q.pop(), x = j % w, y = (j / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (const k of [x && j - 1, x < w - 1 && j + 1, j - w, j + w]) if (k > 0 && k < m.length && m[k] && !seen[k]) { seen[k] = 1; q.push(k); } }
    for (let y = y0; y <= y1; y++) keep.fill(1, y * w + x0, y * w + x1 + 1);
  }
  const hi = 255 - bg - 8, out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) out[i] = (((!keep[i] ? 255 - g[i] : g[i]) - 40) / (hi - 40)) * 255;
  return { g: out, w, h };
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
export function warp(img, corners, maxW = 1500, maxH = 5000) {
  const src = toGray(img), d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const [p0, p1, p2, p3] = corners;
  let w = Math.max(d(p0, p1), d(p3, p2)), h = Math.max(d(p0, p3), d(p1, p2));
  // 긴 영수증도 글자가 작아지지 않게 폭을 기준으로 줄인다
  // 작게 찍혔으면 흑백으로 만들기 전에 키워야 0이 6처럼 뭉치지 않는다
  const short = Math.min(w, h), k = Math.min(short < 1200 ? Math.min(3, 1200 / short) : 1, maxW / short, maxH / Math.max(w, h));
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

/** 칸마다 종이 밝기(밝은 쪽 15%)를 재고 부드럽게 이은 배경 */
function paper({ g, w, h }) {
  const c = Math.max(12, Math.round(w / 28)), W = Math.ceil(w / c), H = Math.ceil(h / c), raw = new Float32Array(W * H), hist = new Uint32Array(256);
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
    hist.fill(0); let n = 0;
    for (let y = Y * c; y < Math.min(h, (Y + 1) * c); y++) for (let x = X * c; x < Math.min(w, (X + 1) * c); x++) { hist[g[y * w + x]]++; n++; }
    let v = 255; for (let k = n * 0.15; v > 0 && (k -= hist[v]) > 0;) v--;
    raw[Y * W + X] = v;
  }
  const sm = raw.map((_, i) => { let a = 0, n = 0; const X = i % W, Y = (i / W) | 0; for (let y = Math.max(0, Y - 1); y <= Math.min(H - 1, Y + 1); y++) for (let x = Math.max(0, X - 1); x <= Math.min(W - 1, X + 1); x++) { a += raw[y * W + x]; n++; } return a / n; });
  return (x, y) => {
    const u = Math.min(W - 1, Math.max(0, x / c - 0.5)), v = Math.min(H - 1, Math.max(0, y / c - 0.5)), x0 = u | 0, y0 = v | 0, x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1), a = u - x0, b = v - y0;
    return (sm[y0 * W + x0] * (1 - a) + sm[y0 * W + x1] * a) * (1 - b) + (sm[y1 * W + x0] * (1 - a) + sm[y1 * W + x1] * a) * b;
  };
}

/** 그림자를 지운 흑백. 글자가 연하면 그만큼 진하게 만들어 획이 끊기지 않게 한다. */
export function toBlackWhite(img) {
  const { g, w, h } = img, bg = paper(img), out = new Uint8ClampedArray(w * h), ratio = new Uint8ClampedArray(w * h), hist = new Uint32Array(256);
  const mx = Math.round(w * 0.04), my = Math.round(h * 0.02); let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = ratio[y * w + x] = (g[y * w + x] / Math.max(1, bg(x, y))) * 200;
    if (x >= mx && x < w - mx && y >= my && y < h - my) { hist[v]++; n++; }
  }
  let lo = 0; for (let k = n * 0.03; lo < 255 && (k -= hist[lo]) > 0;) lo++;
  lo = Math.min(165, Math.max(70, lo)); const hi = lo + (190 - lo) * 0.8;
  for (let i = 0; i < out.length; i++) out[i] = ((ratio[i] - lo) / (hi - lo)) * 255;
  return { g: clearEdges(out, w, h), w, h };
}

/**
 * 여백에 같이 찍힌 바닥을 지운다. 가장자리에서 이어진 검은 부분의 깊이를 이웃 줄과 비교해
 * 바닥만큼만 지우므로, 종이 끝에 닿은 글자는 남는다.
 */
function clearEdges(g, w, h) {
  const side = (n, m, at) => {
    const depth = new Uint16Array(n), r = Math.max(6, Math.round(w * 0.05)), max = Math.round(m * 0.15);
    for (let a = 0; a < n; a++) { let d = 0, gap = 0; for (let b = 0; b < max && gap < 3; b++) { if (g[at(a, b)] < 150) { d = b + 1; gap = 0; } else gap++; } depth[a] = d; }
    for (let a = 0; a < n; a++) {
      const near = Array.from(depth.subarray(Math.max(0, a - r), a + r + 1)).sort((x, y) => x - y), base = near[Math.floor(near.length * 0.35)];
      if (!base) continue;
      for (let b = 0; b < Math.min(depth[a], base + 2); b++) g[at(a, b)] = 255;
    }
  };
  // 모서리 귀퉁이에서 바닥과 이어져 있던 조각은 통째로 지운다
  const box = Math.round(w * 0.1), seen = new Uint8Array(w * h), list = [];
  const corner = (x, y) => (x < box || x >= w - box) && (y < box || y >= h - box);
  const add = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h || !corner(x, y)) return; const i = y * w + x; if (!seen[i] && g[i] < 150) { seen[i] = 1; list.push(i); } };
  for (const y of [0, h - 1]) for (let x = 0; x < w; x++) add(x, y);
  for (const x of [0, w - 1]) for (let y = 0; y < h; y++) add(x, y);
  for (let k = 0; k < list.length; k++) { const x = list[k] % w, y = (list[k] / w) | 0; add(x - 1, y); add(x + 1, y); add(x, y - 1); add(x, y + 1); }
  side(h, w, (y, x) => y * w + x); side(h, w, (y, x) => y * w + w - 1 - x);
  side(w, h, (x, y) => y * w + x); side(w, h, (x, y) => (h - 1 - y) * w + x);
  for (const i of list) for (const j of [i, i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < g.length) g[j] = 255;
  return g;
}

/**
 * 종이에 연하게 깔린 상표 무늬만 검게 남긴 그림. 본문처럼 진한 글자는 둘레까지 지우고,
 * 끊긴 가는 획이 이어지게 살짝 번지게 한다.
 */
export function faintMarks(img, corners) {
  const { g, w, h } = warp(img, corners, 900, 3000), k = 30, W = Math.ceil(w / k), bg = new Uint8Array(W * Math.ceil(h / k)), dark = new Uint8Array(w * h);
  const at = (x, y) => ((y / k) | 0) * W + ((x / k) | 0);
  let out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = at(x, y); if (g[y * w + x] > bg[i]) bg[i] = g[y * w + x]; }
  const ratio = (x, y) => g[y * w + x] / Math.max(1, bg[at(x, y)]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ratio(x, y) < 0.35)
    for (let Y = Math.max(0, y - 2); Y <= Math.min(h - 1, y + 2); Y++) dark.fill(1, Y * w + Math.max(0, x - 2), Y * w + Math.min(w, x + 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = dark[y * w + x] || ratio(x, y) > 0.93 ? 255 : 0;
  for (const step of [1, w, 1, w]) {
    const b = new Uint8ClampedArray(out);
    for (let i = 2 * step; i < out.length - 2 * step; i++) b[i] = (out[i - 2 * step] + out[i - step] + out[i] + out[i + step] + out[i + 2 * step]) / 5;
    out = b;
  }
  return { g: out, w, h };
}

/** 글줄의 기울기(오른쪽으로 갈 때 내려가는 비율). 줄이 가장 또렷이 갈라지는 각도를 찾는다. */
export function slope({ g, w, h }) {
  const s = Math.max(1, Math.round(w / 400)), W = Math.floor(w / s), H = Math.floor(h / s), pts = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (g[y * s * w + x * s] < 110) pts.push(x, y);
  if (pts.length < 400) return 0;
  const score = (t) => { const row = new Float64Array(H + W); for (let i = 0; i < pts.length; i += 2) row[Math.round(pts[i + 1] - t * pts[i] + W / 2)]++; let v = 0; for (let i = 1; i < row.length; i++) v += (row[i] - row[i - 1]) ** 2; return v; };
  let best = 0, top = score(0) * 1.03;
  for (let t = -0.12; t <= 0.1201; t += 0.004) { const v = score(t); if (v > top) { top = v; best = t; } }
  return best;
}

/** 옆선은 그대로 두고 글줄만 수평으로 */
function levelLines({ g, w, h }, t) {
  const pad = Math.ceil(Math.abs(t) * w), H = h + pad, off = t > 0 ? pad : 0, out = new Uint8ClampedArray(w * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
    const Y = Math.min(h - 1.001, Math.max(0, y - off + t * x)), y0 = Y | 0, f = Y - y0;
    out[y * w + x] = g[y0 * w + x] * (1 - f) + g[(y0 + 1) * w + x] * f;
  }
  return { g: out, w, h: H, off };
}

/** 사진 + 모서리 → 반듯한 흑백 영수증 */
export function flatten(img, corners) {
  const gray = warp(img, corners);
  if (isDarkShot(img, corners)) return softScreen(gray);
  const bw = toBlackWhite(gray), t = slope(bw);
  if (Math.abs(t) < 0.005) return bw;
  const flat = levelLines(gray, t), out = toBlackWhite(flat);
  // 기울기를 맞추며 생긴 빈 귀퉁이는 끝줄이 늘어나 줄무늬가 되므로 희게
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) { const Y = y - flat.off + t * x; if (Y < 2 || Y > gray.h - 3) out.g[y * out.w + x] = 255; }
  return out;
}

export function toRGBA({ g, w, h }) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < g.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g[i]; d[i * 4 + 3] = 255; }
  return d;
}
