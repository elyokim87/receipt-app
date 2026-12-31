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
 * 마지막으로 자를 자리: 맨 왼쪽 위 글자부터 맨 오른쪽 아래 글자까지, 둘레에 여백을 조금 둔다. 종이 끝은 보지 않는다.
 * 읽지 못한 글씨나 상표 그림도 넣는다. 결과는 {box, papers}, 글자가 거의 없으면 null
 */
export function fitText(img, reads) {
  const { w, h } = img, kept = reads.filter(isReceipt), pad = 0.035;
  if (!kept.length) return null;
  const texts = kept.map((ws) => union(textOf(ws))), box = union(texts), wide = box[2] - box[0], near = [box[0] - wide * 0.6, box[1] - wide * 1.5 * w / h, box[2] + wide * 0.6, box[3] + wide * 1.5 * w / h];
  let ink = marks(img, 128).out.map((b) => ({ ...b, W: b.x1 - b.x0 + 1, H: b.y1 - b.y0 + 1 })).filter((b) => {
    if (Math.max(b.W, b.H) < w * 0.009 || b.x0 < 3 || b.y0 < 3 || b.x1 > w - 4 || b.y1 > h - 4) return false; // 점, 끝에 닿은 바닥
    if (b.W > w * 0.4 && b.H > w * 0.02 && b.n < b.W * b.H * 0.1) return false; // 그림자 자국
    return b.H < w * 0.3 || b.W > b.H * 0.05; // 종이 끝의 세로줄. 바코드보다 길다
  }).map((b) => [b.x0 / w, b.y0 / h, (b.x1 + 1) / w, (b.y1 + 1) / h]).filter((b) => b[0] > near[0] && b[1] > near[1] && b[2] < near[2] && b[3] < near[3])
    // 그림 끝 가까이에, 읽은 글자와 떨어져 있는 것은 종이 끝에 남은 바닥 조각이다
    .filter((b) => { const m = 0.05, v = m * w / h, off = 0.02; return !((b[2] < m && b[2] < box[0] - off) || (b[0] > 1 - m && b[0] > box[2] + off) || (b[3] < v && b[3] < box[1] - off * w / h) || (b[1] > 1 - v && b[1] > box[3] + off * w / h)); });
  // 글자 바깥에 옆 물건의 무늬가 찍혔나. 글씨는 줄 사이가 비어 있지만 무늬는 빈 줄 없이 넓게 이어진다. 애매하면 글씨로 보고 남긴다
  for (const s of [0, 1, 2, 3]) {
    const k = s % 2, beyond = (b) => (s < 2 ? (b[k] + b[k + 2]) / 2 < box[s] : (b[k] + b[k + 2]) / 2 > box[s]), out = ink.filter(beyond); if (out.length < 16) continue;
    const y0 = Math.round(Math.min(...out.map((b) => b[1])) * h), y1 = Math.round(Math.max(...out.map((b) => b[3])) * h), full = new Uint8Array(y1 - y0 + 1); if (y1 - y0 < w * 0.18) continue;
    for (const b of out) full.fill(1, Math.round(b[1] * h) - y0, Math.round(b[3] * h) - y0);
    if (full.reduce((n, v) => n + v, 0) > full.length * 0.96) ink = ink.filter((b) => !beyond(b));
  }
  const all = union([box, ...ink]), mx = Math.max(pad * (all[2] - all[0]), 0.012), my = mx * w / h;
  // 여러 장이면 읽지 못한 글씨는 가장 가까운 장에 넣는다
  const far = (t, b) => Math.max(t[0] - b[2], b[0] - t[2], 0) + Math.max(t[1] - b[3], b[1] - t[3], 0) * h / w, own = texts.map((t) => [t]);
  for (const b of ink) own[texts.map((t) => far(t, b)).reduce((m, d, k, a) => (d < a[m] ? k : m), 0)].push(b);
  return { box: [all[0] - mx, all[1] - my, all[2] + mx, all[3] + my], papers: own.map(union).map((b) => [b[0] - mx * 0.6, b[1] - my * 0.6, b[2] + mx * 0.6, b[3] + my * 0.6]) };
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
  return { box, papers: kept.length > 1 ? kept.map((p) => clip(p.at)) : [clip(grow(text))], words: kept.flatMap((p) => textOf(p.words)) };
}
