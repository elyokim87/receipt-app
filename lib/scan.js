import { creases, specks } from './clean.js';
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
function morph(g, w, h, r, pick, tall = r) {
  const pass = (src, n, m, at, r) => {
    const out = new Uint8ClampedArray(src.length);
    for (let a = 0; a < n; a++) for (let b = 0; b < m; b++) {
      let v = src[at(a, b)];
      for (let k = Math.max(0, b - r); k <= Math.min(m - 1, b + r); k++) v = pick(v, src[at(a, k)]);
      out[at(a, b)] = v;
    }
    return out;
  };
  return pass(pass(g, h, w, (y, x) => y * w + x, r), w, h, (x, y) => y * w + x, tall);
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

/** 밝기 t보다 밝은 덩어리 중 종이만 한 것들. 큰 것부터 */
function blobs(g, w, h, t) {
  const label = new Int32Array(w * h), stack = [], big = [];
  let id = 0;
  for (let i = 0; i < g.length; i++) {
    if (g[i] <= t || label[i]) continue;
    label[i] = ++id; stack.push(i); let n = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % w; n++;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
        if (q >= 0 && q < g.length && g[q] > t && !label[q]) { label[q] = id; stack.push(q); }
    }
    if (n >= w * h * 0.02) big.push({ id, n });
  }
  return big.sort((a, b) => b.n - a.n).slice(0, 5).map((b) => shape(label, w, h, b)).filter(Boolean);
}
/** 덩어리를 감싸는 사각형. 종이 모양이 아니면 null */
function shape(label, w, h, { id, n }) {
  const pts = [], floor = new Int16Array(w).fill(-1);
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (label[y * w + x] === id) { if (a < 0) a = x; b = x; floor[x] = y; }
    if (a >= 0) pts.push({ x: a, y }, { x: b, y });
  }
  const all = hull(pts), H = [...all];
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
  // 두 장이 붙어 있으면 ㄱ자 모양이라 덜 찬다
  const fill = n / area;
  if (!quad || fill < 0.6 || fill > 1.2 || area > w * h * 0.97) return null;
  return { quad: orderCorners(quad), H: all, area, fill, floor, has: (x, y) => label[y * w + x] === id };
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
  if (isScreen(img) && !(found.sure && middle(warp(img, found.corners, 200, 700).g) > 140 && (quadArea(found.corners) > img.width * img.height * 0.4 || bare(img, found.corners)))) return { corners: fullCorners(img.width, img.height), sure: true, cut: false, papers: [] };
  return found;
}
/**
 * 종이와 색이 다를수록 어둡게 나타낸 그림. 흰 타일 위의 흰 종이처럼 밝기가 비슷해도 색조가 다르면 경계가 보인다.
 * 종이색은 사진 가운데의 밝은 곳에서 얻는다. 색 차이가 거의 없는 사진이면 null
 */
