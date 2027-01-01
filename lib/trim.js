import { leanOf, rowsOf } from './bend.js';
import { marks } from './clean.js';
// 읽은 글자로 자르기를 바로잡는다. 글자가 없는 밝은 물건(나무, 천, 가방)은 영수증이 아니다.
const legible = (w) => (/\d[.,]\d\d(?!\d)/.test(w.t) ? w.conf >= 50 : w.conf >= 70 && (w.t.match(/[a-z0-9]/gi) || []).length >= 3);
const price = (w) => /\d[.,]\d\d(?!\d)/.test(w.t);

/** 읽은 낱말들이 영수증다운가 */
export function isReceipt(words) {
  const ok = words.filter(legible);
  return ok.length >= 4 || (ok.length >= 2 && ok.some(price));
}

const union = (bs) => [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))];
/** 글자가 있는 자리. 흐리게 읽힌 금액도 넣어, 금액 칸이 잘려 나가지 않게 한다 */
const textOf = (words) => words.filter((w) => legible(w) || (price(w) && w.conf >= 15)).map((w) => w.box);

/** 글자가 끝에 바짝 붙었나 [왼쪽, 위, 오른쪽, 아래]. 그림자 경계를 종이 끝으로 잘못 보면 글자가 잘린다. 아니면 null. loose: 조금 떨어져 있어도 의심한다 */
export function cutSides(words, loose = false) {
  const ok = words.filter((w) => w.conf >= 20 && (w.t.match(/[a-z0-9]/gi) || []).length >= 2), m = loose ? 0.08 : 0.012, n = (f, k) => ok.filter(f).length >= k;
  const s = [n((w) => w.box[0] < m, 2), n((w) => w.box[1] < m / 4, 1), n((w) => w.box[2] > 1 - m, 2), n((w) => w.box[3] > 1 - m / 4, 1)];
  return s.some(Boolean) ? s : null;
}

/**
 * 마지막으로 자를 자리: 맨 왼쪽 위 글자부터 맨 오른쪽 아래 글자까지, 둘레에 여백을 넉넉히 둔 네모로. 종이 끝은 보지 않는다.
 * 읽지 못한 글씨나 상표 그림도 넣는다. 결과는 {box, papers, lean: 가로 자리마다 아래로 갈수록 옆으로 밀린 정도}, 글자가 거의 없으면 null
 */
