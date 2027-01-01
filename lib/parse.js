// 영수증 글자에서 금액을 뽑는다. 금액은 모두 정수 센트.
import { parseAlert } from './alert.js';
const MONEY = /(-?)\s?[$S]?\s?(\d{1,3}(?:,\d{3})+|\d+)\s?[.,]\s?(\d{2})(?!\d|[.,]\d)/g;

const amounts = (line) =>
  [...line.replace(/\d+(?:[.,]\d+)?\s?%/g, ' ').matchAll(MONEY)]
    .map((m) => (m[1] ? -1 : 1) * (parseInt(m[2].replace(/,/g, ''), 10) * 100 + +m[3]));

const RE = {
  subtotal: /(^|\W)s?[uo]?[b8]\s*[-.]?\s*[t1il][oa0][t1il][ao][l1i|](?![a-z])/i, // 첫 글자가 잘려도
  gst: /\b([GC6][S5]T|H[S5]T|TPS|TVH)\b/i,
  pst: /\b(P[S5]T|Q[S5]T|TVQ)\b/i,
  tax: /\btax(es)?\b/i,
  tip: /\b(tips?|gratuity|pourboire)\b/i,
  total: /\b[t1il][o0]ta[l1i|](?![a-z])|\b(amount|balance)\s+due\b/i,
  notTotal: /saving|discount|items?\b|points|tender|total\s+(gst|pst|hst|tax)|tax\s+total|qty/i,
  // 합계 줄을 못 읽었을 때 대신 볼 결제 금액
  paid: /\b(amount|purchase|sale|visa|master\s?card|amex|interac|debit)\b/i,
  suggested: /suggest|guide|recommend/i,
};
const near = (a, b) => Math.abs(a - b) <= 2;
/** 비슷하게 생긴 숫자(0 6 8 9) 하나만 다른가 */
const misread = (a, b) => { a = String(a); b = String(b); const d = [...a].map((c, i) => c + b[i]).filter((p) => p[0] !== p[1]); return a.length === b.length && d.length === 1 && /^[0689]{2}$/.test(d[0]); };
const today0 = () => {
  const d = new Date();
  return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
};

/** 가게 이름을 알 수 없을 때 보여 주는 말 */
export const NO_SHOP = '가게이름 확인불가';
const pct = (v, p) => Math.round(v * p);
/**
 * 아는 금액으로 빈칸을 계산한다. BC는 GST 5%, PST 7%, 다른 주의 HST는 13%나 15%(gst 칸에 넣는다).
 * strict: 세율에 딱 맞을 때만 채운다(직접 입력하는 중). {r, filled: 채운 칸}
 */
export function fillTaxes(src, { hasTip = false, strict = false } = {}) {
  const r = { ...src }, filled = [], set = (k, v) => { r[k] = v; filled.push(k); }, done = () => ({ r, filled });
  if (r.total === null) return done();
  if (r.subtotal === null) {
    const rest = r.total - (r.tip || 0);
    if ((r.gst === null) === (r.pst === null)) { // 둘 다 알거나 둘 다 모름
      if (r.gst !== null && !strict) set('subtotal', rest - r.gst - r.pst);
      return done();
    }
    // 세금 하나와 합계: GST만 붙은 경우와 PST도 붙은 경우 중 세금이 더 잘 맞는 쪽
    const both = pct(rest, 1 / 1.12), one = pct(rest, 1 / 1.05), off = (v, s, p) => Math.abs(v - pct(s, p));
    if (r.gst !== null && off(r.gst, both, 0.05) <= 2 && off(r.gst, both, 0.05) < off(r.gst, one, 0.05)) { set('subtotal', both); set('pst', rest - both - r.gst); }
    else if (r.pst !== null && off(r.pst, both, 0.07) <= 2) { set('subtotal', both); set('gst', rest - both - r.pst); }
    else if (!strict || (r.gst !== null && off(r.gst, one, 0.05) <= 2)) set('subtotal', rest - (r.gst || 0) - (r.pst || 0));
    return done();
  }
  const s = r.subtotal, left = r.total - s - (r.gst || 0) - (r.pst || 0) - (r.tip || 0), five = pct(s, 0.05), tipOk = r.tip === null && left <= s * 0.45;
  if (s <= 0 || left <= 2) return done();
  if (r.gst === null && r.pst === null) {
    if (near(left, pct(s, 0.12))) { set('gst', five); set('pst', left - five); }
    else if ([0.05, 0.13, 0.15].some((p) => near(left, pct(s, p)))) set('gst', left);
    else if (strict) return done();
    else if (left < five) set('gst', left); // 일부 품목만 과세
    else if (left < pct(s, 0.12) && !hasTip) { set('gst', five); set('pst', left - five); }
    else if (tipOk) { set('gst', five); set('tip', left - five); }
  } else if (r.gst === null) {
    if (near(left, five) || (!strict && left < five)) set('gst', left);
    else if (!strict && tipOk) { set('gst', five); set('tip', left - five); }
  } else if (r.pst === null && near(left, pct(s, 0.07))) set('pst', left);
  else if (!strict && tipOk) set('tip', left);
  return done();
}