export function tint({ data, width: W, height: H }) {
  const s = Math.max(1, Math.max(W, H) / 720), w = Math.floor(W / s), h = Math.floor(H / s), n = w * h, a = new Float32Array(n), b = new Float32Array(n), v = new Float32Array(n), t = Math.max(1, Math.floor(s));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let R = 0, G = 0, B = 0; const X = Math.floor(x * s), Y = Math.floor(y * s);
    for (let j = 0; j < t; j++) for (let i = 0; i < t; i++) { const k = ((Y + j) * W + X + i) * 4; R += data[k]; G += data[k + 1]; B += data[k + 2]; }
    const m = t * t, sum = Math.max(120, (R + G + B) / m), i = y * w + x; a[i] = (R - B) / m / sum; b[i] = (2 * G - R - B) / m / sum; v[i] = (R + G + B) / m / 3;
  }
  const mid = []; for (let y = Math.round(h * 0.3); y < h * 0.7; y += 2) for (let x = Math.round(w * 0.35); x < w * 0.65; x += 2) mid.push(y * w + x);
  const med = (l) => l.sort((p, q) => p - q)[l.length >> 1], light = med(mid.map((i) => v[i])), top = mid.filter((i) => v[i] >= light), A = med(top.map((i) => a[i])), B = med(top.map((i) => b[i])), L = med(top.map((i) => v[i]));
  // 그림자는 색이 같으니 종이로 본다. 아주 검은 것(줄눈)만 뺀다
  const g = new Uint8ClampedArray(n); let far = 0;
  for (let i = 0; i < n; i++) { const d = Math.hypot(a[i] - A, b[i] - B); if (d > 0.018 && v[i] > L * 0.3) far++; g[i] = Math.min(1, v[i] / Math.max(1, L * 0.4)) * Math.max(0, 255 - d * 3600); }
  return far > n * 0.05 ? { g, w, h } : null;
}
/** 밝기로 종이를 찾고, 못 찾으면 색으로 한 번 더 찾는다. only: 이 네모만 영수증 후보로 본다(원본 좌표의 네 점을 받아 참/거짓) */
export function findPaper(img, only = null) { const f = findAny(img, only); return f.sure ? { ...f, corners: shave(img, f.corners) } : f; }
function findAny(img, only) {
  const gray = toGray(img), found = findIn(img, gray, only), all = img.width * img.height * 0.9; if (found.sure && (only || quadArea(found.corners) < all)) return found; // 사진 거의 전부면 종이가 아니라 바닥일 수 있다
  const c = tint(img); if (!c) return found;
  const k = gray.w / c.w, by = findIn({ width: c.w, height: c.h }, c, only && ((q) => only(q.map((p) => ({ x: p.x * k, y: p.y * k })))), gray), full = c.w * c.h;
  if (!by.sure || quadArea(by.corners) < full * 0.12) return found; // 작은 색 얼룩은 종이가 아니다
  const up = (q) => q.map((p) => ({ x: p.x * k, y: p.y * k }));
  return { ...by, hue: true, corners: up(by.corners).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })), papers: by.papers.map(up) };
}
/**
 * 네모의 네 가장자리에서 종이와 색이 확실히 다른 바닥만 덜어 낸다. 바닥 무늬를 글자로 읽지 않게 하려는 것이다.
 * 그늘진 종이는 어두워도 색조가 같으니 건드리지 않는다
 */