export function fitText(img, reads) {
  const { w, h } = img, kept = reads.filter(isReceipt), pad = 0.075; // 글자 끝에 바짝 대지 않고 넉넉하게
  if (!kept.length) return null;
  const blobs = marks(img, 128).out, rows = rowsOf(blobs, w), side = kept.length > 1 ? { l: 0, r: 0 } : leanOf(rows, w, h);
  // 왼쪽 글자선과 오른쪽 금액선 사이는 고르게 이어지는 것으로 본다
  const raw = union(kept.flatMap(textOf)), lean = (x) => (side.l + (side.r - side.l) * Math.min(1.3, Math.max(-0.3, (x - raw[0]) / Math.max(0.05, raw[2] - raw[0])))) * h / w;
  // 밀린 만큼 되돌린 자리에서 잰다
  const back = ([a, b, c, d]) => { const y = (b + d) / 2 - 0.5; return [a - lean(a) * y, b, c - lean(c) * y, d]; };
  const texts = kept.map((ws) => union(textOf(ws).map(back))), box = union(texts), wide = box[2] - box[0], near = [box[0] - wide * 0.6, box[1] - wide * 1.5 * w / h, box[2] + wide * 0.6, box[3] + wide * 1.5 * w / h];
  const lined = new Set(rows.filter((r) => r.length >= 3).flat().map((b) => b.id));
  let ink = blobs.map((b) => ({ ...b, W: b.x1 - b.x0 + 1, H: b.y1 - b.y0 + 1 })).filter((b) => {
    if (Math.max(b.W, b.H) < w * 0.009 || b.x0 < 3 || b.y0 < 3 || b.x1 > w - 4 || b.y1 > h - 4) return false; // 점, 끝에 닿은 바닥
    if (b.W > w * 0.4 && b.H > w * 0.02 && b.n < b.W * b.H * 0.1) return false; // 그림자 자국
    return b.H < w * 0.3 || b.W > b.H * 0.05; // 종이 끝의 세로줄. 바코드보다 길다
  }).map((b) => Object.assign(back([b.x0 / w, b.y0 / h, (b.x1 + 1) / w, (b.y1 + 1) / h]), { lined: lined.has(b.id), fill: b.n / (b.W * b.H), thick: b.n / (b.W + b.H) / w })).filter((b) => {
      const tall = b[1] < box[3] && b[3] > box[1], over = b[0] < box[2] && b[2] > box[0];
      // 큰 그림이 위아래로 떨어져 있고 글자 폭 밖으로도 나가면 타일 줄눈 같은 바닥이다
      if (!tall && b[2] - b[0] > 0.12 && (b[3] - b[1]) * h / w > 0.05 && b.fill < 0.3 && (b[0] < box[0] - 0.02 || b[2] > box[2] + 0.02)) return false;
      // 글자 아래의 굵고 성긴 선도 줄눈이다. 서명은 가늘고 바코드는 막대가 따로 떨어져 있다
      if (b[1] > box[3] && b[2] - b[0] > 0.12 && (b[3] - b[1]) * h / w > 0.05 && b.fill < 0.35 && b.thick > 0.012) return false;
      // 금액 칸은 멀리 떨어져 있어도, 글자 칸을 지나는 줄은 끝까지 넣는다
      return tall && (over || b.lined) ? true : b[0] > near[0] && b[1] > near[1] && b[2] < near[2] && b[3] < near[3];
    })
    // 그림 끝 가까이에, 읽은 글자와 떨어져 있는 것은 종이 끝에 남은 바닥 조각이다
    .filter((b) => { const m = 0.05, v = m * w / h, off = 0.02; return !((b[2] < m && b[2] < box[0] - off) || (b[0] > 1 - m && b[0] > box[2] + off) || (b[3] < v && b[3] < box[1] - off * w / h) || (b[1] > 1 - v && b[1] > box[3] + off * w / h)); });
  // 옆에 혼자 떨어진 것은 글자만 한 크기이고 글줄과 같은 높이일 때만 글씨다(수량 '1'). 종이 끝의 얼룩이나 줄눈 조각을 뺀다
  const letters = ink.filter((b) => b.lined), high = letters.map((b) => b[3] - b[1]).sort((p, q) => p - q)[letters.length >> 1] || 0;
  const alone = (b) => { const H = b[3] - b[1], y = (b[1] + b[3]) / 2; return Math.max(box[0] - b[0], b[2] - box[2]) < wide * 0.22 && (!high || (H > high * 0.6 && H < high * 1.7 && (b[2] - b[0]) * w < H * h * 1.3 && letters.some((o) => Math.abs((o[1] + o[3]) / 2 - y) < high * 0.35))); };
  // 끝에서 시작해 글자와 멀리 떨어진 것은 바닥이다. 옆으로 떨어진 것은 글줄을 이룰 때만, 혼자 있는 것(수량 '1')은 너무 멀지 않을 때만 글씨로 본다
  ink = ink.filter((b) => !(b[1] < 0.03 && box[1] - b[3] > wide * 0.1 * w / h) && !(b[3] > 0.97 && b[1] - box[3] > wide * (b.lined ? 0.1 : 0.02) * w / h) && (b.lined || Math.max(box[0] - b[0], b[2] - box[2]) < wide * 0.03 || alone(b)));
  // 글자 위아래로 떨어진 곳의 혼자 있는 부스러기와 가는 선(종이 끝, 무늬)은 글씨가 아니다. 줄을 이루거나 큰 것(상표, 서명, 바코드)은 남긴다
  ink = ink.filter((b) => {
    const off = Math.max(box[1] - b[3], b[1] - box[3]) * h / w, W = b[2] - b[0], H = (b[3] - b[1]) * h / w; if (off < wide * 0.05 || b.lined) return true;
    if (W > 0.1 && H < W * 0.15 && (b.fill < 0.3 || H < 0.02)) return false;
    return Math.max(W, H) > 0.06 || ink.filter((o) => o !== b && Math.min(o[3], b[3]) - Math.max(o[1], b[1]) > (b[3] - b[1]) * 0.6 && Math.max(o[0] - b[2], b[0] - o[2]) < 0.06).length >= 2;
  });
  // 글자 바깥에 옆 물건의 무늬가 찍혔나. 글씨는 줄 사이가 비어 있지만 무늬는 빈 줄 없이 넓게 이어진다. 애매하면 글씨로 보고 남긴다
  for (const s of [0, 1, 2, 3]) {
    const k = s % 2, beyond = (b) => (s < 2 ? (b[k] + b[k + 2]) / 2 < box[s] : (b[k] + b[k + 2]) / 2 > box[s]), out = ink.filter(beyond); if (out.length < 16) continue;
    const y0 = Math.round(Math.min(...out.map((b) => b[1])) * h), y1 = Math.round(Math.max(...out.map((b) => b[3])) * h), full = new Uint8Array(y1 - y0 + 1); if (y1 - y0 < w * 0.18) continue;
    for (const b of out) full.fill(1, Math.round(b[1] * h) - y0, Math.round(b[3] * h) - y0);
    if (full.reduce((n, v) => n + v, 0) > full.length * 0.96) ink = ink.filter((b) => !beyond(b));
  }
  const all = union([box, ...ink]), mx = Math.max(pad * (all[2] - all[0]), 0.025), my = mx * w / h;
  // 여러 장이면 읽지 못한 글씨는 가장 가까운 장에 넣는다
  const far = (t, b) => Math.max(t[0] - b[2], b[0] - t[2], 0) + Math.max(t[1] - b[3], b[1] - t[3], 0) * h / w, own = texts.map((t) => [t]);
  for (const b of ink) own[texts.map((t) => far(t, b)).reduce((m, d, k, a) => (d < a[m] ? k : m), 0)].push(b);
  return { lean, box: [all[0] - mx, all[1] - my, all[2] + mx, all[3] + my], papers: own.map(union).map((b) => [b[0] - mx * 0.35, b[1] - my * 0.35, b[2] + mx * 0.35, b[3] + my * 0.35]) };
}