/** 로고 아래의 글자는 따로 크게 읽은 쪽이 더 정확하다. 한 낱말씩 두 줄이면 잇는다 */
export function withHead(merchant, head = '') {
  const ls = head.split('\n').map((l) => merchantOf([l])).filter(Boolean), name = ls.length > 1 && !/\s/.test(ls[0] + ls[1]) ? `${ls[0]} ${ls[1]}` : ls[0] || '';
  return name && !merchant.toLowerCase().includes(name.toLowerCase()) ? name : merchant;
}

export function parseReceipt(text, today = today0()) {
  const a = parseAlert(text, today);
  if (a) {
    const date = parseDate(text, today) || a.date;
    return { subtotal: null, gst: null, pst: null, tip: null, total: a.total, date: date || today, merchant: a.merchant, card: a.card, guessed: [...(a.many ? ['total'] : []), ...(date ? [] : ['date'])], tipped: false, alert: true };
  }
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const found = { subtotal: [], gst: [], pst: [], tax: [], tip: [], total: [] };
  // 라벨이 잘리거나 흐려도 세율로 구분: 5%는 GST, 7%는 PST, 13/15%는 HST
  const byRate = (l) => { const m = l.match(/(\d{1,2})(?:[.,]\d+)?\s?%/); if (!m || !/tax|[sh5][t1il]\b/i.test(l) || RE.tip.test(l)) return null; return { 5: 'gst', 7: 'pst', 13: 'gst', 15: 'gst' }[m[1]] || null; };
  const pctTips = lines.filter((l) => RE.tip.test(l) && /%/.test(l)).length;
  let inSuggested = false;

  lines.forEach((line, i) => {
    if (RE.suggested.test(line)) { inSuggested = true; return; }
    const kind =
      RE.subtotal.test(line) ? 'subtotal'
      : RE.tip.test(line) ? 'tip'
      : RE.gst.test(line) ? 'gst'
      : RE.pst.test(line) ? 'pst'
      : byRate(line) ? byRate(line)
      : RE.total.test(line) && !RE.notTotal.test(line) ? 'total'
      : RE.tax.test(line) ? 'tax' : null;
    if (!kind) return;
    if (kind === 'tip' && /%/.test(line) && (inSuggested || pctTips > 1)) return;
    // 'GST (on 20.00) 1.00'의 괄호 안은 세금이 아니라 세금을 매긴 금액이다
    let a = amounts(/^(gst|pst|tax)$/.test(kind) ? line.replace(/\(\s*[o0][nr]\b[^)]*(\)|$)/gi, ' ') : line);
    // 금액만 다음 줄에 따로 있는 경우
    if (!a.length && lines[i + 1] && !/[a-z]{2}/i.test(lines[i + 1])) a = amounts(lines[i + 1]);
    if (a.length) found[kind].push(a.at(-1));
  });

  const r = { subtotal: null, gst: null, pst: null, tip: null, total: null };
  const guessed = [];
  // 소계의 점을 못 읽었으면(11 73, 1173) 품목을 더한 값이나 GST와 맞을 때만 쓴다
  if (!found.subtotal.length) {
    const i = lines.findIndex((l) => RE.subtotal.test(l)), v = i < 0 ? [] : [...lines[i].matchAll(/(?<![\d.,])(\d{1,4})\s?(\d{2})(?![\d.,])/g)].map((m) => +(m[1] + m[2]));
    const items = lines.slice(0, Math.max(0, i)).map((l) => amounts(l).at(-1) || 0).reduce((a, b) => a + b, 0);
    const hit = v.find((x) => x === items || (found.gst.length && found.gst[0] === Math.round(x * 0.05)));
    if (hit) found.subtotal.push(hit);
  }
  if (found.subtotal.length) r.subtotal = found.subtotal[0];
  if (found.gst.length) r.gst = found.gst[0];
  if (found.pst.length) r.pst = found.pst[0];
  if (found.tip.length) r.tip = found.tip.at(-1);
  // 카드 전표는 팁 전/후 합계가 둘 다 찍히므로 큰 쪽이 실제 지불액
  if (found.total.length) r.total = Math.max(...found.total);
  // Total 34.00, Tip 5.10, Sale 39.10: 팁을 더한 금액이 따로 찍혀 있으면 그것이 낸 돈
  const tipped = r.total !== null && r.tip > 0 && lines.some((l) => !RE.suggested.test(l) && !/%/.test(l) && amounts(l).includes(r.total + r.tip));
  if (tipped) r.total += r.tip;
  if (r.total === null) {
    const paid = lines.filter((l) => RE.paid.test(l) && !RE.suggested.test(l) && !RE.notTotal.test(l) && !/\wustom amount\b|\s[x×]\s?\d{1,2}\b/i.test(l)).map((l) => amounts(l).at(-1)).filter((v) => v > 0); // 'Custom Amount x 1'은 상품이다
    const most = Math.max(0, ...lines.filter((l) => !RE.suggested.test(l) && !RE.notTotal.test(l)).flatMap(amounts)); // 다른 금액보다 훨씬 작으면 낸 돈이 아니다
    if (paid.length && Math.max(...paid) * 2 >= most) { r.total = Math.max(...paid); guessed.push('total'); }
  }

  // 라벨을 못 읽었어도 인쇄된 금액끼리 맞으면(소계 × 1.12 또는 1.05 = 합계) 그것으로 채운다
  if (r.total !== null && isBalanced(r) !== true) {
    const all = lines.flatMap(amounts), has = (v) => all.some((x) => Math.abs(x - v) <= 1);
    for (const p of [0.07, 0]) {
      const s = all.find((v) => v > 0 && v < r.total && near(v + Math.round(v * 0.05) + Math.round(v * p), r.total));
      if (s === undefined || (r.tip || 0) > 0) continue;
      const g = Math.round(s * 0.05), q = p ? r.total - s - g : null;
      // 소계와 세금이 다르게 읽혔으면 확인 표시
      if (r.gst !== g && !has(g)) guessed.push('gst');
      if (q !== null && r.pst !== q && !has(q)) guessed.push('pst');
      Object.assign(r, { subtotal: s, gst: g, pst: q });
      break;
    }
  }

  const hasTip = lines.some((l) => RE.tip.test(l));
  // Total 줄이 없거나 못 읽었어도, 인쇄된 소계와 GST가 5%로 맞으면 둘을 더한 것이 합계
  if (!found.total.length && !hasTip && found.subtotal.length && found.gst.length && near(r.gst, pct(r.subtotal, 0.05))) {
    const sum = r.subtotal + r.gst + (r.pst || 0), shown = (sum / 100).toFixed(2), seen = lines.some((l) => l.includes(shown)), i = guessed.indexOf('total');
    if (seen || r.total !== null && (misread(r.total, sum) || (String(r.total).length === String(sum).length && r.total % 1000 === sum % 1000))) {
      if (i >= 0) guessed.splice(i, 1);
      r.total = sum; if (!seen) guessed.push('total');
    }
  }
  // Tax 한 줄로 찍힌 세금
  if (r.gst === null && r.pst === null && found.tax.length) {
    const v = found.tax[0], s = r.subtotal;
    if (s && near(v, pct(s, 0.12))) { r.gst = pct(s, 0.05); r.pst = v - r.gst; guessed.push('gst', 'pst'); } else { r.gst = v; guessed.push('gst'); }
  }
  // 합계 숫자 하나를 잘못 읽은 차이
  if (!hasTip && r.subtotal !== null && r.total !== null && r.gst !== null && r.pst === null && r.tip === null && near(r.gst, pct(r.subtotal, 0.05))) {
    const left = r.total - r.subtotal - r.gst;
    if (left > 2 && !near(left, pct(r.subtotal, 0.07)) && misread(r.total, r.total - left)) { r.total -= left; guessed.push('total'); }
  }
  const f = fillTaxes(r, { hasTip });
  Object.assign(r, f.r); guessed.push(...f.filled);
  // 소계를 거꾸로 구했으면 비교할 값이 없으니 세금도 확인
  if (f.filled.includes('subtotal')) guessed.push(...['gst', 'pst'].filter((k) => r[k] !== null));
  // GST는 5%를 넘을 수 없다. 숫자 하나만 다르면 잘못 읽은 것(0.59 → 0.69)
  const five = Math.round((r.subtotal || 0) * 0.05);
  if (r.subtotal > 0 && r.gst > five + 2 && isBalanced(r) !== true && ![0.13, 0.15].some((p) => near(r.gst, Math.round(r.subtotal * p)))) {
    const a = String(r.gst), b = String(five);
    if (a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1) { r.gst = five; guessed.push('gst'); }
  }
  if (r.total === null) guessed.push('total');
  if (!taxOk(r)) guessed.push('subtotal', 'gst', 'total');

  const date = parseDate(text, today);
  if (!date) guessed.push('date');
  return { ...r, date: date || today, merchant: merchantOf(lines), card: cardOf(lines), guessed: [...new Set(guessed)], tipped };
}

