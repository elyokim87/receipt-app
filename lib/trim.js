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

/**
 * 다시 자를 자리 {box: [왼, 위, 오른, 아래], papers: 그 안의 영수증 자리들, words: 낱말들의 자리}. 고칠 것이 없으면 null.
 * bw: 흑백 결과 {g,w,h}, reads: 장마다 읽은 낱말들 [{t, conf, box}], parts: 장마다의 자리. 자리는 모두 그림에서의 비율
 */
export function trimTo({ g, w, h }, reads, parts) {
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
    if ((dir < 0 ? ink(to, text[1], from, text[3]) : ink(from, text[1], to, text[3])) < 0.12) continue;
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