/**
 * 다시 자를 자리 {box: [왼, 위, 오른, 아래], papers: 그 안의 영수증 자리들, words: 낱말들의 자리}. 고칠 것이 없으면 null.
 * bw: 흑백 결과 {g,w,h}, reads: 장마다 읽은 낱말들 [{t, conf, box}], parts: 장마다의 자리. 자리는 모두 그림에서의 비율
 * always: 옆이 깨끗해도 글자 둘레로 자른다
 */
export function trimTo({ g, w, h }, reads, parts, always = false) {
  const all = reads.map((words, i) => ({ words, at: reads.length > 1 ? parts[i] : [0, 0, 1, 1] })), kept = all.filter((p) => isReceipt(p.words));
  if (!kept.length) return null;
  const texts = kept.map((p) => union(textOf(p.words))), text = union(texts), dropped = kept.length < all.length;
  let box = dropped ? union([...kept.map((p) => p.at), ...texts]) : [0, 0, 1, 1];
  if (dropped) box = [box[0] - 0.01, box[1] - 0.01, box[2] + 0.01, box[3] + 0.01].map((v) => Math.min(1, Math.max(0, v)));

  const step = Math.max(1, Math.round(w / 600));
  /** 그 자리에서 검은 점의 비율 */
  const ink = (x0, y0, x1, y1) => { let n = 0, d = 0; for (let y = Math.max(0, Math.round(y0 * h)); y < Math.min(h, y1 * h); y += step) for (let x = Math.max(0, Math.round(x0 * w)); x < Math.min(w, x1 * w); x += step) { n++; if (g[y * w + x] < 128) d++; } return n ? d / n : 0; };
  let cut = false; const unit = 0.005, full = [...box], wide = text[2] - text[0];
  // 글자 옆이 글씨라기엔 너무 검으면 바닥이다. 글자 바로 바깥까지만 남긴다
  for (const [s, dir] of [[0, -1], [2, 1]]) {
    const from = text[s], to = full[s], room = (to - from) * dir;
    if (room < 0.05) continue;
    const slab = (d) => { const a = from + dir * d, b = a + dir * unit; return ink(Math.min(a, b), text[1], Math.max(a, b), text[3]); };
    if ((dir < 0 ? ink(to, text[1], from, text[3]) : ink(from, text[1], to, text[3])) < 0.12 && !always) continue;
    const most = Math.min(room, wide * 0.05); let d = 0;
    while (d < most && slab(d) < 0.12) d += unit;
    box[s] = from + dir * Math.max(wide * 0.012, Math.min(d, most)); cut = true;
  }
  // 위아래: 상표 그림일 수 있으니, 사진 끝부터 이어진 검은 띠만 걷어 낸다
  for (const [s, dir] of [[1, -1], [3, 1]]) {
    const row = (y) => ink(box[0], Math.min(y, y - dir * unit), box[2], Math.max(y, y - dir * unit)), stop = text[s] + dir * 0.01;
    // 글자 아래(위)로 양옆 끝까지 얼룩덜룩하면 종이가 아니다. 바코드나 상표는 양옆이 비어 있다
    const past = [text[s] + dir * 0.02, full[s]].sort((a, b) => a - b), side = (box[2] - box[0]) * 0.07;
    if ((full[s] - text[s]) * dir > 0.08 && ink(box[0], past[0], box[0] + side, past[1]) > 0.1 && ink(box[2] - side, past[0], box[2], past[1]) > 0.1) { box[s] = text[s] + dir * 0.02; cut = true; continue; }
    let y = full[s], last = null;
    if (ink(box[0], Math.min(y, y - dir * 0.03), box[2], Math.max(y, y - dir * 0.03)) < 0.12) continue;
    for (; (y - stop) * dir > 0 && (last === null || Math.abs(y - last) < 0.02); y -= dir * unit) if (row(y) > 0.04) last = y;
    if (last !== null) { box[s] = (last - dir * unit - stop) * dir > 0 ? last - dir * unit : stop; cut = true; }
  }
  if (!cut && !dropped) return null;
  const clip = (p) => [Math.max(p[0], box[0]), Math.max(p[1], box[1]), Math.min(p[2], box[2]), Math.min(p[3], box[3])];
  // 한 장이면 글자 둘레만 영수증으로 보고, 그 바깥의 어두운 바닥은 희게 지운다
  const grow = ([a, b, c, d]) => [a - wide * 0.03, b - 0.02, c + wide * 0.03, d + 0.02];
  return { box, text, papers: kept.length > 1 ? kept.map((p) => clip(p.at)) : [clip(grow(text))], words: kept.flatMap((p) => textOf(p.words)) };
}

