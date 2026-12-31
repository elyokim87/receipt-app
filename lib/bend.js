// 휜 종이 펴기. 인쇄된 가로줄과 글줄이 자리마다 얼마나 기울었는지 재서, 모든 줄이 반듯해지도록 위아래로 옮긴다.
// 휘어 있으면 왼쪽의 'Total'과 오른쪽의 금액이 서로 다른 줄로 읽힌다.
import { marks } from './clean.js';

/** 덩어리들 가운데 글자 크기인 것을 이웃끼리 이어 글줄로 묶는다 */
export function rowsOf(blobs, w) {
  const letters = blobs.map((b) => ({ ...b, W: b.x1 - b.x0 + 1, H: b.y1 - b.y0 + 1 })).filter((b) => b.H > w * 0.007 && b.H < w * 0.05 && b.W < w * 0.12 && b.n > b.H * 1.5).sort((a, b) => a.x0 - b.x0);
  const used = new Set(), rows = [];
  for (let i = 0; i < letters.length; i++) {
    if (used.has(i)) continue;
    const row = [letters[i]]; used.add(i);
    for (let j = i + 1; j < letters.length; j++) {
      const p = row.at(-1), c = letters[j], gap = c.x0 - p.x1; if (gap > w * 0.05) break;
      if (used.has(j) || gap > Math.max(p.H, c.H) * 1.3 || c.H > p.H * 1.6 || p.H > c.H * 1.6) continue;
      if (Math.min(p.y1, c.y1) - Math.max(p.y0, c.y0) < Math.min(p.H, c.H) * 0.6) continue;
      row.push(c); used.add(j);
    }
    rows.push(row);
  }
  return rows;
}

/**
 * 글줄은 수평인데 왼쪽 글자선과 오른쪽 금액선이 아래로 갈수록 옆으로 밀리는 정도 {l, r}(픽셀/픽셀).
 * 종이를 비스듬한 네모로 잡았거나 비스듬히 내려다보고 찍으면 생긴다. 여러 글줄이 한 직선에 놓이고 그 바깥에 글자가 없을 때만 믿는다
 */
export function leanOf(rows, w, h) {
  const use = rows.filter((r) => r.length >= 3), tol = w * 0.006, side = (out) => {
    const ps = use.map((r) => ({ x: out < 0 ? r[0].x0 : r.at(-1).x1, y: (r[0].y0 + r[0].y1) / 2 })); let best = null;
    for (let i = 0; i < ps.length; i++) for (let j = 0; j < ps.length; j++) {
      const dy = ps[j].y - ps[i].y, s = (ps[j].x - ps[i].x) / dy; if (dy < h * 0.2 || dy < w * 0.2 || Math.abs(s) > 0.2) continue;
      const off = (p) => p.x - ps[i].x - s * (p.y - ps[i].y), on = ps.filter((p) => Math.abs(off(p)) <= tol), past = ps.filter((p) => off(p) * out > tol).length, n = on.length - past * 2;
      if (on.length >= 5 && n >= 4 && (!best || n > best.n)) best = { n, on };
    }
    if (!best) return null;
    const m = best.on.length, X = best.on.reduce((t, p) => t + p.x, 0) / m, Y = best.on.reduce((t, p) => t + p.y, 0) / m;
    return best.on.reduce((t, p) => t + (p.x - X) * (p.y - Y), 0) / best.on.reduce((t, p) => t + (p.y - Y) ** 2, 0);
  };
  const l = side(-1), r = side(1);
  return { l: l ?? r ?? 0, r: r ?? l ?? 0 };
}

/** 자리마다의 기울기 [{x, y, s: 기울기, n: 믿는 정도}]. 자리는 그림에서의 비율, 기울기는 픽셀/픽셀 */
export function slopes(img) {
  const { w, h } = img, { id, out } = marks(img, 150), all = [];
  const add = (x, y, s, n) => { if (Math.abs(s) < 0.2) all.push({ x: x / w, y: y / h, s, n }); };
  // 가로줄: 칸마다 검은 점의 가운데 높이를 따라간다
  for (const b of out) {
    const W = b.x1 - b.x0 + 1, H = b.y1 - b.y0 + 1; if (W < w * 0.3 || H > W * 0.2 || b.n > W * w * 0.016) continue;
    const step = Math.max(4, Math.round(w * 0.05)), at = (x) => { let n = 0, t = 0; for (let X = Math.max(b.x0, x - 3); X <= Math.min(b.x1, x + 3); X++) for (let y = b.y0; y <= b.y1; y++) if (id[y * w + X] === b.id) { n++; t += y; } return n ? t / n : null; };
    for (let x = b.x0 + 3; x + step <= b.x1 - 3; x += step) { const p = at(x), q = at(x + step); if (p !== null && q !== null) add(x + step / 2, (p + q) / 2, (q - p) / step, 3); }
  }
  // 글줄: 이웃한 글자의 아래 끝을 잇는다
  for (const row of rowsOf(out, w)) {
    if (row.length < 5) continue;
    // 아래로 내려오는 글자(g, p, 쉼표)에 끌려가지 않게 기울기의 가운데 값을 쓴다. 긴 줄은 나눠서 잰다
    for (let k = 0; k < row.length; k += 10) {
      const part = row.slice(k, k + 14); if (part.length < 5) break;
      const v = []; for (let a = 0; a < part.length; a++) for (let b = a + 2; b < part.length; b++) { const d = part[b].x0 + part[b].x1 - part[a].x0 - part[a].x1; if (d > w * 0.03) v.push((part[b].y1 - part[a].y1) * 2 / d); }
      if (v.length < 4) continue; v.sort((a, b) => a - b);
      add((part[0].x0 + part.at(-1).x1) / 2, (part[0].y1 + part.at(-1).y1) / 2, v[v.length >> 1], Math.min(2, (part.at(-1).x1 - part[0].x0) / (w * 0.12)));
      if (part.length < 14) break;
    }
  }
  return all;
}