/**
 * 세율로 볼 때 말이 되나. GST는 소계의 5%(HST는 13%, 15%)를 넘을 수 없고,
 * 5%에 아주 가까운데 딱 맞지 않으면 숫자 하나를 잘못 읽었을 가능성이 크다.
 */
function taxOk(r) {
  if (r.subtotal === null || r.gst === null) return true;
  const full = [0.05, 0.13, 0.15].map((p) => Math.round(r.subtotal * p));
  if (full.some((v) => near(r.gst, v))) return true;
  return r.gst < full[0] * 0.97;
}

/** 얼마나 잘 읽었나. 2 이상: 소계+세금+팁이 합계와 맞음(카드 전표는 합계+팁이 낸 금액과 맞음) */
export function readScore(text) {
  const r = parseReceipt(text);
  if (r.alert) return r.guessed.includes('total') ? 1 : 2; // 결제 알림에는 합계뿐이다
  const n = ['subtotal', 'gst', 'pst', 'tip'].filter((k) => r[k] !== null).length / 10;
  if (r.total === null) return n;
  return (!r.guessed.includes('total') && (r.subtotal === null ? r.tipped : isBalanced(r)) && taxOk(r) ? 2 : 1) + n;
}

/** 소계와 합계, GST 5%가 맞는데 팁이 1~3센트 어긋나면 팁을 잘못 읽은 것이다($3.25 → $3.26). 합계에 맞춘다 */
function exactTip(r, texts) {
  if (!r.subtotal || !r.total || !r.tip || r.pst) return r;
  // 합계가 확실하지 않으면(31.95를 31.05로 읽은 번이 섞였다) 다 더한 값과 3센트 안으로 맞는, 인쇄된 금액을 쓴다
  if (r.guessed.includes('total')) {
    const sum = r.subtotal + pct(r.subtotal, 0.05) + r.tip, all = [...new Set(texts.flatMap((t) => t.split('\n').flatMap(amounts)))].filter((v) => Math.abs(v - sum) <= 3);
    if (all.length === 1) r = { ...r, total: all[0], guessed: r.guessed.filter((k) => k !== 'total') };
  }
  const G = pct(r.subtotal, 0.05), T = r.total - r.subtotal - G, seen = (v) => texts.some((t) => t.split('\n').some((l) => amounts(l).includes(v)));
  if (!r.gst || Math.abs(r.gst - G) > 3 || Math.abs(T - r.tip) > 3 || (T === r.tip && r.gst === G) || (r.gst !== G && seen(r.gst) && !seen(G)) || r.guessed.includes('total')) return r;
  const guessed = r.guessed.filter((k) => k !== 'gst' && k !== 'tip'); if (!seen(G)) guessed.push('gst'); if (!seen(T)) guessed.push('tip');
  return { ...r, gst: G, tip: T, guessed };
}

