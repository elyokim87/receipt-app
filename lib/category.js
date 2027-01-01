import { isJunk } from './parse.js';
// 지출 카테고리. 가게 이름과 품목 글자, 세금 모양을 보고 고른다. 모두 폰 안에서만 한다.
export const CATS = [
  { id: 'shop', name: '쇼핑', emoji: '🛍️' },
  { id: 'food', name: '외식(카페)', emoji: '🍽️' },
  { id: 'grocery', name: '장보기', emoji: '🛒' },
  { id: 'living', name: '생활비', emoji: '🔧' },
];
export const NONE = { id: '', name: '미분류', emoji: '❔' };
export const catOf = (id) => CATS.find((c) => c.id === id) || NONE;

// 이름만으로 확실한 가게. !가 붙은 이름은 흔한 단어라 영수증 맨 위에 있을 때만 믿는다
const BRANDS = {
  shop: `coach|kate spade|michael kors|tory burch|louis vuitton|gucci|prada|chanel|hermes|burberry|holt renfrew|nordstrom|hudson's bay|winners|marshalls|homesense|simons|aritzia|lululemon|uniqlo|zara|h&m|old navy|banana republic|!gap|!guess|!roots|!aldo|!express|!mango|!cos|!boss|!target|!apple|apple store|nike|adidas|foot locker|sport chek|sportchek|arc'teryx|patagonia|the north face|levi's|tommy hilfiger|calvin klein|ralph lauren|sephora|pandora|swarovski|tiffany|best buy|staples|ikea|indigo|chapters|muji|miniso|michaels|toys r us|toysrus|value village|amazon|the source|memory express|structube|bath & body works|victoria's secret|garage clothing|dynamite|ardene|urban outfitters|anthropologie|footwear`,
  food: `starbucks|tim hortons|mcdonald's|a&w|wendy's|burger king|subway|kfc|popeyes|triple o's|white spot|earls|cactus club|joey|the keg|browns socialhouse|jj bean|blenz|waves coffee|!breka|cafe artigiano|49th parallel|nando's|chipotle|domino's|pizza hut|panago|freshslice|boston pizza|denny's|cora|swiss chalet|dairy queen|jollibee|chatime|gong cha|coco fresh tea|tiger sugar|the alley|krispy kreme|uber eats|ubereats|doordash|skip the dishes|skipthedishes|fantuan|paris baguette|theventi|the venti|mega coffee|compose coffee|tous les jours|sushi|ramen|izakaya|haidilao`,
  grocery: `save on foods|save-on-foods|safeway|superstore|real canadian|loblaws|no frills|nofrills|walmart|costco|t&t supermarket|t & t|h-mart|h mart|hmart|hannam|whole foods|thrifty foods|iga|buy-low|buy low foods|freshco|sobeys|metro|urban fare|choices markets|stong's|nesters|city avenue market|kin's farm|persia foods|osaka supermarket|price smart|pricesmart|langley farm|galleria supermarket|instacart|bulk barn|m&m food|meinhardt|donald's market|sunrise market|bc liquor|bcliquor|liquor store`,
  living: `petro-canada|petro canada|esso|chevron|!shell|!husky|!mobil|co-op gas|canco|centex|canadian tire|jiffy lube|mr. lube|mr lube|midas|kal tire|kal-tire|fountain tire|ok tire|valvoline|speedy glass|minit-tune|lordco|impark|easypark|indigo park|paybyphone|precise parklink|translink|compass card|bc ferries|bcferries|icbc|autoplan|evo car|modo co|shoppers drug mart|london drugs|rexall|pharmasave|home depot|home hardware|rona|lowe's|dollarama|dollar tree|bc hydro|fortisbc|telus|rogers|fido|koodo|freedom mobile|shaw cable|canada post|lifelabs|great clips|goodlife fitness|petsmart|pet valu|bosley's`,
};
// [무게, 낱말들]. 서로 다른 낱말마다 더한다
const WORDS = {
  shop: [[2, 'boutique|apparel|clothing|clothes|shoes?|sneakers?|handbags?|wallet|jewell?e?ry|fashion|leather|dress|jacket|jeans|electronics|cosmetics|bookstore'], [1, 'associate|exchange|outlet|style|sku|gift receipt|merchandise']],
  food: [[2, 'restaurant|fries|sandwich(?:es)?|sando|caf[eé]|coffee|espresso|latte|americano|cappuccino|bistro|grill|noodles?|pho|pizza|burgers?|bakery|dine in|dine-in|take ?out|gratuity|brunch|appetizers?|bubble tea|milk tea|tapas|steakhouse|taqueria|bbq|barbecue|diner|matcha|tapioca|boba|smoothie|lemonade|(?:less|no|regular|half) (?:ice|sugar)|(?:ice|sugar) \\d{1,3} ?%'], [1, 'server|table|guests?|kitchen|pub|bar|tea|lunch|dinner|tip|covers']],
  grocery: [[2, 'supermarket|grocery|groceries|produce|foods|net wt|butcher|farm market|liquor'], [1, 'market|kg|milk|eggs?|bread|bananas?|apples?|onions?|rice|chicken|beef|pork|tofu|yogurt|cheese|kimchi|bottle deposit|eco fee']],
  living: [[3, 'oil change|unleaded|gasoline|diesel|pump|fuel|litres?|liters?|tires?|brakes?|auto|automotive|autobody|auto body|car wash|mechanic|collision|windshield|parking|parkade|pharmacy|prescription|dental|dentist|clinic|optometry|veterinary|salon|barber|haircut|laundry|laundromat|dry clean(?:ing|ers?)?|plumbing|locksmith|hydro|insurance|storage'], [1, 'labou?r|vehicle|odometer|wireless|internet|transit|hardware|fitness|rent']],
};
// 이 이름은 가게가 아니라 가게가 들어 있는 건물
const MALLS = /\b(mall|shopping cent(re|er)|town cent(re|er)|premium outlets?|oakridge( park| cent(re|er))?|metrotown|metropolis|pacific cent(re|er)|richmond cent(re|er)|park royal|coquitlam cent(re|er)|lougheed|brentwood|aberdeen cent(re|er)|mcarthurglen|tsawwassen mills|willowbrook|lansdowne|guildford|sevenoaks|highstreet)\b/i;