export function shave({ data, width: w, height: h }, q) {
  const at = (x, y) => { const t = (k) => q[0][k] * (1 - x) * (1 - y) + q[1][k] * x * (1 - y) + q[2][k] * x * y + q[3][k] * (1 - x) * y, X = Math.round(t('x')), Y = Math.round(t('y')); if (X < 2 || Y < 2 || X >= w - 2 || Y >= h - 2) return null; let r = 0, g = 0, b = 0; for (let j = -2; j <= 2; j += 2) for (let i = -2; i <= 2; i += 2) { const o = ((Y + j) * w + X + i) * 4; r += data[o]; g += data[o + 1]; b += data[o + 2]; } const v = r + g + b + 9; return { v, a: (r - g) / v * 3, c: (g - b) / v * 3 }; };
  const mid = (v) => v.sort((a, b) => a - b)[v.length >> 1], N = 40, cut = [0, 0, 0, 0];
  for (const s of [0, 1, 2, 3]) { // 왼쪽, 오른쪽, 위, 아래
    const spot = (d, k) => { const e = s % 2 ? 1 - d : d; return s < 2 ? at(e, k) : at(k, e); };
    // 빛의 색이 자리마다 달라서 줄마다 안쪽 종이의 색과 견준다
    const ref = Array.from({ length: N }, (_, i) => { const k = (i + 0.5) / N, v = Array.from({ length: 24 }, (_, j) => spot(0.3 + 0.4 * j / 23, k)).filter(Boolean).sort((a, b) => b.v - a.v).slice(0, 12); return v.length < 12 ? null : { k, v: mid(v.map((p) => p.v)), a: mid(v.map((p) => p.a)), c: mid(v.map((p) => p.c)) }; }).filter(Boolean);
    if (ref.length < N * 0.7) continue;
    const floor = (d) => { let n = 0; for (const r of ref) { const p = spot(d, r.k); if (!p || (p.v < r.v * 0.75 && Math.hypot(p.a - r.a, p.c - r.c) > 0.16)) n++; } return n / ref.length >= 0.85; };
    let d = 0; while (d < 0.3 && floor(d)) d += 0.005;
    cut[s] = d >= 0.3 || d < 0.04 ? 0 : d - 0.01; // 얇은 여백은 그냥 둔다
  }
  if (!cut.some(Boolean)) return q;
  const t = (x, y) => ({ x: Math.round(q[0].x * (1 - x) * (1 - y) + q[1].x * x * (1 - y) + q[2].x * x * y + q[3].x * (1 - x) * y), y: Math.round(q[0].y * (1 - x) * (1 - y) + q[1].y * x * (1 - y) + q[2].y * x * y + q[3].y * (1 - x) * y) });
  const [l, r, u, b] = cut;
  return [t(l, u), t(1 - r, u), t(1 - r, 1 - b), t(l, 1 - b)];
}
function findIn(img, gray, only, also = null) {
  const none = { corners: fullCorners(img.width, img.height), sure: false, cut: false, papers: [] };
  const { g: small, w, h, s } = shrink(gray, 360);
  const g = morph(morph(small, w, h, 5, Math.max), w, h, 5, Math.min);
  let part = null, good = [];
  const up = (p) => ({ x: (p.x + 0.5) * s, y: (p.y + 0.5) * s });
  for (const t of [otsu(g).t, ...Array.from({ length: 23 }, (_, i) => 70 + i * 8)]) for (const b of blobs(g, w, h, t)) {
    const e = edges(g, w, h, b), real = e.filter((x) => !x.touch);
    const soft = e.map((x, i) => (!x.touch && x.ok < 0.55 ? i : -1)).filter((i) => i >= 0);
    if (soft.length === 1 && real.length === 4 && b.fill >= 0.85 && (!part || b.area > part.area)) part = { ...b, soft: soft[0] };
    if (real.length < 2) continue;
    // ㄱ자는 네 변에 맞지 않으니 둘레를 직접 본다
    const ok = b.fill >= 0.85 && !soft.length ? real.reduce((n, x) => n + x.ok, 0) / real.length : rim(g, w, h, b) ? 0.6 : 0;
    if (ok) good.push({ ...b, score: ok - (4 - real.length) * 0.1 + b.area / (w * h) * 0.2, cut: real.length < 4 });
  }
  if (only) { good = good.filter((b) => only(b.H.map(up))); part = null; }
  good.sort((a, b) => b.score - a.score);
  // 세 변은 또렷한데 한쪽이 그늘에 묻혔으면 그쪽은 사진 끝까지 남긴다
  if (!good.length && part) {
    const q = part.quad, i = part.soft, j = (i + 1) % 4;
    const reach = (p, from) => { const dx = p.x - from.x, dy = p.y - from.y, to = (v, d, m) => (d > 0 ? (m - v) / d : d < 0 ? -v / d : Infinity), k = Math.max(0, Math.min(to(p.x, dx, w - 1), to(p.y, dy, h - 1))); return { x: p.x + dx * k, y: p.y + dy * k }; };
    const quad = q.map((p, k) => (k === i ? reach(p, q[(i + 3) % 4]) : k === j ? reach(p, q[(j + 1) % 4]) : p));
    good.push({ ...part, quad, H: [...part.H, ...quad], cut: false });
  }
  if (!good.length) return none;
  // 같이 찍힌 다른 영수증: 겹치지 않고, 밝기가 비슷하고, 너무 작지 않은 것
  const box = (b) => { const xs = b.H.map((p) => p.x), ys = b.H.map((p) => p.y); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const over = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])) > 0.25 * Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
  const tone = (b) => { const v = []; for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) if (b.has(x, y)) v.push(g[y * w + x]); return v.sort((x, y) => x - y)[v.length >> 1]; };
  const looks = [g, ...(also ? [shrink(also, 360)].filter((o) => o.w === w && o.h === h).map((o) => morph(morph(o.g, w, h, 5, Math.max), w, h, 5, Math.min)) : [])];
  const main = good[0], light = tone(main), papers = [main];
  for (const b of good) if (b.area > main.area * 0.1 && papers.every((p) => !over(box(p), box(b))) && Math.abs(tone(b) - light) < 45) papers.push(b);
  return {
    corners: frame(main.quad, papers.flatMap((b) => b.H), Math.min(w, h) * 0.012).map(up).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
    sure: true, cut: papers.some((b) => b.cut), papers: papers.flatMap((b) => split(b, w, h, looks)).map((q) => squared(q).map(up)),
  };
}