/** 한 번에 다 맞게 읽지 못했어도, 여러 번에서 읽은 금액 가운데 소계 + GST 5% + 팁 = 합계가 1센트까지 맞는 조합이 있으면 그것이다 */
function agree(texts, rs) {
  if (rs.some((r) => r.pst)) return null;
  const all = new Set(texts.flatMap((t) => t.split('\n').filter((l) => !RE.suggested.test(l)).flatMap(amounts))), tips = new Set([null, ...rs.map((r) => r.tip).filter((v) => v > 0)]); let best = null;
  for (const S of all) for (const G of all) if (G >= 20 && Math.abs(G - S * 0.05) <= 1) for (const T of tips) if (all.has(S + G + (T || 0)) && (!best || S > best.subtotal || (S === best.subtotal && T))) best = { subtotal: S, gst: G, tip: T, total: S + G + (T || 0) };
  return best;
}

/** 여러 번 읽은 글자를 합친다. 앞뒤가 맞는 것이 있으면 그것을, 없으면 항목마다 가장 많이 나온 값을 쓰고 서로 다르면 확인 표시. */
export const mergeReads = (texts, today) => exactTip(mergeAll(texts, today), texts);
function mergeAll(texts, today) {
  const rs = texts.map((t) => parseReceipt(t, today)), sure = texts.findIndex((t) => readScore(t) >= 2);
  // 소계+세금과 똑같은 금액이 어느 번에든 인쇄된 것으로 읽혔으면 합계는 추정이 아니다
  const proven = (r) => { const sum = r.subtotal + r.gst + (r.pst || 0); return r.subtotal && r.gst && (r.total === null || r.total === sum) && !r.tip && near(r.gst, pct(r.subtotal, 0.05)) && !r.guessed.some((k) => ['subtotal', 'gst', 'pst'].includes(k)) && texts.some((t) => new RegExp(`(?<![\\d.,])${(sum / 100).toFixed(2).replace('.', '\\.')}(?!\\d)`).test(t)) ? { ...r, total: sum, guessed: r.guessed.filter((k) => k !== 'total') } : r; };
  if (sure >= 0) {
    // 금액이 맞은 번에 날짜나 이름이 빠졌으면 다른 번에서 가져온다
    const r = rs[sure], day = r.guessed.includes('date') && rs.find((x) => x.date && !x.guessed.includes('date'));
    return proven({ ...r, merchant: r.merchant || rs.map((x) => x.merchant).find(Boolean) || '', ...(day ? { date: day.date, guessed: r.guessed.filter((k) => k !== 'date') } : {}) });
  }
  const out = { ...rs[0] }, guessed = new Set(); const fit = agree(texts, rs);
  for (const k of ['subtotal', 'gst', 'pst', 'tip', 'total', 'date']) {
    const ok = rs.filter((r) => r[k] !== null && !(k === 'date' && r.guessed.includes('date')));
    const vals = ok.map((r) => r[k]), count = (v) => vals.filter((x) => x === v).length;
    if (!vals.length) { if (k === 'total' || k === 'date') guessed.add(k); continue; }
    const v = vals.reduce((a, b) => (count(b) > count(a) ? b : a));
    out[k] = v;
    if (count(v) < vals.length || ok.filter((r) => r[k] === v).every((r) => r.guessed.includes(k))) guessed.add(k);
  }
  // 소계와 합계를 서로 다른 번에 읽었어도 세금을 계산한다
  const f = fillTaxes(out, { hasTip: texts.some((t) => RE.tip.test(t)) });
  Object.assign(out, f.r); f.filled.forEach((k) => guessed.add(k));
  if (fit) { Object.assign(out, fit); for (const k of Object.keys(fit)) guessed.delete(k); }
  out.merchant = rs.map((r) => r.merchant).find(Boolean) || '';
  // 앞자리를 놓친 소계(35.20 → 5.20): 다 더해도 인쇄된 합계에 한참 모자란다. 합계에서 거꾸로 계산한 값과 끝자리가 같으면 그 값을, 아니면 비워 둔다
  if (out.total && out.subtotal && out.subtotal + (out.gst || 0) + (out.pst || 0) + (out.tip || 0) < out.total * 0.6) {
    const rest = out.total - (out.tip || 0), S = Math.round(rest / 1.05), same = !out.pst && S > 0 && String(S).endsWith(String(out.subtotal));
    out.subtotal = same ? S : null; out.gst = same ? rest - S : null; if (same) ['subtotal', 'gst'].forEach((k) => guessed.add(k)); else ['subtotal', 'gst'].forEach((k) => guessed.delete(k)); guessed.add('total');
  }
  if (!taxOk(out)) ['subtotal', 'gst', 'total'].forEach((k) => guessed.add(k));
  return proven({ ...out, guessed: [...guessed] });
}