const plain = (s) => ` ${String(s).toLowerCase().replace(/['’`.]/g, '').replace(/[^a-z0-9é&]+/g, ' ').trim()} `;
// 인식이 자주 헷갈리는 글자를 하나로 본다
const fold = (s) => plain(s).replace(/0/g, 'o').replace(/[1i|]/g, 'l');
const LIST = Object.entries(BRANDS).flatMap(([cat, s]) => s.split('|').map((b) => {
  const top = b[0] === '!', name = b.replace('!', '');
  return { cat, name, top: top || fold(name).trim().length < 5, key: fold(name) };
})).sort((a, b) => b.key.length - a.key.length);
const RULES = Object.entries(WORDS).flatMap(([cat, ws]) => ws.map(([w, s]) => ({ cat, w, re: new RegExp(`(?<![a-z0-9])(?:${s})(?![a-z0-9])`, 'gi') })));

export const isMall = (merchant) => MALLS.test(merchant || '');
export const merchantKey = (m) => (isMall(m) ? '' : fold(m || '').replace(/ (?:\d+|lnc|ltd|corp|co|canada) /g, ' ').replace(/ /g, ''));

const headOf = (text, merchant) => fold(`${merchant}\n${text.split('\n').filter((l) => l.trim()).slice(0, 7).join('\n')}`);
const POST = LIST.find((b) => b.name === 'canada post');
/** 우체국 로고는 CANADA POSTES / POST CANADA 로 엇갈려 있고, 다른 가게 안에 있기도 하다 */
function isPost(all, head) {
  if (LIST.some((b) => b !== POST && !b.top && head.includes(b.key) && !/shoppers|pharmasave|rexall|london drugs/.test(b.name))) return false;
  return /(?<!petro )cana[a-z]a post(es?)? | post(es?)? cana[a-z]a /.test(head) || /canadapost|postescanada| (xpresspost|lettermall|postal outlet|comptolr postal|(regular|expedlted) parcel) /.test(all);
}
/** 한 글자까지 틀려도 같은 이름으로 본다 */
function almost(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
}

/** 가게 이름을 바로잡는다. 뭉개졌거나 다른 이름을 읽었을 때만 아는 가게 이름으로 바꾼다 */
export function storeName(text, merchant = '') {
  const all = fold(text), head = headOf(text, merchant), mine = fold(merchant);
  if (isPost(all, head)) return 'Canada Post';
  if (merchant && LIST.some((b) => mine.includes(b.key))) return merchant;
  const words = head.trim().split(' ');
  for (const b of LIST) {
    const k = b.key.trim(), n = k.split(' ').length;
    if (b.top || k.replace(/ /g, '').length < 8) continue;
    if (words.some((_, i) => almost(words.slice(i, i + n).join(' '), k))) return b.name.toUpperCase();
  }
  const known = LIST.find((b) => !b.top && head.includes(b.key));
  return known && (!merchant || isJunk(merchant) || isMall(merchant)) ? known.name.toUpperCase() : merchant;
}

/** 글자 속의 아는 가게. 없으면 null */
export function findBrand(text, merchant = '') {
  const all = fold(text), head = headOf(text, merchant);
  if (isPost(all, head)) return POST;
  return LIST.find((b) => head.includes(b.key)) || LIST.find((b) => !b.top && all.includes(b.key)) || null;
}

/** 종이 무늬에서 읽은 글자 속의 상표. 엉뚱한 글자가 많아 확실한 이름만 본다 */
export const findMark = (text) => { const t = fold(text), b = LIST.find((x) => !x.top && t.includes(x.key)); return b ? b.name : null; };

/** 사용자가 같은 가게에 직접 골라 준 카테고리. 가장 최근 것을 따른다 */
export function learned(receipts, merchant) {
  const k = merchantKey(merchant); if (k.length < 3) return null;
  const hit = receipts.filter((r) => r.catAt && r.cat && merchantKey(r.merchant) === k).sort((a, b) => b.catAt - a.catAt)[0];
  return hit ? hit.cat : null;
}

/** {cat, brand, sure}. 알 수 없으면 cat은 '' */
export function classify(text, r = {}) {
  const brand = findBrand(text, r.merchant);
  const score = { shop: 0, food: 0, grocery: 0, living: 0 };
  for (const { cat, w, re } of RULES) score[cat] += w * new Set((`${r.merchant || ''}\n${text}`.toLowerCase().match(re) || [])).size;
  // 대형 마트의 주유소 영수증
  if (brand && !(brand.cat === 'grocery' && score.living >= 6)) return { cat: brand.cat, brand: brand.name, sure: true };
  const tax = (v, p) => r.subtotal > 0 && v > 0 && Math.abs(v - r.subtotal * p) <= 2;
  if (r.tip > 0) score.food += 2;
  // BC: 물건은 GST+PST, 식료품은 거의 면세
  else if (tax(r.gst, 0.05) && tax(r.pst, 0.07)) score.shop += 1;
  else if (r.subtotal > 0 && r.gst > 0 && r.gst < r.subtotal * 0.04) score.grocery += 1;
  const [a, b] = Object.entries(score).sort((x, y) => y[1] - x[1]);
  // 무엇을 샀는지 분명하지 않은 쇼핑몰 영수증은 쇼핑
  if (a[1] < 2 && (isMall(r.merchant) || isMall(text.split('\n').slice(0, 8).join('\n')))) return { cat: 'shop', brand: null, sure: false };
  return { cat: a[1] > b[1] ? a[0] : '', brand: null, sure: a[1] - b[1] >= 3 };
}

/** 카테고리별 합계. 정해진 순서로, 금액이 있는 것만. pct의 합은 항상 100 */
export function breakdown(receipts) {
  const rows = [...CATS, NONE].map((c) => {
    const rs = receipts.filter((r) => r.total !== null && catOf(r.cat).id === c.id);
    return { ...c, count: rs.length, total: rs.reduce((s, r) => s + r.total, 0) };
  }).filter((x) => x.count);
  const sum = rows.reduce((s, x) => s + Math.max(0, x.total), 0);
  for (const x of rows) { x.share = sum ? Math.max(0, x.total) / sum : 0; x.pct = Math.floor(x.share * 100); }
  let left = sum ? 100 - rows.reduce((s, x) => s + x.pct, 0) : 0;
  for (const x of [...rows].sort((a, b) => (b.share * 100 - b.pct) - (a.share * 100 - a.pct))) if (left > 0) { x.pct++; left--; }
  return rows;
}