/**
 * 글자를 못 읽은 곳이라도 원본에서 종이가 이어지면 잘라 내지 않는다. 자를 자리의 왼쪽과 오른쪽을 종이가 끝나는 데까지 넓힌다.
 * px: 원본 사진, spot(네모): 그 자리의 원본 네 점, box: 자를 자리, text: 읽은 글자들의 자리, full: 넓혀도 되는 끝. 모두 비율
 */
export function keepPaper(px, spot, box, text, full = [0, 0, 1, 1]) {
  const out = [...box], rows = 30, wide = text[2] - text[0], step = 0.01;
  const at = (x, y) => { const p = spot([x, y, x, y])[0], X = Math.round(p.x), Y = Math.round(p.y); if (X < 1 || Y < 1 || X >= px.width - 1 || Y >= px.height - 1) return null; const i = (Y * px.width + X) * 4, d = px.data, r = d[i], g = d[i + 1], b = d[i + 2], v = (r + g + b) / 3 + 1; return { v, a: (r - g) / v, c: (g - b) / v }; };
  const ys = Array.from({ length: rows }, (_, i) => text[1] + (text[3] - text[1]) * (i + 0.5) / rows), mid = (v) => v.sort((p, q) => p - q)[v.length >> 1];
  for (const [s, dir] of [[0, -1], [2, 1]]) {
    // 줄마다 글자 안쪽 종이의 밝기와 색을 기준으로 삼는다. 빛이 위아래로 달라도 된다
    const ref = ys.map((y) => { const v = Array.from({ length: 24 }, (_, i) => at(text[s] - dir * wide * 0.35 * (i + 0.5) / 24, y)).filter(Boolean).sort((p, q) => q.v - p.v); if (v.length < 12) return null; const top = v.slice(0, 12); return { v: mid(top.map((p) => p.v)), a: mid(top.map((p) => p.a)), c: mid(top.map((p) => p.c)) }; });
    const same = (x) => { let n = 0, ok = 0; ys.forEach((y, i) => { const p = at(x, y), q = ref[i]; if (!q) return; n++; if (p && p.v > q.v * 0.6 && p.v < q.v * 1.4 && Math.abs(p.a - q.a) < 0.09 && Math.abs(p.c - q.c) < 0.12) ok++; }); return n >= rows * 0.6 && ok / n >= 0.72; };
    let last = text[s], miss = 0;
    for (let x = text[s] + dir * step; (full[s] - x) * dir >= 0 && miss < 3; x += dir * step) if (same(x)) { last = x; miss = 0; } else miss++;
    if ((last - out[s]) * dir > 0) out[s] = Math.min(1, Math.max(0, last + dir * 0.005));
  }
  return out;
}