/**
 * 한 사진에 같이 찍힌 항목 영수증과 카드 전표를 한 건으로. 소계와 세금은 항목 영수증에서, 팁과 낸 금액은 전표에서 가져온다.
 * pair: 확인할 것. 'slip'·'bill' = 그 장의 금액을 못 읽음, [항목, 전표] = 두 합계가 맞지 않음, null = 없음
 */
export function joinReceipts(list) {
  if (list.length < 2) return { ...list[0], pair: null };
  const words = /approved|auth|merchant copy|cardholder|customer copy|visa|master ?card|amex|debit|interac|tip/i;
  // 세금이 인쇄된 쪽이 항목 영수증. 전표의 세금은 추정한 값뿐이다
  const rank = (r) => (r.gst !== null && !r.guessed.includes('gst') ? 2 : 0) - (words.test(r.text || '') ? 1 : 0), top = (r) => r.total ?? Infinity;
  const [bill, ...rest] = [...list].sort((a, b) => rank(b) - rank(a) || (top(a) > top(b) ? 1 : top(a) < top(b) ? -1 : 0));
  const slip = rest.reduce((a, b) => ((b.total ?? -1) > (a.total ?? -1) ? b : a)), others = [bill, slip, ...rest];
  const out = { ...bill, pair: null, merchant: others.map((r) => r.merchant).find(Boolean) || '', card: slip.card || others.map((r) => r.card).find(Boolean) || '' };
  const drop = (k) => { out.guessed = out.guessed.filter((x) => x !== k); };
  const dated = others.find((r) => !r.guessed.includes('date')); if (dated) { out.date = dated.date; drop('date'); }
  if (slip.total === null) return { ...out, pair: 'slip' };
  const due = bill.total !== null ? settleTotal({ ...bill, printed: bill.total }) : bill.gst !== null ? sumOf(bill) : null;
  if (due === null) { drop('total'); return { ...out, tip: slip.tip, total: slip.total, pair: 'bill' }; }
  const more = slip.total - due;
  if (more < 0 || (more > due * 0.45 && slip.tip !== more)) return { ...out, total: due, pair: [due, slip.total] };
  out.total = slip.total; drop('total');
  if (more) { out.tip = (bill.tip || 0) + more; drop('tip'); if (slip.tip !== more) out.guessed = [...out.guessed, 'tip']; }
  return out;
}