/** 덩어리 둘레가 위아래왼오른쪽 모두 밝기가 갑자기 바뀌는 종이 끝인가 */
function rim(g, w, h, { has }) {
  const tally = {};
  const look = (x, y, dx, dy) => { const c = (tally[[dx, dy]] ??= { n: 0, ok: 0 }); const at = (d) => { const X = x + dx * d, Y = y + dy * d; return X < 0 || Y < 0 || X >= w || Y >= h ? null : g[Y * w + X]; }, a = at(-2), b = at(3); if (a === null || b === null) return; c.n++; const d = Math.abs(a - b), i = at(-7), o = at(8); if (d >= 8 && d >= 1.6 * Math.max(i === null ? 0 : Math.abs(a - i), o === null ? 0 : Math.abs(b - o))) c.ok++; };
  for (let y = 0; y < h; y += 4) { let a = 0, b = w - 1; while (a < w && !has(a, y)) a++; while (b > a && !has(b, y)) b--; if (b - a > 8) { look(a, y, -1, 0); look(b, y, 1, 0); } }
  for (let x = 0; x < w; x += 4) { let a = 0, b = h - 1; while (a < h && !has(x, a)) a++; while (b > a && !has(x, b)) b--; if (b - a > 8) { look(x, a, 0, -1); look(x, b, 0, 1); } }
  const sides = Object.values(tally).filter((c) => c.n > 5);
  return sides.length > 1 && sides.every((c) => c.ok / c.n >= 0.6);
}

/** 손 그림자에 묻힌 모서리는 안쪽으로 들어가 잡힌다. 한 모서리만 많이 들어갔으면 나머지 셋에 맞춰 네모로 편다 */
export function squared(q) {
  const lean = (a, b, c) => { const x = a.x - b.x, y = a.y - b.y, u = c.x - b.x, v = c.y - b.y; return Math.abs(90 - Math.acos((x * u + y * v) / (Math.hypot(x, y) * Math.hypot(u, v) || 1)) * 180 / Math.PI); };
  const i = q.findIndex((p, k) => {
    const a = q[(k + 3) % 4], b = q[(k + 1) % 4], o = q[(k + 2) % 4], x = a.x + b.x - o.x, y = a.y + b.y - o.y;
    // 맞은편 모서리는 반듯하고, 두 변 가운데 하나만 기울었을 때
    return lean(a, o, b) < 4 && Math.min(lean(o, a, p), lean(o, b, p)) < 5 && Math.hypot(p.x - x, p.y - y) > 0.08 * Math.hypot(a.x - b.x, a.y - b.y) && Math.hypot(p.x - o.x, p.y - o.y) < Math.hypot(x - o.x, y - o.y);
  });
  if (i < 0) return q;
  const a = q[(i + 3) % 4], b = q[(i + 1) % 4], o = q[(i + 2) % 4];
  return q.map((p, k) => (k === i ? { x: a.x + b.x - o.x, y: a.y + b.y - o.y } : p));
}

/** 글자를 읽을 때 나눌 자리. 길이가 다른 두 장이 옆으로 붙어 있으면 아래 끝이 계단처럼 꺾인다 */
function split({ quad, H, floor, has }, w, h, looks) {
  const xs = H.map((p) => p.x), ys = H.map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), W = x1 - x0;
  let at = 0, top = (y1 - y0) * 0.12;
  for (let x = Math.ceil(x0 + W * 0.2); x < x1 - W * 0.2; x++) { const d = Math.abs(floor[x - 3] - floor[x + 3]); if (d > top) { top = d; at = x; } }
  if (!at) return [quad];
  const bottom = (a, b) => { const v = [...floor.subarray(Math.ceil(a), Math.floor(b))].sort((p, q) => p - q); return v[Math.floor(v.length * 0.85)]; }, rect = (a, b) => [{ x: a, y: y0 }, { x: b, y: y0 }, { x: b, y: bottom(a, b) }, { x: a, y: bottom(a, b) }];
  // 짧은 쪽 아래가 바닥이 아니라 그늘진 종이면 구겨진 한 장이다
  const ends = [bottom(x0, at - 1), bottom(at + 1, x1)], k = ends[0] < ends[1] ? 0 : 1, a = Math.round(k ? at + 4 : x0 + 4), b = Math.round(k ? x1 - 4 : at - 4), c = Math.round(ends[k] + 3), d = Math.round(ends[1 - k] - 3);
  const one = looks.some((g) => {
    const mid = (pick) => { const v = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (pick(x, y)) v.push(g[y * w + x]); return v.length > 30 ? v.sort((p, q) => p - q)[v.length >> 1] : null; };
    const paper = mid(has), under = mid((x, y) => x >= a && x <= b && y >= c && y <= d), ground = mid((x, y) => !has(x, y) && (x < x0 - 3 || x > x1 + 3 || y < y0 - 3 || y > y1 + 3));
    return under !== null && ground !== null && Math.abs(paper - ground) > 40 && Math.abs(under - paper) < Math.abs(under - ground);
  });
  if (one) return [quad];
  // 꺾인 자리 앞뒤로 조금씩은 옆 장이 섞인다
  return [rect(x0, at - 1), rect(at + 1, x1)];
}

