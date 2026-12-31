// ****1234에서 별표 뒤의 숫자 네 개가 있는 위치를 모양만 보고 찾는다.
// 인식 엔진은 별표를 글자로 착각하면서 옆 숫자까지 틀리게 읽기 때문이다.

/** 한 줄의 글자 상자들 [{x0,x1,y0,y1}], 왼쪽부터 */
function glyphs({ g, w, h }) {
  const seen = new Uint8Array(w * h), out = [];
  for (let i = 0; i < g.length; i++) {
    if (seen[i] || g[i] > 140) continue;
    const b = { x0: w, x1: 0, y0: h, y1: 0 }, st = [i]; seen[i] = 1; let n = 0;
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p / w) | 0; n++;
      b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, q = Y * w + X;
        if (X >= 0 && X < w && Y >= 0 && Y < h && !seen[q] && g[q] <= 140) { seen[q] = 1; st.push(q); }
      }
    }
    if (n >= 4) out.push(b);
  }
  out.sort((a, b) => a.x0 - b.x0);
  // 끊어진 글자 합치기: 가로로 겹치면 같은 글자
  const m = [];
  for (const b of out) {
    const a = m.at(-1), over = a ? Math.min(a.x1, b.x1) - b.x0 + 1 : 0;
    if (a && over > 0.5 * Math.min(a.x1 - a.x0 + 1, b.x1 - b.x0 + 1)) { a.x1 = Math.max(a.x1, b.x1); a.y0 = Math.min(a.y0, b.y0); a.y1 = Math.max(a.y1, b.y1); } else m.push({ ...b });
  }
  return m;
}

/** 가림 표시(작은 글자가 이어진 부분) 바로 뒤의 숫자 묶음 위치. 없으면 null. */
export function tailAfterMask(line) {
  const all = glyphs(line); if (all.length < 5) return null;
  const tall = all.map((b) => b.y1 - b.y0 + 1).sort((a, b) => b - a), H = tall[Math.min(3, tall.length - 1)];
  const small = (b) => b.y1 - b.y0 + 1 < 0.75 * H;
  let end = -1;
  for (let i = 0; i < all.length;) {
    if (!small(all[i])) { i++; continue; }
    let j = i, width = 0;
    while (j < all.length && small(all[j])) { width += all[j].x1 - all[j].x0 + 1; j++; }
    if (width >= 1.2 * H && j < all.length) end = j;
    i = j;
  }
  if (end < 0) return null;
  const t = [all[end]];
  for (let i = end + 1; i < all.length && all[i].x0 - t.at(-1).x1 < 0.9 * H; i++) t.push(all[i]);
  // VISA(****1234)처럼 닫는 괄호가 붙은 것
  if (t.length > 1) { const e = t.at(-1), n = Math.max(...t.slice(0, -1).map((b) => b.y1 - b.y0 + 1)); if (e.x1 - e.x0 + 1 < n * 0.5 && e.y1 - e.y0 + 1 > n * 1.08) t.pop(); }
  // 소수점 같은 작은 글자가 섞이면 카드 번호가 아니다
  if (t.some(small) || t.length > 4) return null;
  const w = t.at(-1).x1 - t[0].x0 + 1;
  if (w < 1.3 * H || w > 5 * H) return null;
  return { x0: t[0].x0, x1: t.at(-1).x1, y0: Math.min(...t.map((b) => b.y0)), y1: Math.max(...t.map((b) => b.y1)) };
}

/** 따로 읽은 결과가 숫자 네 개일 때만 받아들인다 */
export function fourDigits(text) {
  const s = text.replace(/\s/g, '');
  if ((s.match(/\d/g) || []).length < 3) return '';
  const d = s.replace(/[\]|Il]/g, '1').replace(/[Oo]/g, '0');
  return /^\d{4}$/.test(d) ? d : '';
}