/** 소계+세금+팁 = 실제로 낸 금액. 소계를 모르면 null. */
export const sumOf = (r) => (r.subtotal === null ? null : r.subtotal + (r.gst || 0) + (r.pst || 0) + (r.tip || 0));

/** 합계를 더한 값으로 맞춘다. 현금 반올림 정도의 차이면 인쇄된 값을 쓴다. */
export function settleTotal(r) {
  const s = sumOf(r), p = r.printed ?? null;
  if (s === null) return r.total;
  return p !== null && near(s, p) ? p : s;
}

/** 더한 합계가 영수증에 인쇄된 합계와 다른가. 인쇄된 뒤에 적은 팁은 정상이다. */
export function differsFromPrinted(r) {
  const s = sumOf(r), p = r.printed ?? null;
  return s !== null && p !== null && !near(s, p) && !near(s, p + (r.tip || 0));
}

/** 소계+세금+팁이 합계와 맞는가. 비교할 값이 없으면 null. */
export function isBalanced(r) {
  if (r.subtotal === null || r.total === null) return null;
  return near(r.subtotal + (r.gst || 0) + (r.pst || 0) + (r.tip || 0), r.total);
}

/** 전에 쓰던 카드와 비슷하게 생긴 숫자 하나만 다르면 그 카드로 본다. known: 다른 영수증들의 카드 번호, maybe: 읽었지만 확실하지 않은 번호들 */
export function sameCard(v, known, maybe = []) {
  if (!v) { const hit = [...new Set(known)].filter((k) => k && maybe.includes(k)); return hit.length === 1 ? hit[0] : ''; }
  if (known.includes(v)) return v;
  const like = [...new Set(known)].filter((k) => k && [...k].filter((c, i) => c !== v[i]).length === 1 && [...k].every((c, i) => c === v[i] || /^[035689]{2}$/.test(c + v[i])));
  return like.length === 1 ? like[0] : v;
}