const terms = (x, y) => [1, x, x * x, y, x * y, x * x * y, y * y, x * y * y, x * x * y * y];
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) { let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j; [M[i], M[p]] = [M[p], M[i]]; for (let j = 0; j < n; j++) if (j !== i) { const f = M[j][i] / M[i][i]; for (let k = i; k <= n; k++) M[j][k] -= f * M[i][k]; } }
  return M.map((r, i) => r[n] / r[i]);
}

/** 휜 정도를 잰다. 반듯하면 null, 휘었으면 (x, y) → 반듯한 줄 y가 원래 있던 높이까지의 차이(픽셀) */
export function bendOf(img) {
  const { w, h } = img, all = slopes(img); if (all.length < 12) return null;
  const xs = all.map((p) => p.x).sort((a, b) => a - b), ys = all.map((p) => p.y).sort((a, b) => a - b), q = (v, k) => v[Math.min(v.length - 1, Math.floor(v.length * k))];
  const X0 = q(xs, 0.02), X1 = q(xs, 0.98), Y0 = q(ys, 0.02), Y1 = q(ys, 0.98); if (X1 - X0 < 0.25 || Y1 - Y0 < 0.1) return null;
  const nx = (x) => (Math.min(X1, Math.max(X0, x)) - (X0 + X1) / 2) / ((X1 - X0) / 2), ny = (y) => (Math.min(Y1, Math.max(Y0, y)) - (Y0 + Y1) / 2) / ((Y1 - Y0) / 2);
  let c = null, wt = all.map((p) => p.n);
  for (let k = 0; k < 8; k++) {
    const A = Array.from({ length: 9 }, () => Array(9).fill(0)), b = Array(9).fill(0);
    all.forEach((p, i) => { const t = terms(nx(p.x), ny(p.y)); for (let r = 0; r < 9; r++) { b[r] += wt[i] * t[r] * p.s; for (let d = 0; d < 9; d++) A[r][d] += wt[i] * t[r] * t[d]; } });
    const sum = wt.reduce((n, v) => n + v, 0); for (let r = 0; r < 9; r++) A[r][r] += sum * [1e-4, 0.002, 0.01, 0.002, 0.004, 0.02, 0.01, 0.02, 0.04][r];
    c = solve(A, b);
    wt = all.map((p) => { const e = terms(nx(p.x), ny(p.y)).reduce((n, t, i) => n + t * c[i], 0) - p.s; return p.n / (1 + (e / 0.012) ** 2); }); // 엉뚱한 것에 끌려가지 않게
  }
  const slope = (x, y) => terms(nx(x), ny(y)).reduce((n, t, i) => n + t * c[i], 0);
  const err = (f) => all.map((p) => Math.abs(p.s - f(p))).sort((a, b) => a - b)[all.length >> 1];
  // 칸마다 미리 더해 둔다: 가운데에서 시작해 옆으로 기울기를 쌓는다
  const NX = 60, NY = 80, T = new Float32Array((NX + 1) * (NY + 1)), mid = Math.round((X0 + X1) / 2 * NX); let most = 0;
  for (let j = 0; j <= NY; j++) for (const d of [1, -1]) for (let i = mid + d; i >= 0 && i <= NX; i += d) { const v = T[j * (NX + 1) + i - d] + d * slope((i - d / 2) / NX, j / NY) * w / NX; T[j * (NX + 1) + i] = v; if (i / NX >= X0 && i / NX <= X1) most = Math.max(most, Math.abs(v)); }
  if (most < w * 0.005 || err((p) => slope(p.x, p.y)) > err(() => 0) * 0.75) return null;
  return (x, y) => { const u = Math.min(NX - 1e-3, Math.max(0, x / w * NX)), v = Math.min(NY - 1e-3, Math.max(0, y / h * NY)), a = u | 0, b = v | 0, p = u - a, r = v - b, i = b * (NX + 1) + a; return (T[i] * (1 - p) + T[i + 1] * p) * (1 - r) + (T[i + NX + 1] * (1 - p) + T[i + NX + 2] * p) * r; };
}

/** 휜 그림 {g,w,h}를 편다 */
export function unbend({ g, w, h }, bend) {
  const out = new Uint8ClampedArray(w * h).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = y + bend(x, y); if (v < 0 || v > h - 1) continue; const b = Math.min(h - 2, v | 0), r = v - b, i = b * w + x; out[y * w + x] = g[i] * (1 - r) + g[i + w] * r; }
  return { g: out, w, h };
}