/** 영수증 방향에 맞춘 반듯한 네모. 모든 점이 여백까지 들어온다 */
export function frame(quad, pts, pad) {
  const sides = quad.map((a, i) => { const b = quad[(i + 1) % 4], dx = b.x - a.x, dy = b.y - a.y, [x, y] = [[dx, dy], [dy, -dx], [-dx, -dy], [-dy, dx]][i]; return { t: Math.atan2(y, x), L: Math.hypot(x, y) }; }).sort((a, b) => a.t - b.t);
  // 혼자 비스듬한 변(찢어진 끝, 붙은 두 장의 꺾인 자리)은 빼고 평균을 낸다
  sides.splice(sides[1].t - sides[0].t > sides[3].t - sides[2].t ? 0 : 3, 1);
  const t = sides.reduce((n, a) => n + a.t * a.L, 0) / sides.reduce((n, a) => n + a.L, 0), ux = Math.cos(t), uy = Math.sin(t), U = pts.map((p) => p.x * ux + p.y * uy), V = pts.map((p) => p.y * ux - p.x * uy);
  const u0 = Math.min(...U) - pad, u1 = Math.max(...U) + pad, v0 = Math.min(...V) - pad, v1 = Math.max(...V) + pad;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => ({ x: u * ux - v * uy, y: u * uy + v * ux }));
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
function paper({ g, w, h }, skip) {
  const c = Math.max(12, Math.round(w / 28)), W = Math.ceil(w / c), H = Math.ceil(h / c), raw = new Float32Array(W * H), hist = new Uint32Array(256);
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
    hist.fill(0); let n = 0;
    for (let y = Y * c; y < Math.min(h, (Y + 1) * c); y++) for (let x = X * c; x < Math.min(w, (X + 1) * c); x++) { if (skip && skip.g[y * w + x] > 127) continue; hist[g[y * w + x]]++; n++; }
    if (n < c * 2) { raw[Y * W + X] = -1; continue; } // 거의 바닥뿐인 칸
    let v = 255; for (let k = n * 0.15; v > 0 && (k -= hist[v]) > 0;) v--;
    raw[Y * W + X] = v;
  }
  const known = raw.filter((v) => v >= 0), usual = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 255;
  const sm = raw.map((_, i) => { let a = 0, n = 0; const X = i % W, Y = (i / W) | 0; for (let y = Math.max(0, Y - 1); y <= Math.min(H - 1, Y + 1); y++) for (let x = Math.max(0, X - 1); x <= Math.min(W - 1, X + 1); x++) if (raw[y * W + x] >= 0) { a += raw[y * W + x]; n++; } return n ? a / n : usual; });
  return (x, y) => {
    const u = Math.min(W - 1, Math.max(0, x / c - 0.5)), v = Math.min(H - 1, Math.max(0, y / c - 0.5)), x0 = u | 0, y0 = v | 0, x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1), a = u - x0, b = v - y0;
    return (sm[y0 * W + x0] * (1 - a) + sm[y0 * W + x1] * a) * (1 - b) + (sm[y1 * W + x0] * (1 - a) + sm[y1 * W + x1] * a) * b;
  };
}

/** 또렷한 그림자 경계에서는 칸 단위 배경이 어긋나 까만 띠가 생긴다. 글자보다 넓게 어두운 곳의 밝기를 직접 잰다 */
function shade({ g, w, h }) {
  const k = Math.max(1, w / 480), { g: small, w: W, h: H, s } = shrink({ g, w, h }, Math.max(w, h) / k), c = morph(morph(small, W, H, 8, Math.max), W, H, 8, Math.min);
  return (x, y) => { const u = Math.min(W - 1.001, Math.max(0, x / s - 0.5)), v = Math.min(H - 1.001, Math.max(0, y / s - 0.5)), a = u | 0, b = v | 0, p = u - a, q = v - b, i = b * W + a; return (c[i] * (1 - p) + c[i + 1] * p) * (1 - q) + (c[i + W] * (1 - p) + c[i + W + 1] * p) * q; };
}

