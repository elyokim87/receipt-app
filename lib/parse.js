// 영수증 글자에서 금액을 뽑는다. 금액은 모두 정수 센트.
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

export function parseReceipt(text, today = today0()) {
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
    let a = amounts(line);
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

  else {
    const paid = lines.filter((l) => RE.paid.test(l) && !RE.suggested.test(l) && !RE.notTotal.test(l)).map((l) => amounts(l).at(-1)).filter((v) => v > 0);
    if (paid.length) { r.total = Math.max(...paid); guessed.push('total'); }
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

  const splitTax = (v) => {
    const s = r.subtotal;
    if (s && near(v, Math.round(s * 0.12))) {
      r.gst = Math.round(s * 0.05); r.pst = v - r.gst; guessed.push('gst', 'pst');
      return true;
    }
    if (s && near(v, Math.round(s * 0.05))) { r.gst = v; guessed.push('gst'); return true; }
    return false;
  };
  if (r.gst === null && r.pst === null && found.tax.length) {
    if (!splitTax(found.tax[0])) { r.gst = found.tax[0]; guessed.push('gst'); }
  }
  if (r.subtotal !== null && r.total !== null) {
    const left = r.total - r.subtotal - (r.gst || 0) - (r.pst || 0) - (r.tip || 0);
    if (left > 2) {
      if (r.gst === null && r.pst === null && splitTax(left)) { /* 세금으로 채움 */ }
      else if (r.gst !== null && r.pst === null && near(left, Math.round(r.subtotal * 0.07))) {
        r.pst = left; guessed.push('pst');
      } else if (r.gst !== null && near(r.gst, Math.round(r.subtotal * 0.05)) && !lines.some((l) => RE.tip.test(l)) && misread(r.total, r.total - left)) {
        r.total -= left; guessed.push('total');
      } else if (r.tip === null && left <= r.subtotal * 0.4) { r.tip = left; guessed.push('tip'); }
    }
  } else if (r.subtotal === null && r.total !== null && (r.gst !== null || r.pst !== null)) {
    r.subtotal = r.total - (r.gst || 0) - (r.pst || 0) - (r.tip || 0);
    guessed.push('subtotal', ...['gst', 'pst'].filter((k) => r[k] !== null)); // 비교할 소계가 없어 확인할 수 없다
  }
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
  return { ...r, date: date || today, merchant: merchantOf(lines), card: cardOf(lines), guessed: [...new Set(guessed)] };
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

/** 얼마나 잘 읽었나. 2 이상: 소계+세금+팁이 합계와 맞음 */
export function readScore(text) {
  const r = parseReceipt(text);
  const n = ['subtotal', 'gst', 'pst', 'tip'].filter((k) => r[k] !== null).length / 10;
  if (r.total === null) return n;
  return (!r.guessed.includes('total') && isBalanced(r) && taxOk(r) ? 2 : 1) + n;
}

/** 여러 번 읽은 글자를 합친다. 앞뒤가 맞는 것이 있으면 그것을, 없으면 항목마다 가장 많이 나온 값을 쓰고 서로 다르면 확인 표시. */
export function mergeReads(texts, today) {
  const rs = texts.map((t) => parseReceipt(t, today)), sure = texts.findIndex((t) => readScore(t) >= 2);
  if (sure >= 0) return rs[sure];
  const out = { ...rs[0] }, guessed = new Set();
  for (const k of ['subtotal', 'gst', 'pst', 'tip', 'total', 'date']) {
    const ok = rs.filter((r) => r[k] !== null && !(k === 'date' && r.guessed.includes('date')));
    const vals = ok.map((r) => r[k]), count = (v) => vals.filter((x) => x === v).length;
    if (!vals.length) { if (k === 'total' || k === 'date') guessed.add(k); continue; }
    const v = vals.reduce((a, b) => (count(b) > count(a) ? b : a));
    out[k] = v;
    if (count(v) < vals.length || ok.filter((r) => r[k] === v).every((r) => r.guessed.includes(k))) guessed.add(k);
  }
  out.merchant = rs.map((r) => r.merchant).find(Boolean) || '';
  if (!taxOk(out)) ['subtotal', 'gst', 'total'].forEach((k) => guessed.add(k));
  return { ...out, guessed: [...guessed] };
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

/** 결제 카드 번호의 뒤 4자리. 없으면 ''. 전체 번호가 찍혀 있어도 4자리만 남긴다. */
export function cardOf(lines) {
  const use = lines.filter((l) => !/points|reward|loyalty|member|gift|\b(aid|auth|ref|seq|trace|term(inal)?|invoice|exp(iry)?|merchant|store|tel|phone)\b/i.test(l));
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
export const isJunk = (s) => { const w = s.match(/[a-z]+/gi) || []; return w.every((x) => x.length < 3) || w.some((x) => /^[a-z]{1,2}[A-Z]{1,2}$/.test(x)); };

function merchantOf(lines) {
  const all = lines.slice(0, 6).filter((l) =>
    (l.match(/[a-z]/gi) || []).length >= 4 && !amounts(l).length &&
    !/receipt|welcome|thank|invoice|^\W*(in|on)[- ]?(store|line)\b|^\W*(dine|eat)[- ]?in\b|^\W*(take[- ]?(out|away)|to[- ]?go|pick[- ]?up|delivery|online order)\b|^\d+\s|\b(tel|phone|www|gst|table|server)\b/i.test(l) &&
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