/** 결제 카드 번호의 뒤 4자리. 없으면 ''. 전체 번호가 찍혀 있어도 4자리만 남긴다. */
export function cardOf(lines) {
  const use = lines.filter((l) => /\bpan\b/i.test(l) || !/points|reward|loyalty|member|gift|stamp|discount|coupon|\bfree\b|\b(aid|auth|ref|seq|trace|term(inal)?|invoice|exp(iry)?|merchant|store|tel|phone)\b/i.test(l));
  // ****1234, XXXX XXXX XXXX 1234 (TJ MAXX 1234 같은 가게 이름은 제외)
  const masked = /(?:(?<![A-Za-z])[xX]|[*•·#])[\s-]?(?:[*xX•·#][\s-]?)+(\d{4})(?!\d)/;
  for (const l of use) { const m = l.match(masked) || l.match(/ending\s+(?:in|with)?\s*(\d{4})(?!\d)/i); if (m) return m[1]; }
  // 가려진 부분을 글자로 잘못 읽은 경우: 카드 이름이 있는 줄의 마지막 4자리
  for (const l of use) {
    if (!/visa|master\s?card|amex|american express|interac|debit|credit|\bcard\b|\bacct\b|account/i.test(l)) continue;
    const c = [...l.matchAll(/(?<![\d.,$/:-]|\d\s?[.,]\s?)(?:\d{12})?(\d{4})(?![\d.,/:-])/g)].map((m) => m[1]).filter((d) => !/^20[2-3]\d$/.test(d));
    if (c.length) return c.at(-1);
  }
  return '';
}

/** 로고나 얼룩을 글자로 잘못 읽은 줄인가: 'EE Re oa', 'WAAR SD oF' */
export const isJunk = (s) => { if (/^\W*[a-z]{1,2}[o0]?\d{1,3}\s*[-=~—–/]/i.test(s) || /\d:\d\d\s*[ap]\.?m\b|^\W*(ticket|visa|receipt)\b\W*(#|\d|credit|debit)/i.test(s)) return true; const w = s.match(/[a-z]+/gi) || []; return w.every((x) => x.length < 3) || w.some((x) => /^[a-z]{1,2}[A-Z]{1,2}$/.test(x) || (x.match(/[a-z](?=[A-Z])/g) || []).length > 1); };

/** 주문 메일에서 '수량' 바로 위에 있는 상품 이름을 뺀 글. 첫 줄은 가게 이름일 수 있어, 상품 줄이 하나뿐이면 남긴다 */
export function noItems(text) {
  const { ls, drop } = itemLines(text);
  return ls.filter((_, i) => !drop.has(i)).join('\n');
}
/** 저장된 가게 이름이 사실은 수량 위의 상품 이름인지 */
export function isItem(text, name) {
  const { ls, drop } = itemLines(text);
  return !!name && [...drop].some((i) => ls[i].includes(name));
}
function itemLines(text) {
  const ls = text.split('\n').filter((l) => l.trim()), drop = new Set();
  ls.forEach((l, i) => { if (!/^\W*(qty|quantity)\b/i.test(l)) return; const up = []; for (let k = i - 1; k >= 0 && up.length < 3 && !amounts(ls[k]).length; k--) up.push(k); if (up.length > 1 || (up.length && up[0] > 0)) up.forEach((k) => drop.add(k)); });
  return { ls, drop };
}

function merchantOf(from) {
  // 가게 이름은 상품과 수량보다 위에 있다
  const kept = noItems(from.join('\n')).split('\n'), q = kept.findIndex((l) => /^\W*(qty|quantity)\W*\d/i.test(l)), lines = q < 0 ? kept : kept.slice(0, q);
  const all = lines.slice(0, 6).filter((l) =>
    (l.match(/[a-z]/gi) || []).length >= 4 && !amounts(l).length &&
    !/receipt|welcome|thank|invoice|^\W*(in|on)[- ]?(store|line)\b|^\W*(dine|eat)[- ]?in\b|^\W*(take[- ]?(out|away)|to[- ]?go|pick[- ]?up|delivery|online order)\b|^\d+\s|^\W*(qty|quantity|inbox|subject|from|to|total items?\b|order\W*([i1l][d0o]|no|number|#|\d+|summary|confirm\w*)|payment method)\b|\d{1,2}[:/]\d\d[:/]\d\d|^\d{1,2}:\d\d\b|\b(tel|phone|www|gst|table|server)\b/i.test(l) &&
    // 주소 줄
    !/\b[a-z]\d[a-z]\s?\d[a-z]\d\b|,\s*(bc|ab|on|qc)\b|^(space|unit|suite)\s+#?\d/i.test(l));
  const ok = all.find((l) => !isJunk(l)) || '';
  return ok ? ok.replace(/(?<=[a-z]{3}.*)\s*\([^)]*\)?.*$/i, '').replace(/^[^a-z0-9]+|[^a-z0-9.!)]+$/gi, '').slice(0, 40) : '';
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function iso(y, m, d) {
  y = +y; m = +m; d = +d;
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}
export function parseDate(text, today) {
  const c = [];
  for (const m of text.matchAll(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) c.push(iso(m[1], m[2], m[3]));
  for (const m of text.matchAll(/\b([a-z]{3})[a-z]*\.?\s*(\d{1,2})(?:st|nd|rd|th)?,?\s*'?(20\d{2}|\d{2})\b/gi))
    c.push(iso(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2]));
  for (const m of text.matchAll(/\b(\d{1,2})[-\s]([a-z]{3})[a-z]*\.?[-,\s]+(20\d{2}|\d{2})\b/gi))
    c.push(iso(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]));
  // 12/28/26: 월/일 우선, 안 되거나 미래면 일/월
  for (const m of text.matchAll(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2}|\d{2})\b/g))
    c.push(iso(m[3], m[1], m[2]), iso(m[3], m[2], m[1]));
  return c.find((d) => d && d <= today) || null;
}