/** morph와 같지만 넓은 그림도 빠르게: 칸을 창 크기로 나눠 앞뒤로 쌓은 값 둘만 비교한다 */
function wipe(g, w, h, r, max) {
  const n = 2 * r + 1, best = max ? (a, b) => (a > b ? a : b) : (a, b) => (a < b ? a : b), edge = max ? 0 : 255;
  for (const [len, count, step, next] of [[w, h, 1, w], [h, w, w, 1]]) {
    const out = new Uint8ClampedArray(g.length), L = len + 2 * r, line = new Uint8Array(L), fore = new Uint8Array(L), back = new Uint8Array(L);
    for (let j = 0; j < count; j++) {
      const o = j * next; line.fill(edge); for (let i = 0; i < len; i++) line[i + r] = g[o + i * step];
      for (let i = 0; i < L; i++) fore[i] = i % n ? best(fore[i - 1], line[i]) : line[i];
      for (let i = L - 1; i >= 0; i--) back[i] = i === L - 1 || i % n === n - 1 ? line[i] : best(back[i + 1], line[i]);
      for (let i = 0; i < len; i++) out[o + i * step] = best(back[i], fore[i + n - 1]);
    }
    g = out;
  }
  return g;
}

/** 구겨진 종이의 주름 그늘까지 따라가는 배경: 글자 획보다 넓게 어두운 곳은 모두 그늘로 본다 */
function folds({ g, w, h }) {
  const r = Math.max(3, Math.round(w / 200)), c = wipe(wipe(g, w, h, r, true), w, h, r, false);
  return (x, y) => c[y * w + x];
}

/** 종이가 구겨진 정도(0~1): 글자가 아닌데 얼룩덜룩 어두운 칸의 비율. 바닥이 한쪽에 찍힌 것과 달리 구김은 종이 전체에 퍼져 있다 */
function wrinkled({ w, h }, skip, fold, bg) {
  const c = Math.round(w / 8), step = Math.max(1, Math.round(w / 400)); let all = 0, bad = 0;
  for (let Y = 0; Y + c <= h; Y += c) for (let X = 0; X + c <= w; X += c) {
    let n = 0, d = 0, v = 0;
    for (let y = Y; y < Y + c; y += step) for (let x = X; x < X + c; x += step) { v++; if (skip && skip.g[y * w + x] > 127) continue; n++; const q = fold(x, y) / Math.max(1, bg(x, y)); if (q > 0.45 && q < 0.88) d++; }
    if (n < v * 0.5) continue; // 바닥
    all++; if (d > n * 0.03) bad++;
  }
  return all ? bad / all : 0;
}

/** 그림자를 지운 흑백. 글자가 연하면 그만큼 진하게 만들어 획이 끊기지 않게 한다. */
export function toBlackWhite(img, skip = null) {
  const { g, w, h } = img, flat = paper(img, skip), near = shade(img), out = new Uint8ClampedArray(w * h), ratio = new Uint8ClampedArray(w * h), hist = new Uint32Array(256);
  // 그림자는 종이의 0.4~0.9배로 어둡다. 더 어두우면 로고 같은 검은 그림이라 그대로 둔다
  const ramp = (v, a, b) => Math.min(1, Math.max(0, (v - a) / (b - a)));
  const bg = (x, y) => { const p = flat(x, y), d = near(x, y), r = d / Math.max(1, p), k = ramp(r, 0.92, 0.84) * ramp(r, 0.34, 0.42); return p * (1 - k) + d * k; };
  const mx = Math.round(w * 0.04), my = Math.round(h * 0.02); let n = 0;
  const fold = folds(img), crumpled = wrinkled(img, skip, fold, bg) > 0.5;
  const base = crumpled ? (x, y) => { const p = bg(x, y), d = fold(x, y), k = ramp(d / Math.max(1, p), 0.38, 0.5); return p * (1 - k) + Math.min(p, d) * k; } : bg;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = ratio[y * w + x] = (g[y * w + x] / Math.max(1, base(x, y))) * 200;
    if (x >= mx && x < w - mx && y >= my && y < h - my) { if (!skip || skip.g[y * w + x] < 128) { hist[v]++; n++; } }
  }
  crisp(ratio, w, h);
  let lo = 0; for (let k = n * 0.03; lo < 255 && (k -= hist[lo]) > 0;) lo++;
  lo = Math.min(165, Math.max(70, lo)); const hi = lo + (190 - lo) * 0.8;
  for (let i = 0; i < out.length; i++) out[i] = skip && skip.g[i] > 127 ? 255 : ((ratio[i] - lo) / (hi - lo)) * 255;
  if (crumpled) creases({ g: out, w, h });
  // 바닥을 이미 뺐으면 가장자리를 더 지우지 않는다. 끝에 붙은 글씨가 깎인다
  return { g: skip ? out : clearEdges(out, w, h), w, h };
}

