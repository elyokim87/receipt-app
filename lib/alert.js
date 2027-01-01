// 카드사 결제 알림 문자: "…, you spent $12.34 at SQ *MAPLE CAFE with your card ending in 1234."
// 한 문장이 여러 줄로 끊겨 있으므로 줄을 이어서 금액, 가게, 카드 번호를 찾는다.
const P = String.raw`(?:CAD?\s?)?[$S]\s?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(?!\d)(?:\s?CAD)?`;
const PAY = 'spent|paid|charged?|purchase|transaction|payment|pre-?authori[sz]ation';
const FORMS = [
  new RegExp(String.raw`\b(?:${PAY})\b[^.$]{0,40}?${P}\s+(?:was\s+\w+\s+)?(?:at|to|with|from|@)\s+(?=(?<shop>.{2,70}))`, 'gi'),
  new RegExp(String.raw`${P}\s+(?:was\s+|has\s+been\s+)?(?:${PAY}|made|approved|authori[sz]ed)\b[^.$]{0,30}?\s(?:at|to|from|@)\s+(?=(?<shop>.{2,70}))`, 'gi'),
  new RegExp(String.raw`\b(?:${PAY})\b[^.$]{0,30}?\s(?:at|to|from|@)\s+(?<shop>[^$]{2,50}?)\s+(?:for|of)\s+${P}`, 'gi'),
];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** 가게 이름 뒤에 이어지는 말을 떼고, 결제 대행사 표시(SQ *, TST*)와 지점 번호를 뺀다 */
function shopOf(s) {
  const cut = s.split(/\s+(?:with|using|on|via|ending|was|has|is|from|for|if|by|and your)\s|[.!;](?:\s|$)|,\s|\s\d{1,2}:\d\d/)[0];
  return cut.replace(/^(?:(?:SQ|TST|SP|PP|PAYPAL|DD|EB)\s*[^A-Za-z0-9\s]+\s*|SQ\s+)/i, '').replace(/\s*#\s?\d+.*$/, '').replace(/^[^a-z0-9]+|[^a-z0-9)!]+$/gi, '').slice(0, 40);
}
/** 문자에는 연도 없이 'Dec 31'만 나온다. 오늘이나 그 전의 가장 가까운 날로 본다. 알림 문장 안의 날짜가 먼저, 없으면 바로 위에 적힌 날짜 */
function dayOf(s, today, at) {
  const all = [...s.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?!\d|[:.]\d)/gi)], first = all.find((m) => m.index > at);
  for (const m of [first, ...all.filter((m) => m.index < at).reverse()].filter(Boolean)) {
    const md = `${String(MON.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`, y = +today.slice(0, 4), d = `${md > today.slice(5) ? y - 1 : y}-${md}`;
    if (!Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return d;
  }
  return null;
}

/** {total, merchant, card, date, many: 금액이 다른 알림이 여럿} 또는 결제 알림이 아니면 null */
export function parseAlert(text, today) {
  // 소계나 세금이 금액과 함께 찍혀 있으면 영수증이다
  if (/^.*\b(sub\s?-?total|gst|hst|pst|qst)\b.*\d[.,]\d\d/im.test(text)) return null;
  const s = text.replace(/\s+/g, ' ').trim(), hits = [];
  for (const re of FORMS) {
    for (const m of s.matchAll(re)) {
      const [a, b] = m.slice(1).filter((v, i, all) => v !== undefined && v !== m.groups.shop), total = +a.replace(/,/g, '') * 100 + +b, merchant = shopOf(m.groups.shop);
      // 거절, 환불, 입금은 쓴 돈이 아니다
      const end = m.index + m[0].length, near = s.slice(Math.max(0, m.index - 30), m.index).split(/[.!]\s/).at(-1) + s.slice(m.index, end) + s.slice(end, end + 120).split(/[.!](?:\s|$)/)[0]; // 그 문장만
      if (!total || (merchant.match(/[a-z]/gi) || []).length < 2 || /^(your|you|this|the card)\b/i.test(merchant) || /declin|refund|credited|received|deposit|unsuccessful/i.test(near)) continue;
      hits.push({ total, merchant, at: m.index });
    }
    if (hits.length) break;
  }
  if (!hits.length) return null;
  const hit = hits.at(-1); // 문자는 아래가 최신
  const cards = [...s.matchAll(/(?:ending\s+(?:in|with)?|ends\s+(?:in|with)|card\s*(?:no\.?|number|#)?|[*•xX]{2,})\s*[*•xX.]*\s*(\d{4})(?!\d)/gi)];
  const card = (cards.find((m) => m.index > hit.at) || cards.at(-1))?.[1] || '';
  return { total: hit.total, merchant: hit.merchant, card, date: dayOf(s, today, hit.at), many: new Set(hits.map((h) => h.total)).size > 1 };
}