/** 흐린 사진에서 e, a, 3, 8 같은 글자의 구멍이 메워지지 않게, 글자 둘레만 또렷하게 한다. 빈 종이는 그대로 둔다 */
function crisp(v, w, h) {
  const r = Math.max(2, Math.round(w / 400)), n = 2 * r + 1; let a = Float32Array.from(v);
  for (const [len, count, step, next] of [[w, h, 1, w], [h, w, w, 1]]) {
    const b = new Float32Array(a.length);
    for (let j = 0; j < count; j++) { const o = j * next; let s = 0; for (let k = -r; k <= r; k++) s += a[o + Math.min(len - 1, Math.max(0, k)) * step]; for (let i = 0; i < len; i++) { b[o + i * step] = s / n; s += a[o + Math.min(len - 1, i + r + 1) * step] - a[o + Math.max(0, i - r) * step]; } }
    a = b;
  }
  for (let i = 0; i < v.length; i++) if (v[i] < 180) v[i] += (v[i] - a[i]) * 1.5 * Math.min(1, (180 - v[i]) / 30);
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

/** 점마다 근처에서 pick인 점들의 평균 밝기. 근처에 없으면 더 넓게 본다 */
function around(g, w, h, pick) {
  const W = w + 1, sum = new Float64Array(W * (h + 1)), num = new Float64Array(W * (h + 1)), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, q = (y + 1) * W + x + 1, on = pick(i) ? 1 : 0;
    sum[q] = sum[q - 1] + sum[q - W] - sum[q - W - 1] + on * g[i]; num[q] = num[q - 1] + num[q - W] - num[q - W - 1] + on;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let r = Math.round(w / 16); ; r *= 2) {
    const l = Math.max(0, x - r), t = Math.max(0, y - r), a = Math.min(w, x + r + 1), b = Math.min(h, y + r + 1);
    const box = (m) => m[b * W + a] - m[t * W + a] - m[b * W + l] + m[t * W + l], n = box(num);
    if (n < r * r * 0.2 && (l || t || a < w || b < h)) continue;
    out[y * w + x] = n ? box(sum) / n : 0; break;
  }
  return out;
}

/**
 * 영수증 바깥의 어두운 바닥이면 255인 그림. 바닥은 밝기를 잴 때 빼고 희게 둔다. 바깥이라도 종이처럼 밝은 곳은
 * 자리를 잘못 찾은 것일 수 있어 바닥으로 보지 않으므로 글씨가 지워지지 않는다. quads: 결과 그림에서의 영수증 자리(픽셀)
 */
function tableOf({ g, w, h }, quads) {
  const { g: small, w: W, h: H, s } = shrink({ g, w, h }, 700), calm = morph(morph(small, W, H, 4, Math.max), W, H, 4, Math.min), out = new Uint8Array(W * H), b = new Uint8Array(W * H);
  const inset = W * 0.025; // 종이 끝에 얇게 남는 바닥까지 본다
  const inside = (x, y, m) => quads.some((q) => q.every((p, i) => { const n = q[(i + 1) % 4], dx = n.x - p.x, dy = n.y - p.y; return (dx * (y * s - p.y) - dy * (x * s - p.x)) / (Math.hypot(dx, dy) || 1) >= m * s; }));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!inside(x + 0.5, y + 0.5, inset)) { out[i] = 1; if (!inside(x + 0.5, y + 0.5, -inset * 0.3)) b[i] = 1; } }
  if (b.reduce((n, v) => n + v, 0) < W * H * 0.005) return null;
  // 그늘이 지면 종이도 바닥도 함께 어두워지므로, 사진 전체가 아니라 그 자리 근처의 종이와 바닥 밝기를 비교한다
  const paperAt = around(calm, W, H, (i) => !out[i]), tableAt = around(calm, W, H, (i) => b[i]);
  // 끝에 닿은 글자는 바닥과 이어져 보인다. 위아래가 종이면 글자이므로 글자 높이만큼 위아래로 이어 메운다
  const high = Math.round(W / 70), tied = morph(morph(calm, W, H, 0, Math.max, high), W, H, 0, Math.min, high);
  for (let y = high; y < H - high; y++) for (let x = 0; x < W; x++) calm[y * W + x] = tied[y * W + x];
  const near = morph(calm, W, H, 1, Math.min); // 종이 끝의 번진 한 점까지
  const dark = near.map((v, i) => +(out[i] && paperAt[i] - tableAt[i] >= 12 && v < (paperAt[i] + tableAt[i]) / 2));
  const floor = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = Math.min(H - 1, (y / s) | 0) * W + Math.min(W - 1, (x / s) | 0); if (out[i] && dark[i]) floor[y * w + x] = 255; }
  return { g: floor, w, h };
}

/** 사진 + 모서리 → 흑백 영수증. papers를 주면 parts에 결과 그림에서의 자리를 [왼, 위, 오른, 아래] 비율로 담는다 */
export function flatten(img, corners, papers = []) {
  const gray = warp(img, corners), m = homography(corners);
  let out, t = 0, off = 0;
  const [a, b, c, d, e, f, k, l] = m, back = ({ x, y }) => { // 원본 좌표 → 편 그림의 비율
    const p = a - k * x, q = b - l * x, r = d - k * y, n = e - l * y, D = p * n - q * r, X = x - c, Y = y - f;
    return { x: (X * n - q * Y) / D, y: (p * Y - r * X) / D };
  };
  const spots = papers.map((q) => q.map(back));
  if (isDarkShot(img, corners)) out = softScreen(gray);
  else {
    const table = spots.length ? tableOf(gray, spots.map((q) => q.map((p) => ({ x: p.x * gray.w, y: p.y * gray.h })))) : null;
    out = toBlackWhite(gray, table); t = slope(out);
    if (Math.abs(t) < 0.005) t = 0;
    else { const flat = levelLines(gray, t); off = flat.off; out = toBlackWhite(flat, table && levelLines(table, t)); }
    // 사진 밖이거나 기울기를 맞추며 생긴 빈 귀퉁이는 끝줄이 늘어나 줄무늬가 되므로 희게
    const past = corners.some((p) => p.x < -1 || p.y < -1 || p.x > img.width || p.y > img.height);
    if (t || past) for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
      const Y = y - off + t * x; let blank = t && (Y < 2 || Y > gray.h - 3);
      if (!blank && past) { const u = (x + 0.5) / gray.w, v = (Y + 0.5) / gray.h, z = m[6] * u + m[7] * v + 1, X = (m[0] * u + m[1] * v + m[2]) / z, Z = (m[3] * u + m[4] * v + m[5]) / z; blank = X < 1 || Z < 1 || X > img.width - 2 || Z > img.height - 2; }
      if (blank) out.g[y * out.w + x] = 255;
    }
  }
  out.lay = [t * gray.w / gray.h, off / gray.h, out.h / gray.h];
  const cap = (v) => Math.max(0, Math.min(1, v));
  out.parts = spots.map((q) => { const X = q.map((p) => p.x), Y = q.map((p) => (p.y * gray.h + off - t * p.x * gray.w) / out.h); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)].map(cap); })
    .filter(([x0, y0, x1, y1]) => x1 - x0 > 0.08 && y1 - y0 > 0.04).sort((p, q) => (p[0] < q[2] && q[0] < p[2] ? p[1] - q[1] : p[0] - q[0]));
  if (spots.length && out.g) {
    const quads = spots.map((q) => q.map((p) => ({ x: p.x * out.w, y: p.y * gray.h + off - t * p.x * gray.w }))), pad = out.w * 0.02;
    specks(out, (x, y) => quads.some((q) => q.every((p, i) => { const n = q[(i + 1) % 4], dx = n.x - p.x, dy = n.y - p.y; return (dx * (y - p.y) - dy * (x - p.x)) / (Math.hypot(dx, dy) || 1) >= pad; })));
  }
  return out;
}

/** 결과 그림에서의 네모(비율) → 원본 사진의 네 점. lean(x): 그 자리에서 네모를 옆으로 기울이는 정도. lay: flatten이 글줄을 맞추며 옮긴 만큼 */
export function unflatten(corners, [t, off, tall], [x0, y0, x1, y1], lean = () => 0) {
  const m = homography(corners);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([U, y]) => { const u = U + lean(U) * (y - 0.5), v = y * tall - off + t * u, z = m[6] * u + m[7] * v + 1; return { x: (m[0] * u + m[1] * v + m[2]) / z, y: (m[3] * u + m[4] * v + m[5]) / z }; });
}

export function toRGBA({ g, w, h }) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < g.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g[i]; d[i * 4 + 3] = 255; }
  return d;
}
