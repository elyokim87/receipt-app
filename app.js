import * as db from './lib/db.js';
import * as F from './lib/folders.js';
import { parseReceipt, NO_SHOP, sameCard, withHead, mergeReads, joinReceipts, readScore, cardOf, isBalanced, sumOf, settleTotal, differsFromPrinted, isJunk, isItem, fillTaxes, noItems } from './lib/parse.js';
import { isScreen, isDarkShot, detectCorners, findPaper, flatten, unflatten, toGray, toRGBA, fullCorners, faintMarks } from './lib/scan.js';
import { bendOf, unbend } from './lib/bend.js';
import { parseAlert } from './lib/alert.js';
import { cutSides, fitText, isReceipt, keepPaper, trimTo } from './lib/trim.js';
import { readText, readParts, readMarks } from './lib/ocr.js';
import { CATS, catOf, classify, findMark, learned, isMall, merchantKey, breakdown, storeName } from './lib/category.js';
import { exportBackup, importBackup } from './lib/backup.js';
import { periods, byDate, imageFiles, pdfFile } from './lib/share.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app'), dlg = $('#dlg');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const uid = () => crypto.randomUUID();
const money = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-CA', { minimumFractionDigits: 2 });
const plain = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2));
const cents = (s) => { const v = parseFloat(String(s).replace(/[^\d.-]/g, '')); return Number.isFinite(v) ? Math.round(v * 100) : null; };
const FIELDS = [['subtotal', '소계'], ['gst', 'GST/HST'], ['pst', 'PST'], ['tip', '팁'], ['total', '합계']];
const EMOJI = [...'🧾💼🏢🚗⛽🅿️🍽️☕🛒🏠💡📱💻🛠️📦✈️🏨🚌👕💊🏥🐶👶🎓📚🎬🎁💄💇🏋️🏦💳📈❤️⭐📁'.matchAll(/\p{Extended_Pictographic}\uFE0F?/gu)].map((m) => m[0]);

const S = { folders: [], receipts: [], saveTo: null, lastBackup: null };
const folder = (id) => S.folders.find((f) => f.id === id);
const receipt = (id) => S.receipts.find((r) => r.id === id);
const label = (f) => `${f.emoji} ${f.name}`;
const go = (h) => { if (location.hash === h) render(); else location.hash = h; };
const needsCheck = (r) => !r.checked && !r.pending && (!r.sure || !!r.pair || r.guessed.some((k) => k !== 'date') || isBalanced(r) === false || differsFromPrinted(r));

const ICONS = {
  cam: '<path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.7l1.3-2h7l1.3 2h1.7A2.5 2.5 0 0 1 21 8.5v8a2.5 2.5 0 0 1-2.500 2.500h-13A2.500 2.500 0 0 1 3 16.500z"/><circle cx="12" cy="12.300" r="3.700"/>',
  album: '<rect x="3.500" y="4.500" width="17" height="15" rx="2.500"/><circle cx="9" cy="9.800" r="1.600"/><path d="m4 17 5-4.200 3.600 3 3-2.400 4.900 4"/>',
  folder: '<path d="M3.500 7a2 2 0 0 1 2-2h3.600l2 2.300h7.400a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  back: '<path d="m14.500 5-7 7 7 7"/>', down: '<path d="m6 9.500 6 6 6-6"/>', up: '<path d="m6 14.500 6-6 6 6"/>', plus: '<path d="M12 5.500v13M5.500 12h13"/>', search: '<circle cx="10.800" cy="10.800" r="6.300"/><path d="m15.500 15.500 4.500 4.500"/>',
};
const icon = (n, size = 26) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const backBtn = (what, name, id = '') => `<button class="icon back" data-act="${what}" data-id="${esc(id)}" aria-label="${name}">${icon('back')}</button>`;
const saveInto = () => `<span>${esc(label(folder(S.saveTo)))}에 저장</span>${icon('down', 18)}`;
/** 모든 화면 아래에 있는 막대. here: 이 폴더에 저장하며 찍는다 */
const dock = (caption, here = '') => `<nav class="dock"><div>
    <button data-act="${here ? 'albumHere' : 'album'}" data-id="${esc(here)}">${icon('album')}앨범</button>
    <button class="snap" data-act="${here ? 'camHere' : 'native'}" data-id="${esc(here)}"><i>${icon('cam', 32)}</i><span>${esc(caption)}</span></button>
    <button data-act="folders">${icon('folder')}폴더</button></div></nav>`;

let toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2800); }
const oops = (m) => (e) => { console.error(e); toast(e?.name === 'QuotaExceededError' ? '폰 저장 공간이 부족해요' : m); };
const save = (r) => db.put('receipts', r).catch(oops('저장하지 못했어요'));

/* ---------- 화면 전환 ---------- */
let cleanup = null;
function render() {
  cleanup?.(); cleanup = null;
  if (dlg.open) dlg.close();
  const [, v, id] = location.hash.split('/');
  if (v === 'folders') folderList();
  else if (v === 'f' && folder(id)) receiptList(id);
  else if (v === 'r' && receipt(id)) detail(id);
  else if (v === 'crop' && receipt(id)) crop(id);
  else if (v === 'cam') camera();
  else home();
  scrollTo(0, 0);
}

/* ---------- 첫 화면 ---------- */
// 아이폰 기본 카메라는 버튼을 눌러야만 열 수 있어서, 찍기 버튼을 아래 가운데에 둔다
function home() {
  app.innerHTML = `<section class="page home"><header><button class="pill" data-act="saveTo">${saveInto()}</button><button class="text" data-act="quick">빠르게 찍기</button><button class="icon" data-act="search" aria-label="영수증 찾기">${icon('search')}</button></header>
    <div id="recent"></div>${dock('영수증 찍기')}</section>`;
  drawHome();
}
// 위에서 고른 폴더(안에 든 폴더까지)만 보여 준다
function drawHome() {
  const now = new Date(), m = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const ids = F.withDescendants(S.folders, S.saveTo), mine = S.receipts.filter((r) => ids.includes(r.folderId)), name = esc(folder(S.saveTo).name);
  const spent = mine.filter((r) => r.date.startsWith(m)).reduce((n, r) => n + (r.total || 0), 0), list = mine.sort(newest).slice(0, 5);
  $('#recent').innerHTML = `<div class="sum"><span class="muted">${name}, ${now.getMonth() + 1}월에 쓴 돈</span><strong class="num">${money(spent)}</strong></div>
    ${list.length ? `<h2>최근 영수증</h2><div class="list">${list.map((r) => recRow(r)).join('')}</div>` : S.receipts.length ? `<p class="empty">${name} 폴더에는 아직 영수증이 없어요.</p>` : '<p class="empty">아직 영수증이 없어요.<br>아래 버튼으로 첫 영수증을 찍어 보세요.</p>'}`;
}

/* ---------- 앱 카메라 (빠르게 찍기) ---------- */
function camera() {
  app.innerHTML = `<section class="cam">
    <div class="bar"><button class="pill" data-act="cam" aria-label="처음으로">${icon('back', 22)}</button><button class="pill" data-act="saveTo">${saveInto()}</button></div>
    <div class="view"><video playsinline muted autoplay></video><div class="msg" hidden></div></div>
    <div class="ctl"><button data-act="album">${icon('album')}앨범</button>
      <button class="shutter" data-act="shutter" aria-label="촬영" disabled></button>
      <button data-act="folders">${icon('folder')}폴더</button></div></section>`;
  const video = $('video'), msg = $('.msg');
  let stream = null, gone = false, starting = false;
  const stop = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };
  const start = async () => {
    if (stream || starting || gone) return;
    starting = true;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
      if (gone || document.hidden) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s; video.srcObject = s; msg.hidden = true;
      s.getVideoTracks()[0].onended = () => { stream = null; if (!document.hidden) start(); };
      await video.play().catch(() => {});
      const b = $('.shutter'); if (b && !gone) b.disabled = false;
    } catch (e) {
      console.error(e);
      if (gone) return;
      msg.hidden = false;
      msg.innerHTML = `카메라를 켤 수 없어요. 권한을 허용하거나 아이폰 기본 카메라로 찍어 주세요.<br><button class="btn" data-act="native">기본 카메라로 찍기</button>`;
    } finally { starting = false; }
  };
  const vis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', vis);
  cleanup = () => { gone = true; stop(); document.removeEventListener('visibilitychange', vis); };
  start();
}

/** 그 시각의 이 폰 날짜 */
const dayOf = (t) => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
let capturing = false;
async function capture(src, w, h) {
  if (capturing) return;
  if (!w || !h) return toast('카메라가 준비되는 중이에요');
  capturing = true;
  try {
    const k = Math.min(1, 4032 / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    $('#busy').hidden = false;
    await new Promise((r) => setTimeout(r, 30));
    const px = pixels(c), found = detectCorners(px), made = await scan(px, found.corners, found.papers);
    // 보정은 최대 화질로 하고, 원본은 저장 공간을 아끼려고 조금 줄여 보관한다
    const s = Math.min(1, 3000 / Math.max(c.width, c.height)), keep = document.createElement('canvas');
    keep.width = Math.round(c.width * s); keep.height = Math.round(c.height * s); keep.getContext('2d').drawImage(c, 0, 0, keep.width, keep.height);
    const now = new Date();
    const r = {
      id: uid(), folderId: S.saveTo, createdAt: now.getTime(), merchant: '', memo: '', card: '',
      date: dayOf(now),
      subtotal: null, gst: null, pst: null, tip: null, total: null,
      guessed: [], edited: [], sure: found.sure, cut: found.cut, hue: !!found.hue, parts: made.parts, lay: made.lay, checked: false, pending: true, corners: found.corners.map((p) => ({ x: p.x * s, y: p.y * s })), thumb: made.thumb, rev: 0,
    };
    await db.putReceipt(r, { scan: made.jpeg, original: await jpeg(keep, 0.82) });
    S.receipts.push(r);
    readQueue(r.id);
    go(`#/r/${r.id}`);
  } catch (e) { oops('사진을 저장하지 못했어요')(e); }
  finally { capturing = false; $('#busy').hidden = true; }
}

const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height);
const jpeg = (c, q) => new Promise((ok, no) => c.toBlob((b) => (b ? b.arrayBuffer().then(ok, no) : no(new Error('사진 변환 실패'))), 'image/jpeg', q));
/** papers: 사진 속 영수증마다의 자리. 잘라낸 네모 안에 있는 것만 따로 읽는다 */
async function scan(px, corners, papers = detectCorners(px).papers, last = false) { // last: 저장할 그림. 휜 종이까지 편다
  const inside = (q) => { const x = q.reduce((n, p) => n + p.x, 0) / 4, y = q.reduce((n, p) => n + p.y, 0) / 4; return corners.every((a, i) => { const b = corners[(i + 1) % 4]; return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) > 0; }); };
  const bw = flatten(px, corners, papers.filter(inside));
  if (last && bw.parts?.length < 2) { const bend = bendOf(bw); if (bend) bw.g = unbend(bw, bend).g; }
  const c = document.createElement('canvas'); c.width = bw.w; c.height = bw.h;
  c.getContext('2d').putImageData(new ImageData(toRGBA(bw), bw.w, bw.h), 0, 0);
  const t = document.createElement('canvas'); t.width = 126; t.height = Math.max(1, Math.min(320, Math.round(126 * bw.h / bw.w)));
  t.getContext('2d').drawImage(c, 0, 0, bw.w, Math.min(bw.h, bw.w * t.height / t.width), 0, 0, t.width, t.height);
  return { parts: bw.parts, lay: bw.lay, jpeg: await jpeg(c, 0.8), thumb: t.toDataURL('image/jpeg', 0.7) };
}
async function fromFile(file) {
  const url = URL.createObjectURL(file), img = new Image();
  $('#busy').hidden = false; // 큰 사진은 여는 데도 시간이 걸린다
  try { img.src = url; await img.decode(); await capture(img, img.naturalWidth, img.naturalHeight); }
  catch (e) { oops('이 사진은 열 수 없어요')(e); }
  finally { URL.revokeObjectURL(url); if (!capturing) $('#busy').hidden = true; }
}

/* ---------- 금액 읽기: 한 장씩 차례로 ---------- */
let chain = Promise.resolve();
const named = (m, head) => (m.alert ? m : { ...m, merchant: withHead(m.merchant, head) });
const APP_V = 27; // sw.js의 V와 같게
const READ_V = 15; // 읽는 방식이 좋아지면 올린다. 확인이 필요했던 영수증을 자동으로 다시 읽는다
/** 원본에서 모서리와 흑백을 다시 만들고 금액을 다시 읽는다. 손으로 맞춘 모서리와 직접 고친 값은 그대로 둔다. */
function reread(id) {
  const r = receipt(id); r.pending = true; r.checked = false;
  const rev = ++r.rev;
  chain = chain.then(async () => {
    if (receipt(id) !== r || r.rev !== rev) return;
    try {
      const im = await db.get('images', id), c = await canvasOf(im.original);
      const px = pixels(c), found = detectCorners(px), far = Math.max(c.width, c.height) * 0.12;
      // 손으로 맞췄는지 기록하기 전 것은 예전 모서리와 많이 다르면 그대로 쓴다
      const keep = r.manual || ((r.readV || 1) < 3 && (!found.sure || r.sure) && found.corners.some((p, i) => Math.hypot(p.x - r.corners[i].x, p.y - r.corners[i].y) > far));
      const corners = keep ? r.corners : found.corners, sure = keep ? r.sure : found.sure, cut = keep ? !!r.cut : found.cut, made = await scan(px, corners, found.papers), parts = made.parts; if (!keep) r.hue = !!found.hue;
      if (receipt(id) !== r || r.rev !== rev) return;
      const next = { ...r, corners, sure, cut, parts, lay: made.lay, thumb: made.thumb };
      await db.putReceipt(next, { scan: made.jpeg, original: im.original });
      Object.assign(r, { corners, sure, cut, parts, lay: made.lay, thumb: next.thumb });
      if (location.hash === `#/r/${id}`) showScan(id);
    } catch (e) { console.error(e); }
  });
  readQueue(id);
}
function readQueue(id) {
  chain = chain.then(async () => {
    const r = receipt(id); if (!r) return;
    const rev = r.rev; let p = null;
    try {
      const img = await db.get('images', id), read = (scan, parts = r.parts, quick = false) => readParts(new Blob([scan], { type: 'image/jpeg' }), readScore, parts, quick);
      let pic = img.scan, reads;
      const find = async (quick) => { // 글자가 있는 자리를 찾고, 다른 물건까지 잘렸으면 다시 자른다
        reads = await read(pic, r.parts, quick);
        const better = await trimScan(r, { ...img, scan: pic }, reads, (s, parts) => read(s, parts, quick));
        if (better) { pic = better; reads = await read(pic, r.parts, quick); }
        return reads.some((x) => isReceipt(x.words));
      };
      const real = (rs) => { const ok = rs.filter((x) => isReceipt(x.words)); return ok.length ? ok : rs; }; // 글자 없는 물건은 영수증이 아니다
      // 얼마나 잘 읽었나: 금액의 앞뒤가 맞으면 2점, 날짜, 가게 이름, 카드 번호가 있으면 더 준다
      const grade = (rs) => rs.reduce((n, x) => { const m = mergeReads(x.texts, dayOf(r.createdAt)); return n + Math.max(...x.texts.map(readScore)) + (m.guessed.includes('date') ? 0 : 0.5) + (m.merchant ? 0.2 : 0) + (cardOf(x.cardLines) ? 0.1 : 0); }, 0) / rs.length, FINE = 2.75;
      if (!await find(true)) await find(false);
      const parts = r.parts; reads = real(reads);
      const fit = await fitScan(r, img, pic, reads);
      if (grade(reads) < FINE) {
        // 바닥을 빼고 편 그림을 제대로 읽는다. 그래도 금액이 안 맞으면 처음 그림도 끝까지 읽어 나은 쪽을 쓴다
        const pick = (more) => { more = real(more); if (more.length >= reads.length && grade(more) >= grade(reads)) reads = more; };
        if (fit) pick(await read(fit));
        if (!fit || grade(reads) < 2) pick(await read(pic, parts));
      }
      p = joinReceipts(reads.map((x) => ({ m: named(mergeReads(x.texts, dayOf(r.createdAt)), x.head), x })).map(({ m, x }) => ({ ...m, card: (m.alert && m.card) || sameCard(cardOf(x.cardLines), S.receipts.filter((o) => o !== r).map((o) => o.card), x.maybe), text: x.texts.join('\n').slice(0, 8000) })));
      p.text = reads.flatMap((x) => x.texts).join('\n').slice(0, 8000);
    } catch (e) { console.error(e); }
    // 그 사이 지웠거나 모서리를 다시 잡았으면 버린다
    if (receipt(id) !== r || r.rev !== rev) return;
    if (p) {
      for (const k of ['subtotal', 'gst', 'pst', 'tip', 'total', 'date', 'merchant', 'card']) if (!r.edited.includes(k)) r[k] = p[k];
      r.printed = p.total; r.pair = p.pair; delete r.sum;
      if (!r.edited.includes('total')) r.total = settleTotal(r);
      r.guessed = p.guessed.filter((k) => !r.edited.includes(k));
    } else if (r.total === null) r.guessed = ['total'];
    r.pending = false; r.readV = READ_V;
    if (p) { r.text = p.text; guessCat(r); }
    await save(r);
    refresh(id);
    if (p) await readMark(r);
  });
}
/** 다른 물건까지 잘렸거나 글자가 잘려 나갔으면 글자가 있는 자리로 다시 자른다. 바꿨으면 새 흑백 그림을, 아니면 null */
async function trimScan(r, img, reads, read) {
  if (r.manual || !r.lay) return null;
  const rev = r.rev;
  try {
    let at = { corners: r.corners, lay: r.lay, parts: r.parts }, bw = img.scan, px = null, wide = false;
    const photo = async () => (px ??= pixels(await canvasOf(img.original))), lost = reads.length === 1 && r.hue || reads[0].texts.every((t) => { const x = parseReceipt(t, r.date); return x.total === null || x.guessed.includes('total'); }), side = reads.length === 1 && cutSides(reads[0].words, lost); // 합계도 못 읽었거나 색으로 찾은 자리면 더 의심한다
    if (side && !isDarkShot(await photo(), r.corners)) {
      const corners = unflatten(r.corners, r.lay, [side[0] ? -1.4 : 0, side[1] ? -0.5 : 0, side[2] ? 2.4 : 1, side[3] ? 1.5 : 1]), made = await scan(px, corners, []), more = await read(made.jpeg, []);
      if (count(more[0].words) > count(reads[0].words) * (lost ? 1.15 : 1) || prices(more[0].words) > prices(reads[0].words) + 1) { at = { corners, lay: made.lay, parts: [] }; bw = made.jpeg; reads = more; wide = true; }
    }
    const t = trimTo(toGray(pixels(await canvasOf(bw))), reads.map((x) => x.words), at.parts, wide);
    if (!t || isDarkShot(await photo(), r.corners)) return null;
    const spot = (b) => unflatten(at.corners, at.lay, b), has = (q, p, m) => q.every((a, i) => { const b = q[(i + 1) % 4], x = b.x - a.x, y = b.y - a.y; return (x * (p.y - a.y) - y * (p.x - a.x)) / (Math.hypot(x, y) || 1) > -m; });
    // 그 자리 안에서 종이 끝을 다시 찾아보고, 글자를 다 품는 종이가 없으면 글자 둘레로 자른다
    if (reads.filter((x) => isReceipt(x.words)).length === 1) { const was = t.box; t.box = keepPaper(px, spot, was, t.text); if (was.some((v, i) => v !== t.box[i])) t.papers = [[t.box[0], t.papers[0][1], t.box[2], t.papers[0][3]]]; }
    const zone = spot(t.box), slack = Math.hypot(zone[1].x - zone[0].x, zone[1].y - zone[0].y) * 0.05, near = findPaper(px, (pts) => pts.every((p) => has(zone, p, slack)));
    const whole = near.sure && t.words.every((b) => near.papers.some((q) => spot(b).every((p) => has(q, p, slack * 0.4))));
    const corners = whole ? near.corners : zone, made = await scan(px, corners, whole ? near.papers : t.papers.map(spot));
    if (receipt(r.id) !== r || r.rev !== rev) return null;
    const out = (p) => p.x < px.width * 0.01 || p.y < px.height * 0.01 || p.x > px.width * 0.99 || p.y > px.height * 0.99;
    const next = { corners, sure: true, cut: !!r.cut && corners.some(out), parts: made.parts, lay: made.lay, thumb: made.thumb };
    await db.putReceipt({ ...r, ...next }, { scan: made.jpeg, original: img.original });
    Object.assign(r, next);
    if (location.hash === `#/r/${r.id}`) showScan(r.id);
    return made.jpeg;
  } catch (e) { console.error(e); return null; }
}
/** 저장할 그림은 종이 테두리가 아니라 글자에 맞춰 자른다 */
async function fitScan(r, img, bw, reads) {
  if (r.manual || !r.lay) return null;
  const rev = r.rev;
  try {
    const px = pixels(await canvasOf(img.original)); if (isDarkShot(px, r.corners)) return null;
    const t = fitText(toGray(pixels(await canvasOf(bw))), reads.map((x) => x.words)); if (!t) return null;
    const spot = (b) => unflatten(r.corners, r.lay, b, t.lean), corners = spot(t.box), made = await scan(px, corners, t.papers.map(spot), true);
    const out = (p) => p.x < px.width * 0.01 || p.y < px.height * 0.01 || p.x > px.width * 0.99 || p.y > px.height * 0.99;
    if (receipt(r.id) !== r || r.rev !== rev) return null;
    const next = { corners, sure: true, cut: !!r.cut && corners.some(out), parts: made.parts, lay: made.lay, thumb: made.thumb };
    await db.putReceipt({ ...r, ...next }, { scan: made.jpeg, original: img.original });
    Object.assign(r, next);
    if (location.hash === `#/r/${r.id}`) showScan(r.id);
    return made.jpeg;
  } catch (e) { console.error(e); return null; }
}
const prices = (words) => words.filter((w) => w.conf >= 50 && /\d[.,]\d\d(?!\d)/.test(w.t)).length; // 온전히 읽힌 금액의 수. 잘린 금액($35.)은 세지 않는다
const count = (words) => words.filter((w) => w.conf >= 70 && /[a-z0-9]{2}/i.test(w.t)).length;
function refresh(id) {
  if (location.hash === `#/r/${id}`) fillDetail(receipt(id));
  else if ($('#recent')) drawHome();
  else if (location.hash === '#/folders') drawList(); // 검색 중이어도 입력 칸은 그대로
  else if (location.hash.startsWith('#/f/') && !dlg.open) { const y = scrollY; render(); scrollTo(0, y); }
}

/** 읽은 글자로 카테고리를 고른다. 직접 고른 것은 그대로 둔다. mark: 무늬에서 읽은 상표 */
function guessCat(r, mark = '') {
  if (mark) r.text = `${mark}\n${r.text || ''}`;
  const c = classify(r.text || '', r), shop = classify(noItems(r.text || ''), r).brand; // 상품 이름 속의 상표는 가게가 아니다
  // 쇼핑몰 이름만 찍혀 있거나 종이에 상표가 깔려 있으면 상표를 가게 이름으로 쓴다
  if (shop && !r.edited.includes('merchant') && (mark || !r.merchant || isMall(r.merchant))) r.merchant = shop.toUpperCase();
  if (!r.edited.includes('merchant') && !parseAlert(r.text || '', r.date)) r.merchant = storeName(noItems(r.text || ''), r.merchant);
  if (!r.edited.includes('cat')) r.cat = learned(S.receipts, r.merchant) || c.cat;
}
const canvasOf = async (buf) => {
  const url = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })), img = new Image();
  try { img.src = url; await img.decode(); } finally { URL.revokeObjectURL(url); }
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
  return c;
};
/** 가게를 아직 모르면 종이에 연하게 깔린 상표 무늬를 원본에서 찾아본다 */
async function readMark(r) {
  const known = classify(r.text || '', r);
  if (known.brand || r.edited.includes('merchant') || (known.sure && r.merchant && !isMall(r.merchant)) || learned(S.receipts, r.merchant)) return;
  const rev = r.rev;
  try {
    // 흑백에 남은 무늬부터 보고, 거기서 지워졌으면 원본에서 찾는다
    const im = await db.get('images', r.id); const px = pixels(await canvasOf(im.original)); if (isDarkShot(px, r.corners)) return; // 화면 캡처에는 종이 무늬가 없다
    const bw = await canvasOf(im.scan);
    const mark = await readMarks([faintMarks(pixels(bw), fullCorners(bw.width, bw.height)), faintMarks(px, r.corners)], findMark);
    if (!mark || receipt(r.id) !== r || r.rev !== rev) return;
    guessCat(r, mark);
    await save(r); refresh(r.id);
  } catch (e) { console.error(e); }
}

/** 이미 찍은 영수증의 뭉개진 가게 이름을 저장해 둔 글자로 바로잡는다. 직접 고친 이름과 금액은 건드리지 않는다. */
function fixNames() {
  for (const r of S.receipts) {
    if (r.pending || !r.text || r.edited.includes('merchant') || parseAlert(r.text, r.date)) continue;
    const name = storeName(r.text, r.merchant), next = isJunk(name) || (name === r.merchant && isItem(r.text, name)) ? '' : name;
    if (next === r.merchant) continue;
    r.merchant = next; guessCat(r); save(r);
  }
}

/** 예전에 뭉개진 채 저장된 화면 캡처의 그림만 다시 만든다. 이미 확인한 금액은 그대로 둔다. */
function fixScreens() {
  const old = (r) => r && !r.pending && !r.manual && (r.readV || 1) < 6;
  for (const { id } of S.receipts.filter(old)) chain = chain.then(async () => {
    const r = receipt(id); if (!old(r)) return;
    const rev = r.rev;
    try {
      const im = await db.get('images', id), px = pixels(await canvasOf(im.original));
      const f = isScreen(px) && detectCorners(px);
      if (f && isDarkShot(px, f.corners)) {
        const made = await scan(px, f.corners, []); if (receipt(id) !== r || r.rev !== rev) return;
        const next = { ...r, corners: f.corners, sure: f.sure, cut: f.cut, thumb: made.thumb };
        await db.putReceipt(next, { scan: made.jpeg, original: im.original }); Object.assign(r, { corners: next.corners, sure: next.sure, cut: next.cut, thumb: next.thumb });
        if (location.hash === `#/r/${id}`) showScan(id);
      }
      r.readV = 6; await save(r);
    } catch (e) { console.error(e); }
  });
}

/** 카드 번호나 카테고리 기능이 생기기 전에 찍은 영수증에 그 값만 채운다. 금액은 건드리지 않는다. */
function fillOld() {
  const lacks = (r) => r && !r.pending && (r.card === undefined || r.cat === undefined);
  for (const { id } of S.receipts.filter(lacks)) chain = chain.then(async () => {
    const r = receipt(id); if (!lacks(r)) return;
    const rev = r.rev;
    try {
      const im = await db.get('images', id), made = await scan(pixels(await canvasOf(im.original)), r.corners); // 흑백도 새 방식으로
      const read = await readText(new Blob([made.jpeg], { type: 'image/jpeg' }));
      if (receipt(id) !== r || r.rev !== rev || !lacks(r)) return;
      await db.putReceipt({ ...r, thumb: made.thumb }, { scan: made.jpeg, original: im.original }); r.thumb = made.thumb;
      if (location.hash === `#/r/${id}`) showScan(id);
      if (r.card === undefined) r.card = cardOf(read.cardLines);
      r.text = read.texts.join('\n').slice(0, 8000); guessCat(r);
      await save(r); refresh(id);
      await readMark(r);
    } catch (e) { console.error(e); }
  });
}

/* ---------- 영수증 상세 ---------- */
/** 카테고리는 제목으로만 나오고 폴더만 고를 수 있는 목록 */
const options = (sel, fs = S.folders) => F.childrenOf(fs, null).filter((c) => F.childrenOf(fs, c.id).length).map((c) => `<optgroup label="${esc(label(c))}">${F.childrenOf(fs, c.id).map((f) => `<option value="${esc(f.id)}" ${f.id === sel ? 'selected' : ''}>${esc(label(f))}</option>`).join('')}</optgroup>`).join('');

let scanUrl = null;
function showScan(id) {
  db.get('images', id).then((im) => {
    const el = $('.shot img'); if (!im || !el || location.hash !== `#/r/${id}`) return;
    if (scanUrl) URL.revokeObjectURL(scanUrl);
    el.src = scanUrl = URL.createObjectURL(new Blob([im.scan], { type: 'image/jpeg' }));
  }).catch(oops('사진을 불러오지 못했어요'));
}

function detail(id) {
  const r = receipt(id);
  app.innerHTML = `<section class="page"><header>${backBtn('toFolder', '폴더로')}<h1>영수증</h1><button class="text" data-act="crop">모서리 조정</button></header>
    <div class="shot" data-act="zoom"><img alt="흑백으로 보정한 영수증"></div>
    <div id="note"></div>
    <div class="money"><p class="muted" id="who"></p>
      <div data-f="total" class="tot"><label for="i-total">합계</label><b aria-hidden="true">$</b><input id="i-total" data-k="total" inputmode="decimal" autocomplete="off" placeholder="–"></div>
      ${FIELDS.filter(([k]) => k !== 'total').map(([k, n]) => `<div data-f="${k}"><label for="i-${k}">${n}</label>${k === 'gst' || k === 'tip' ? `<button class="calc" data-act="calc" data-k="${k}" hidden>계산</button>` : ''}<input id="i-${k}" data-k="${k}" inputmode="decimal" autocomplete="off" placeholder="–"></div>`).join('')}</div>
    <div class="f"><label id="cat-l">카테고리</label><div class="cats" role="group" aria-labelledby="cat-l">${CATS.map((c) => `<button data-act="setCat" data-c="${c.id}" aria-pressed="false">${c.name}</button>`).join('')}</div></div>
    <div class="f"><label for="i-memo">메모 (무슨 지출이었나요?)</label><textarea id="i-memo" data-k="memo" placeholder="예: 고객 점심"></textarea></div>
    <div class="f"><label for="i-folder">폴더</label><select id="i-folder" data-k="folderId">${options(r.folderId)}</select></div>
    <div class="row f"><div><label for="i-merchant">가게</label><input id="i-merchant" data-k="merchant" autocomplete="off" placeholder="${NO_SHOP}"></div><div><label for="i-date">날짜</label><input id="i-date" data-k="date" type="date"></div></div>
    <div class="f"><label for="i-card">카드 뒤 4자리</label><input id="i-card" data-k="card" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="영수증에 없으면 비워 두세요"></div>
    <button class="btn bad" data-act="delReceipt">영수증 삭제</button>
    ${dock(`${folder(S.saveTo).name}에 찍기`)}</section>`;
  cleanup = () => { if (scanUrl) URL.revokeObjectURL(scanUrl); scanUrl = null; };
  showScan(id);
  fillDetail(r);
}

function fillDetail(r) {
  for (const k of ['subtotal', 'gst', 'pst', 'tip', 'total', 'memo', 'merchant', 'date', 'card']) {
    const el = $(`#i-${k}`); if (!el || el === document.activeElement) continue;
    el.value = FIELDS.some((f) => f[0] === k) ? plain(r[k]) : r[k] ?? '';
  }
  for (const b of app.querySelectorAll('.cats button')) b.setAttribute('aria-pressed', b.dataset.c === r.cat);
  $('#cat-l').textContent = r.pending || r.cat ? '카테고리' : '카테고리를 골라 주세요';
  hints(r);
}
const day = (r) => `${+r.date.slice(5, 7)}월 ${+r.date.slice(8, 10)}일`;
function hints(r) {
  $('#who').textContent = [r.merchant || (!r.pending && NO_SHOP), day(r)].filter(Boolean).join(', ');
  for (const [k] of FIELDS) $(`[data-f=${k}]`).classList.toggle('guess', !r.checked && r.guessed.includes(k));
  $('[data-k=gst].calc').hidden = r.pending || r.gst !== null || calc(r, 'gst') === null;
  $('[data-k=tip].calc').hidden = r.pending || r.tip !== null || calc(r, 'tip') === null;
  let m = '';
  if (r.pending) m = '금액을 읽는 중이에요. 사진은 이미 저장됐어요.';
  else if (needsCheck(r)) {
    const a = [];
    if (!r.sure) a.push('영수증 모서리를 못 찾아 사진 전체를 저장했어요. 위의 ‘모서리 조정’으로 잘라 주세요.');
    if (r.cut && r.total === null) a.push('영수증 끝이 사진 밖으로 나가 합계가 안 보여요. 끝까지 나오게 다시 찍어 주세요.');
    else if (r.total === null) a.push('합계를 읽지 못했어요. 영수증이 화면에 꽉 차게, 밝은 곳에서 찍으면 잘 읽혀요.<button data-act="reread">다시 읽기</button>');
    else if (r.guessed.some((k) => k !== 'date')) a.push('색칠된 금액은 계산으로 추정한 값이에요. 영수증과 비교해 주세요.');
    if (r.pair === 'slip') a.push('두 장 중 카드 전표의 금액을 못 읽었어요. 팁이 있으면 적어 주세요.');
    else if (r.pair === 'bill') a.push('두 장 중 항목 영수증의 금액을 못 읽었어요. 소계와 세금을 적어 주세요.');
    else if (r.pair) a.push(`항목 영수증은 ${money(r.pair[0])}, 카드 전표는 ${money(r.pair[1])}예요. 맞는 금액으로 고쳐 주세요.`);
    if (isBalanced(r) === false) a.push(`소계, 세금, 팁을 더하면 ${money(sumOf(r))}인데 합계와 달라요.<button data-act="useSum">합계를 ${money(sumOf(r))}로 바꾸기</button>`);
    else if (differsFromPrinted(r)) a.push(`영수증에 인쇄된 합계는 ${money(r.printed)}예요. 잘못 읽은 금액이 있는지 봐 주세요.<button data-act="usePrinted">인쇄된 ${money(r.printed)} 쓰기</button>`);
    m = a.join('<br>') + '<button data-act="checked">확인했어요</button>';
  }
  // 날짜가 없는 건 확인할 일이 아니라 알려만 준다
  if (!r.pending && !r.checked && r.guessed.includes('date')) m = `영수증에서 날짜를 못 찾아 넣은 날(${day(r)})로 적었어요.${m && `<br>${m}`}`;
  $('#note').innerHTML = m ? `<div class="note">${m}</div>` : '';
}
/** GST는 소계의 5%, 팁은 합계에서 나머지를 뺀 값 */
function calc(r, k) {
  if (k === 'gst') {
    if (r.subtotal !== null) return Math.round(r.subtotal * 0.05);
    return r.total !== null && r.pst === null ? Math.round((r.total - (r.tip || 0)) * 5 / 105) : null;
  }
  if (r.subtotal === null || r.total === null) return null;
  const left = r.total - r.subtotal - (r.gst || 0) - (r.pst || 0);
  return left > 0 ? left : null;
}
/** 소계와 합계를 둘 다 알게 되면 세금을 세율로 계산해 넣는다. 직접 고친 칸은 그대로 둔다. */
function autoTax(r, k, v) {
  if (k === 'total') r.typed = v;
  if (k === 'tip' || v === null) return false;
  const known = r.typed ?? r.printed ?? null; if (known === null) return false;
  const base = { ...r };
  if (k === 'subtotal' || k === 'total') for (const x of r.auto || []) if (x !== k && !r.edited.includes(x)) base[x] = null; // 전에 계산한 값은 새로
  // 팁은 인쇄된 합계에 들어 있을 수도, 나중에 적었을 수도 있다
  for (const total of new Set([known, known + (r.tip || 0)])) {
    const f = fillTaxes({ ...base, total }, { strict: true });
    if (!f.filled.length || f.filled.some((x) => r.edited.includes(x))) continue;
    for (const [x] of FIELDS) r[x] = f.r[x];
    r.auto = f.filled; r.guessed = [...new Set([...r.guessed.filter((x) => x !== 'total' && x !== k), ...f.filled])]; r.checked = false;
    return true;
  }
  return false;
}
function setField(r, k, v) {
  r[k] = v;
  if (!r.edited.includes(k)) r.edited.push(k);
  r.guessed = r.guessed.filter((x) => x !== k);
  if (FIELDS.some((f) => f[0] === k) && !r.pending && !autoTax(r, k, v)) {
    // 소계, 세금, 팁을 고치면 합계도 따라 바뀐다
    if (k !== 'total' && sumOf(r) !== null) { r.total = settleTotal(r); r.guessed = r.guessed.filter((x) => x !== 'total'); }
    if (differsFromPrinted(r)) r.checked = false; // 확인한 뒤에 고쳐서 달라졌으면 다시 알려 준다
  }
  for (const [f] of FIELDS) { const el = $(`#i-${f}`); if (el && f !== k) el.value = plain(r[f]); }
  save(r);
}

/* ---------- 모서리 조정 ---------- */
async function crop(id) {
  const r = receipt(id);
  app.innerHTML = `<section class="crop"><p>점은 모서리에, 막대는 옆선에 맞춰 주세요</p><div class="stage"><canvas></canvas><svg><path class="dim"></path><polygon></polygon>${'<line></line>'.repeat(4)}${'<circle r="13"></circle>'.repeat(4)}</svg><canvas class="loupe" hidden></canvas></div>
    <div class="row"><button class="btn sub" data-c="cancel">취소</button><button class="btn sub" data-c="rotate">↻ 회전</button><button class="btn sub" data-c="full">전체</button></div>
    <div class="row"><button class="btn" data-c="ok">이대로 자르기</button></div></section>`;
  let gone = false; const ac = new AbortController();
  cleanup = () => { gone = true; ac.abort(); };
  const im = await db.get('images', id).catch(oops('사진을 불러오지 못했어요'));
  if (gone || !im) return;
  const url = URL.createObjectURL(new Blob([im.original], { type: 'image/jpeg' })), img = new Image();
  img.src = url; await img.decode(); URL.revokeObjectURL(url);
  if (gone) return;
  const W = img.naturalWidth, H = img.naturalHeight, src = document.createElement('canvas');
  src.width = W; src.height = H; src.getContext('2d').drawImage(img, 0, 0);
  const stage = $('.stage'), cv = $('canvas', stage), dots = [...stage.querySelectorAll('circle')], bars = [...stage.querySelectorAll('line')], poly = $('polygon', stage), dim = $('.dim', stage), loupe = $('.loupe', stage);
  let pts = r.corners.map((p) => ({ x: Math.max(0, Math.min(W - 1, p.x)), y: Math.max(0, Math.min(H - 1, p.y)) })), turn = 0, box, drag = null;

  // turn: 화면에 보여 줄 때의 90도 회전 횟수. pts는 항상 원본 좌표
  const toView = ({ x, y }) => { const u = x / W, v = y / H; const [a, b] = [[u, v], [1 - v, u], [1 - u, 1 - v], [v, 1 - u]][turn]; return { x: box.x + a * box.w, y: box.y + b * box.h }; };
  const toSrc = (X, Y) => { const a = Math.min(1, Math.max(0, (X - box.x) / box.w)), b = Math.min(1, Math.max(0, (Y - box.y) / box.h)); const [u, v] = [[a, b], [b, 1 - a], [1 - a, 1 - b], [1 - b, a]][turn]; return { x: u * (W - 1), y: v * (H - 1) }; };
  const marks = () => { const v = pts.map(toView); dots.forEach((d, i) => { d.setAttribute('cx', v[i].x); d.setAttribute('cy', v[i].y); }); poly.setAttribute('points', v.map((p) => `${p.x},${p.y}`).join(' '));
    dim.setAttribute('d', `M${box.x} ${box.y}h${box.w}v${box.h}h${-box.w}zM${v.map((p) => `${p.x} ${p.y}`).join('L')}z`);
    bars.forEach((l, i) => { const a = v[i], b = v[(i + 1) % 4], L = Math.hypot(b.x - a.x, b.y - a.y) || 1, x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, dx = (b.x - a.x) / L * 15, dy = (b.y - a.y) / L * 15; l.setAttribute('x1', x - dx); l.setAttribute('y1', y - dy); l.setAttribute('x2', x + dx); l.setAttribute('y2', y + dy); });
  };
  // 손가락에 가리지 않게 만지는 곳을 위쪽 귀퉁이에 크게 보여 준다
  const zoom = (p) => {
    const size = 132, dpr = Math.min(3, devicePixelRatio), b = stage.getBoundingClientRect(), g = loupe.getContext('2d');
    loupe.hidden = false; loupe.width = loupe.height = size * dpr;
    loupe.style.left = p.x < b.width / 2 ? `${b.width - size}px` : '0';
    g.scale(dpr, dpr); g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
    const k = 2.5, d = cv.width / b.width; // 화면보다 2.5배 크게
    g.drawImage(cv, (p.x - size / 2 / k) * d, (p.y - size / 2 / k) * d, size / k * d, size / k * d, 0, 0, size, size);
    g.beginPath(); pts.map(toView).forEach((q, i) => g[i ? 'lineTo' : 'moveTo']((q.x - p.x) * k + size / 2, (q.y - p.y) * k + size / 2)); g.closePath();
    g.strokeStyle = '#5cc79a'; g.lineWidth = 2; g.stroke();
  };
  const draw = () => {
    const b = stage.getBoundingClientRect(), side = turn % 2, iw = side ? H : W, ih = side ? W : H;
    const k = Math.min((b.width - 32) / iw, (b.height - 32) / ih), dpr = Math.min(3, devicePixelRatio);
    box = { w: iw * k, h: ih * k }; box.x = (b.width - box.w) / 2; box.y = (b.height - box.h) / 2;
    cv.width = b.width * dpr; cv.height = b.height * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr); g.translate(b.width / 2, b.height / 2); g.rotate(turn * Math.PI / 2);
    g.drawImage(src, -W * k / 2, -H * k / 2, W * k, H * k);
    marks();
  };
  const local = (e) => { const b = stage.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  // 만진 자리로 점이 튀지 않게, 손가락이 움직인 만큼만 옮긴다
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  stage.onpointerdown = (e) => {
    if (drag) return;
    const [x, y] = local(e), v = pts.map(toView), near = (ps) => { const d = ps.map((p) => Math.hypot(p.x - x, p.y - y)), m = Math.min(...d); return [m, d.indexOf(m)]; };
    const [dc, c] = near(v), [db, b] = near(v.map((p, i) => mid(p, v[(i + 1) % 4])));
    if (Math.min(dc, db) > 60) return;
    drag = { id: e.pointerId, x, y, v, on: dc <= db + 8 ? [c] : [b, (b + 1) % 4] };
    stage.setPointerCapture(e.pointerId); stage.onpointermove(e);
  };
  stage.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const [x, y] = local(e), { v, on } = drag; let dx = x - drag.x, dy = y - drag.y;
    if (on.length === 2) { // 옆선은 바깥이나 안쪽으로만
      const a = v[on[0]], b = v[on[1]], L = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (b.y - a.y) / L, ny = (a.x - b.x) / L, d = dx * nx + dy * ny;
      dx = nx * d; dy = ny * d;
    }
    for (const i of on) pts[i] = toSrc(v[i].x + dx, v[i].y + dy);
    marks(); const now = on.map((i) => toView(pts[i])); zoom(on.length === 2 ? mid(...now) : now[0]);
  };
  stage.onpointerup = stage.onpointercancel = (e) => { if (drag?.id === e.pointerId) { drag = null; loupe.hidden = true; } };
  // 아이폰에서 화면이 밀리거나 뒤로 가기가 되지 않게
  stage.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  addEventListener('resize', draw, { signal: ac.signal });
  $('.crop').onclick = async (e) => {
    const b = e.target.closest('[data-c]'), c = b?.dataset.c;
    if (c === 'cancel') return history.back();
    if (c === 'full') { pts = fullCorners(W, H); pts = [...pts.slice(4 - turn), ...pts.slice(0, 4 - turn)]; marks(); }
    if (c === 'rotate') { turn = (turn + 1) % 4; pts = [pts[3], pts[0], pts[1], pts[2]]; draw(); }
    if (c === 'ok') {
      const s = pts.map((p, i) => { const a = pts[(i + 1) % 4], z = pts[(i + 2) % 4]; return Math.sign((a.x - p.x) * (z.y - a.y) - (a.y - p.y) * (z.x - a.x)); });
      if (s.some((v) => v !== s[0]) || s[0] === 0) return toast('네 점이 서로 엇갈렸어요. 다시 맞춰 주세요');
      b.disabled = true; b.textContent = '보정하는 중…';
      await new Promise((ok) => setTimeout(ok, 30));
      try {
        const made = await scan(pixels(src), pts);
        const next = { ...r, corners: pts, parts: made.parts, thumb: made.thumb, sure: true, cut: false, manual: true, pending: true, checked: false, rev: r.rev + 1 };
        await db.putReceipt(next, { scan: made.jpeg, original: im.original });
        Object.assign(r, next); readQueue(id);
        if (!gone) history.back();
      } catch (err) { oops('자르지 못했어요')(err); b.disabled = false; b.textContent = '이대로 자르기'; }
    }
  };
  draw();
}

/* ---------- 폴더 ---------- */
let editing = false, query = '';
const sumText = (t) => [['GST', t.gst], ['PST', t.pst], ['팁', t.tip]].filter((x) => x[1]).map(([n, v]) => `<span>${n} <span class="num">${money(v)}</span></span>`).join('');
const shopName = (r) => r.merchant || (r.pending ? '새 영수증' : NO_SHOP);
const recRow = (r, where) => `<button class="rec" data-act="open" data-id="${esc(r.id)}"><span class="grow"><b>${esc(shopName(r))}</b><span class="muted">${esc([day(r), !r.pending && r.cat !== undefined && catOf(r.cat).name, r.memo.trim().split('\n')[0], r.card && `카드 ${r.card}`, where && label(folder(r.folderId))].filter(Boolean).join(', '))}</span></span><span class="end"><span class="num">${r.pending ? '읽는 중' : r.total === null ? '–' : money(r.total)}</span>${needsCheck(r) ? '<span class="tag">확인 필요</span>' : ''}</span></button>`;
const newest = (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt;

function folderList() {
  app.innerHTML = `<section class="page"><header>${backBtn('cam', '처음으로')}<h1>폴더</h1><button class="text" data-act="edit">${editing ? '완료' : '편집'}</button><button class="text" data-act="newCat">새 카테고리</button></header>
    <input type="search" id="q" placeholder="메모, 가게, 금액, 카드 검색" aria-label="검색" value="${esc(query)}"><div id="list"></div>
    <div class="backup"><h2>백업</h2><p class="muted" style="margin:0 0 10px">사진은 이 폰에만 있어요. 앱을 지우면 같이 사라지니 가끔 백업해 주세요. ${S.lastBackup ? `마지막 백업: ${esc(new Date(S.lastBackup).toLocaleDateString('ko-KR'))}` : '아직 백업한 적이 없어요.'}</p>
    <div class="row"><button class="btn sub" data-act="backup">백업 만들기</button><button class="btn sub" data-act="restore">백업 불러오기</button></div><p class="muted" style="margin:14px 0 0">앱 버전 ${APP_V}</p></div>
    ${dock(`${folder(S.saveTo).name}에 찍기`)}</section>`;
  $('.dock [data-act=folders]').setAttribute('aria-current', 'page');
  drawList();
}
function drawList() {
  const q = query.trim().toLowerCase();
  if (q) {
    const hit = S.receipts.filter((r) => [r.memo, shopName(r), r.card, plain(r.total), r.date].join('\n').toLowerCase().includes(q)).sort(newest);
    $('#list').innerHTML = hit.length ? `<div class="list">${hit.map((r) => recRow(r, true)).join('')}</div>` : '<p class="empty">찾는 영수증이 없어요</p>';
    return;
  }
  const tap = editing ? 'editFolder' : 'openFolder', sum = (f) => F.totals(S.folders, S.receipts, f.id);
  const move = (f) => [['up', '위로'], ['down', '아래로']].map(([d, n]) => `<button class="icon" data-act="${d}" data-id="${esc(f.id)}" aria-label="${esc(f.name)} ${n}">${icon(d, 22)}</button>`).join('');
  $('#list').innerHTML = F.childrenOf(S.folders, null).map((c) => {
    const inside = F.childrenOf(S.folders, c.id);
    return `<section class="group"><div class="cat"><button class="open" data-act="${tap}" data-id="${esc(c.id)}"><h2>${esc(label(c))}</h2>${editing ? '' : `<span class="num">${money(sum(c).total)}</span>`}</button>${editing ? move(c) : `<button class="icon" data-act="newFolder" data-id="${esc(c.id)}" aria-label="${esc(c.name)}에 폴더 만들기">${icon('plus', 22)}</button>`}</div>
      ${inside.length ? `<ul class="tree">${inside.map((f) => `<li><button class="open" data-act="${tap}" data-id="${esc(f.id)}"><span class="emoji">${esc(f.emoji)}</span><span class="grow"><b>${esc(f.name)}</b><span class="muted">${sum(f).count}장${f.id === S.saveTo ? ', 찍으면 여기에 저장' : ''}</span></span>${editing ? '' : `<span class="num">${money(sum(f).total)}</span>`}</button>${editing ? move(f) : ''}</li>`).join('')}</ul>` : `<button class="add" data-act="newFolder" data-id="${esc(c.id)}">첫 폴더 만들기</button>`}</section>`;
  }).join('') + (editing ? '<p class="muted">누르면 이름과 이모티콘을 바꾸거나 지울 수 있어요. 폴더는 다른 카테고리로 옮길 수도 있어요.</p>' : '');
}

/** 카테고리 파이차트. 조각이나 이름을 누르면 그 영수증만 보인다 */
let only = null, onlyIn = null;
function pie(rows) {
  const C = 66, R = 65, pt = (a) => `${(C + R * Math.sin(a)).toFixed(2)} ${(C - R * Math.cos(a)).toFixed(2)}`;
  const slices = rows.filter((x) => x.share > 0), css = (x) => `fill:var(--c-${x.id || 'none'})`; let a = 0;
  const attr = (x) => `data-act="only" data-c="${x.id}" style="${css(x)}" class="${only !== null && only !== x.id ? 'off' : ''}"`;
  const draw = slices.map((x) => {
    const b = a + x.share * 2 * Math.PI;
    const d = slices.length === 1 ? `<circle cx="${C}" cy="${C}" r="${R}" ${attr(x)}/>` : `<path d="M${C} ${C}L${pt(a)}A${R} ${R} 0 ${x.share > 0.5 ? 1 : 0} 1 ${pt(b)}Z" ${attr(x)}/>`;
    a = b; return d;
  });
  return `<div class="pie">${slices.length ? `<svg viewBox="0 0 132 132" role="img" aria-label="카테고리별 지출 ${rows.map((x) => `${x.name} ${x.pct}%`).join(', ')}">${draw.join('')}</svg>` : ''}<div class="legend">${rows.map((x) =>
    `<button data-act="only" data-c="${x.id}" aria-pressed="${only === x.id}"><i style="background:var(--c-${x.id || 'none'})"></i><b>${x.name}</b><span class="num">${money(x.total)}</span><small>${x.pct}%, ${x.count}장</small></button>`).join('')}</div></div>`;
}

function receiptList(id) {
  if (onlyIn !== id) { only = null; onlyIn = id; }
  const inside = new Set(F.withDescendants(S.folders, id)), all = S.receipts.filter((r) => inside.has(r.folderId)), rows = breakdown(all);
  if (only !== null && !rows.some((x) => x.id === only)) only = null;
  const f = folder(id), t = F.totals(S.folders, S.receipts, id), subs = F.childrenOf(S.folders, id), isCat = !F.isFolder(f);
  const own = (only === null ? all.filter((r) => r.folderId === id) : all.filter((r) => r.total !== null && catOf(r.cat).id === only)).sort(newest), months = new Map();
  for (const r of own) { const m = r.date.slice(0, 7); months.set(m, [...(months.get(m) || []), r]); }
  app.innerHTML = `<section class="page"><header>${backBtn('upFolder', '뒤로', id)}<h1>${esc(label(f))}</h1><button class="text" data-act="export" data-id="${esc(id)}">내보내기</button><button class="text" data-act="editFolder" data-id="${esc(id)}">편집</button></header>
    <div class="${isCat ? '' : 'swipe'}"><div class="sum"><span class="muted">${isCat ? `폴더 ${subs.length}개` : esc(folder(f.parentId).name)}, 영수증 ${t.count}장</span><strong class="num">${money(t.total)}</strong><div class="chips muted">${sumText(t)}</div></div>
    ${rows.length ? pie(rows) : ''}
    ${only !== null ? `<div class="only"><span>${catOf(only).name}만 보는 중</span><button class="text" data-act="only" data-c="${only}">전체 보기</button></div>` : ''}
    ${subs.length && only === null ? `<ul class="tree">${subs.map((s) => `<li><button class="open" data-act="openFolder" data-id="${esc(s.id)}"><span class="emoji">${esc(s.emoji)}</span><span class="grow"><b>${esc(s.name)}</b></span><span class="num">${money(F.totals(S.folders, S.receipts, s.id).total)}</span></button></li>`).join('')}</ul>` : ''}
    ${[...months].map(([m, rs]) => `<div class="month"><span>${+m.slice(0, 4)}년 ${+m.slice(5)}월</span><span class="num">${money(rs.reduce((s, r) => s + (r.total || 0), 0))}</span></div><div class="list">${rs.map((r) => recRow(r, only !== null && subs.length > 0)).join('')}</div>`).join('')}
    ${isCat ? `<button class="add" data-act="newFolder" data-id="${esc(id)}">${subs.length ? '폴더 추가' : '첫 폴더 만들기'}</button>` : own.length ? '' : '<p class="empty">아직 영수증이 없어요.<br>찍으면 여기에 모여요.</p>'}</div>
    ${isCat ? dock(`${folder(S.saveTo).name}에 찍기`) : dock('이 폴더에 찍기', id)}</section>`;
  if (!isCat) swipeable($('.swipe'), id);
}

/** 옆으로 밀면 폴더 화면에 나열된 순서대로 앞뒤 폴더로 간다 */
let slideFrom = 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function swipeable(el, id) {
  const all = F.foldersOf(S.folders), at = all.findIndex((f) => f.id === id), next = (dx) => all[at + (dx < 0 ? 1 : -1)];
  const ease = (from, to, ms, done) => {
    if (calm.matches) return done?.();
    const a = el.animate([{ transform: `translateX(${from}px)`, opacity: 1 - Math.min(0.6, Math.abs(from) / innerWidth) }, { transform: `translateX(${to}px)`, opacity: 1 - Math.min(0.6, Math.abs(to) / innerWidth) }], { duration: ms, easing: 'ease-out' });
    if (done) a.onfinish = done;
  };
  if (slideFrom) { ease(slideFrom * innerWidth * 0.5, 0, 180); slideFrom = 0; }
  let s = null, leaving = false;
  // 밀면서 생기는 빈자리에 갈 폴더의 이름을 보여 준다
  const peek = document.createElement('div'); peek.className = 'peek'; peek.setAttribute('aria-hidden', 'true'); el.after(peek);
  const draw = (dx) => {
    const to = dx && next(dx);
    el.style.transform = dx ? `translateX(${dx}px)` : '';
    peek.textContent = to ? label(to) : ''; peek.style.opacity = to ? Math.min(1, Math.abs(dx) / (innerWidth * 0.28)) : 0;
    peek.style.width = `${Math.max(0, Math.abs(dx) - 12)}px`; peek.style[dx < 0 ? 'right' : 'left'] = '12px'; peek.style[dx < 0 ? 'left' : 'right'] = 'auto';
  };
  el.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    // 화면 맨 가장자리는 아이폰의 뒤로 가기 동작에 맡긴다
    s = e.touches.length === 1 && !leaving && t.clientX > 24 && t.clientX < innerWidth - 24 ? { x: t.clientX, y: t.clientY, at: e.timeStamp, dx: 0, on: false } : null;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!s) return;
    const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { s = null; return; } // 위아래로 넘기는 중
      if (Math.abs(dx) < 10) return;
      s.on = true;
    }
    if (e.cancelable) e.preventDefault();
    s.dx = next(dx) ? dx : dx * 0.2; draw(s.dx); // 끝 폴더에서는 조금만 끌려온다
  }, { passive: false });
  const end = (e) => {
    const g = s; s = null; if (!g?.on) return;
    const to = next(g.dx), fast = Math.abs(g.dx) / Math.max(1, e.timeStamp - g.at) > 0.35 && Math.abs(g.dx) > 40;
    draw(0);
    if (e.type === 'touchcancel' || !to || !(fast || Math.abs(g.dx) > innerWidth * 0.28)) return ease(g.dx, 0, 160);
    const way = Math.sign(g.dx); leaving = true;
    ease(g.dx, way * innerWidth, 130, () => { if (location.hash !== `#/f/${id}`) return; slideFrom = -way; location.replace(`#/f/${to.id}`); });
  };
  el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
}

/** id가 있으면 편집. 없으면 parent 카테고리 안에 새 폴더를, parent도 없으면 새 카테고리를 만든다 */
function folderDialog(id, parent = null) {
  const f = id ? folder(id) : { name: '', emoji: '📁', parentId: parent }, isCat = f.parentId === null, what = isCat ? '카테고리' : '폴더';
  dlg.innerHTML = `<form><h2>${id ? `${what} 편집` : `새 ${what}`}</h2>
    ${isCat && !id ? '<p class="muted">카테고리를 만든 다음, 그 안에 영수증을 넣을 폴더를 만들어요.</p>' : ''}
    <label for="d-name">이름</label><input id="d-name" maxlength="40" required autocomplete="off" value="${esc(f.name)}" placeholder="${isCat ? '예: 사업' : '예: 2027 생활비'}">
    <div class="f"><label>이모티콘</label><div class="emojis">${EMOJI.map((e) => `<button type="button" data-e="${e}" aria-label="${e}">${e}</button>`).join('')}</div>
    <label for="d-emoji" style="margin-top:10px">다른 이모티콘 직접 입력</label><input id="d-emoji" autocomplete="off" value="${esc(f.emoji)}"></div>
    ${isCat ? '' : `<div class="f"><label for="d-parent">카테고리</label><select id="d-parent">${F.childrenOf(S.folders, null).map((c) => `<option value="${esc(c.id)}" ${c.id === f.parentId ? 'selected' : ''}>${esc(label(c))}</option>`).join('')}</select></div>`}
    <div class="row"><button type="button" class="btn sub" data-d="close">취소</button><button class="btn">저장</button></div>
    ${id ? `<button type="button" class="btn bad" data-d="del" style="width:100%;margin-top:6px">${what} 삭제</button>` : ''}</form>`;
  const em = $('#d-emoji'), mark = () => dlg.querySelectorAll('[data-e]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.e === em.value));
  mark(); em.oninput = mark;
  dlg.onclick = (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.e) { em.value = t.dataset.e; mark(); }
    if (t.dataset.d === 'close') dlg.close();
    if (t.dataset.d === 'del') deleteFolder(id);
  };
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#d-name').value.trim(); if (!name) return toast('이름을 적어 주세요');
    const seg = [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(em.value.trim())];
    const emoji = seg[0]?.segment || '📁', parentId = isCat ? null : $('#d-parent').value, made = id || uid();
    const next = id
      ? F.moveTo(S.folders, id, parentId).map((x) => (x.id === id ? { ...x, name, emoji } : x))
      : [...S.folders, { id: made, name, emoji, parentId, order: F.nextOrder(S.folders, parentId) }];
    if (!await commitFolders(next)) return;
    dlg.close(); render();
    if (isCat && !id) folderDialog(null, made); // 이어서 그 안에 폴더를 만든다
  };
  if (!dlg.open) dlg.showModal();
}
/** 영수증이 든 폴더는 옮길 곳을 직접 고르게 한다 */
function deleteFolder(id) {
  const f = folder(id), rest = F.removeFolder(S.folders, id), held = S.receipts.filter((r) => r.folderId === id);
  if (F.childrenOf(S.folders, id).length) return toast('안에 든 폴더를 먼저 옮기거나 지워 주세요');
  if (!rest) return toast('마지막 폴더는 지울 수 없어요');
  dlg.innerHTML = `<form><h2>‘${esc(f.name)}’${F.isFolder(f) ? ' 폴더' : ' 카테고리'}를 지울까요?</h2>
    ${held.length ? `<div class="f"><label for="d-to">안에 든 영수증 ${held.length}장을 옮길 폴더</label><select id="d-to" required><option value="">골라 주세요</option>${options(null, rest)}</select></div>` : ''}
    <div class="row f"><button type="button" class="btn sub" data-d="close">취소</button><button class="btn" id="d-del">지우기</button></div></form>`;
  dlg.onclick = (e) => { if (e.target.closest('[data-d=close]')) dlg.close(); };
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const to = $('#d-to')?.value; if (held.length && !to) return toast('옮길 폴더를 골라 주세요');
    const moving = S.receipts.filter((r) => r.folderId === id);
    try { await db.saveFolders(rest, moving.map((r) => ({ ...r, folderId: to }))); } catch (err) { return oops('지우지 못했어요')(err); }
    moving.forEach((r) => { r.folderId = to; });
    S.folders = rest;
    if (S.saveTo === id) setSaveTo(to || F.foldersOf(rest)[0].id);
    dlg.close(); go('#/folders');
  };
}
async function commitFolders(next) {
  try { await db.saveFolders(next); S.folders = next; return true; } catch (e) { oops('저장하지 못했어요')(e); return false; }
}
function setSaveTo(id) { S.saveTo = id; db.setMeta('saveTo', id).catch(oops('설정을 저장하지 못했어요')); }

function saveToDialog() {
  dlg.innerHTML = `<h2>어느 폴더에 저장할까요?</h2>${F.childrenOf(S.folders, null).filter((c) => F.childrenOf(S.folders, c.id).length).map((c) => `<section class="group"><h3>${esc(label(c))}</h3><ul class="tree">${F.childrenOf(S.folders, c.id).map((f) => `<li><button class="open" data-id="${esc(f.id)}"><span class="emoji">${esc(f.emoji)}</span><span class="grow"><b>${esc(f.name)}</b></span>${f.id === S.saveTo ? '<span class="here">✓</span>' : ''}</button></li>`).join('')}</ul></section>`).join('')}<div class="row" style="margin-top:14px"><button class="btn sub" data-d="close">닫기</button></div>`;
  dlg.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.id) { setSaveTo(b.dataset.id); const p = $('[data-act=saveTo]'); if (p) p.innerHTML = saveInto(); if ($('#recent')) drawHome(); }
    dlg.close();
  };
  dlg.showModal();
}

/* ---------- 내보내기 ---------- */
/** 완성된 파일을 공유 창으로 넘긴다. 아이폰은 누른 직후에만 공유 창을 열 수 있어 버튼을 한 번 더 누르게 한다. */
function handOff(files, title, text, onDone, batch = files.length) {
  const mb = files.reduce((n, f) => n + f.size, 0) / 1e6, groups = [];
  for (let i = 0; i < files.length; i += batch) groups.push(files.slice(i, i + batch));
  const sent = new Set();
  dlg.innerHTML = `<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><p class="muted">크기: ${mb.toFixed(1)}MB${mb > 20 ? '. 이메일로는 너무 클 수 있으니 기간을 나누거나 ‘파일에 저장’을 이용해 주세요.' : ''}</p>
    ${groups.map((g, i) => `<button class="btn" data-g="${i}" style="width:100%;margin-top:8px">${groups.length > 1 ? `${i * batch + 1}~${i * batch + g.length}번째 ` : ''}저장 또는 보내기</button>`).join('')}
    <button class="btn sub" data-d="close" style="width:100%;margin-top:8px">닫기</button>`;
  dlg.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.d === 'close') return dlg.close();
    const g = groups[b.dataset.g]; if (!g) return;
    try {
      if (navigator.canShare?.({ files: g })) await navigator.share({ files: g });
      else for (const f of g) {
        const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = f.name; a.click();
        setTimeout(() => URL.revokeObjectURL(u), 6e4); await new Promise((r) => setTimeout(r, 150));
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      console.error(err);
      if (g.length > 20) { toast('한 번에 보내기엔 많아서 20장씩 나눴어요'); return handOff(files, title, text, onDone, 20); }
      return toast('보내지 못했어요. 다시 눌러 주세요');
    }
    sent.add(b.dataset.g); b.textContent = '✓ ' + b.textContent.replace('✓ ', '');
    if (sent.size === groups.length) { dlg.close(); onDone?.(); }
  };
  if (!dlg.open) dlg.showModal();
}

function exportDialog(id) {
  const f = folder(id), ids = F.withDescendants(S.folders, id), list = S.receipts.filter((r) => ids.includes(r.folderId)).sort(byDate);
  if (!list.length) return toast('내보낼 영수증이 없어요');
  dlg.innerHTML = `<form><h2>${esc(label(f))} 내보내기</h2>
    <label for="x-when">기간</label><select id="x-when">${periods(list).map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
    <div class="f kinds"><label><input type="radio" name="kind" value="pdf" checked><span><b>PDF</b><span class="muted" data-n="pdf"></span></span></label>
    <label><input type="radio" name="kind" value="img"><span><b>개별 이미지</b><span class="muted" data-n="img"></span></span></label></div>
    <p class="note" id="x-warn" hidden></p>
    <div class="row"><button type="button" class="btn sub" data-d="close">취소</button><button class="btn" id="x-go">만들기</button></div></form>`;
  const picked = () => list.filter((r) => r.date.startsWith($('#x-when').value));
  const show = () => {
    const p = picked(), n = p.filter((r) => needsCheck(r) || r.pending).length;
    $('[data-n=pdf]').textContent = `${p.length}장을 파일 1개로, 금액과 메모 포함`;
    $('[data-n=img]').textContent = `영수증마다 따로, 이미지 ${p.length}개`;
    $('#x-warn').hidden = !n; $('#x-warn').textContent = `아직 확인하지 않은 영수증이 ${n}장 있어요.`;
  };
  $('#x-when').onchange = show; show();
  dlg.onclick = (e) => { if (e.target.closest('[data-d=close]')) dlg.close(); };
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const p = picked(), kind = $('[name=kind]:checked').value, go = $('#x-go'), form = e.target;
    const step = (i) => { go.textContent = `${i} / ${p.length}`; }; go.disabled = true;
    try {
      const when = $('#x-when').selectedOptions[0].textContent;
      const files = kind === 'pdf' ? [await pdfFile(`${f.name} ${when}`, p, money, step)] : await imageFiles(p, step);
      if (!dlg.open || !form.isConnected) return; // 만드는 동안 닫았다
      handOff(files, kind === 'pdf' ? 'PDF가 준비됐어요' : `이미지 ${files.length}개가 준비됐어요`,
        kind === 'pdf' ? '메일로 보내거나 ‘파일에 저장’을 고를 수 있어요.' : '메일로 보내거나, ‘이미지 저장’을 고르면 사진 앱에 한 장씩 들어가요.');
    } catch (err) { oops('내보내지 못했어요')(err); if (go.isConnected) { go.disabled = false; go.textContent = '만들기'; } }
  };
  dlg.showModal();
}

/* ---------- 백업 ---------- */
async function backup(btn) {
  if (!S.receipts.length) return toast('백업할 영수증이 없어요');
  btn.disabled = true; btn.textContent = '만드는 중…';
  try {
    const blob = await exportBackup(S.folders, S.receipts);
    const file = new File([blob], `영수증-백업-${new Date().toISOString().slice(0, 10)}.zip`, { type: 'application/zip' });
    handOff([file], '백업이 준비됐어요', `영수증 ${S.receipts.length}장. ‘파일에 저장’을 고르면 iCloud Drive에 넣을 수 있어요.`, () => {
      S.lastBackup = Date.now(); db.setMeta('lastBackup', S.lastBackup).catch(console.error); render();
    });
  } catch (e) { oops('백업을 만들지 못했어요')(e); }
  finally { btn.disabled = false; btn.textContent = '백업 만들기'; }
}
async function restore(file) {
  toast('불러오는 중…');
  try {
    const { added, skipped } = await importBackup(file, S.folders, S.receipts);
    await load(); render();
    S.receipts.filter((r) => r.pending).forEach((r) => readQueue(r.id));
    fillOld();
    toast(`${added}장을 불러왔어요${skipped ? ` (이미 있는 ${skipped}장은 그대로)` : ''}`);
  } catch (e) { await load(); render(); oops(/[가-힣]/.test(e.message) ? e.message : '백업 파일을 읽지 못했어요')(e); }
}

/* ---------- 버튼과 입력 ---------- */
const act = {
  shutter: () => { const v = $('video'); capture(v, v.videoWidth, v.videoHeight); },
  album: () => $('#pick').click(), native: () => $('#shoot').click(),
  saveTo: saveToDialog, folders: () => go('#/folders'), cam: () => go('#/'), quick: () => go('#/cam'),
  camHere: (d) => { setSaveTo(d.id); act.native(); }, albumHere: (d) => { setSaveTo(d.id); act.album(); },
  search: () => { query = ''; go('#/folders'); addEventListener('hashchange', () => $('#q')?.focus(), { once: true }); },
  openFolder: (d) => go(`#/f/${d.id}`), open: (d) => go(`#/r/${d.id}`),
  upFolder: () => go('#/folders'),
  edit: () => { editing = !editing; folderList(); }, newCat: () => folderDialog(), newFolder: (d) => folderDialog(null, d.id), editFolder: (d) => folderDialog(d.id),
  up: async (d) => { if (await commitFolders(F.shift(S.folders, d.id, -1))) drawList(); },
  down: async (d) => { if (await commitFolders(F.shift(S.folders, d.id, 1))) drawList(); },
  export: (d) => exportDialog(d.id),
  backup: (d, b) => backup(b), restore: () => $('#restore').click(),
  zoom: (d, b) => b.classList.toggle('big'),
  toFolder: () => go(`#/f/${cur().folderId}`), crop: () => go(`#/crop/${cur().id}`),
  only: (d) => { only = only === d.c ? null : d.c; const y = scrollY; render(); scrollTo(0, y); },
  setCat: (d) => {
    const r = cur(); r.catAt = Date.now(); setField(r, 'cat', d.c); fillDetail(r);
    toast(merchantKey(r.merchant).length >= 3 ? `다음부터 ${r.merchant} 영수증은 ${catOf(d.c).name}에 넣을게요` : `${catOf(d.c).name}에 넣었어요`);
  },
  checked: () => { const r = cur(); r.checked = true; save(r); hints(r); },
  reread: () => { const r = cur(); reread(r.id); fillDetail(r); },
  useSum: () => { const r = cur(); setField(r, 'total', sumOf(r)); fillDetail(r); },
  usePrinted: () => { const r = cur(); setField(r, 'total', r.printed); fillDetail(r); },
  calc: (d) => { const r = cur(), v = calc(r, d.k); if (v === null) return; setField(r, d.k, v); fillDetail(r); },
  delReceipt: async () => {
    const r = cur(); if (!confirm('이 영수증을 지울까요? 되돌릴 수 없어요.')) return;
    try { await db.deleteReceipt(r.id); } catch (e) { return oops('지우지 못했어요')(e); }
    S.receipts = S.receipts.filter((x) => x !== r); go(`#/f/${r.folderId}`);
  },
};
const cur = () => receipt(location.hash.split('/')[2]);
app.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) act[b.dataset.act](b.dataset, b); });
app.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'q') { query = el.value; return drawList(); }
  const k = el.dataset.k, r = cur(); if (!k || !r) return;
  if (k === 'date' && !el.value) return;
  if (k === 'card') el.value = el.value.replace(/\D/g, '').slice(0, 4);
  setField(r, k, FIELDS.some((f) => f[0] === k) ? cents(el.value) : el.value);
  if (k === 'merchant' && r.text !== undefined && !r.edited.includes('cat')) { guessCat(r); save(r); for (const b of app.querySelectorAll('.cats button')) b.setAttribute('aria-pressed', b.dataset.c === r.cat); }
  hints(r);
});
app.addEventListener('focusout', (e) => { const r = cur(), k = e.target.dataset?.k; if (r && FIELDS.some((f) => f[0] === k) && e.target.matches('input')) e.target.value = plain(r[k]); });
for (const id of ['pick', 'shoot']) $('#' + id).onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) fromFile(f); };
$('#restore').onchange = (e) => { const f = e.target.files[0]; if (f) restore(f).finally(() => { e.target.value = ''; }); };

/* ---------- 시작 ---------- */
async function load() {
  [S.folders, S.receipts, S.saveTo, S.lastBackup] = await Promise.all([db.all('folders'), db.all('receipts'), db.getMeta('saveTo'), db.getMeta('lastBackup')]);
  if (!S.folders.length) {
    const y = new Date().getFullYear();
    S.folders = [{ id: 'c-tax', name: '세금보고', emoji: '🧾', parentId: null, order: 0 }, { id: 'c-home', name: '가계부', emoji: '🏠', parentId: null, order: 1 },
      { id: 'tax', name: `${y} 세금보고`, emoji: '🧾', parentId: 'c-tax', order: 0 }, { id: 'home', name: `${y} 가계부`, emoji: '🏠', parentId: 'c-home', order: 0 }];
    await db.saveFolders(S.folders);
  }
  // 예전 방식으로 저장된 폴더나 불러온 백업을 '카테고리 > 폴더'로 맞춘다
  const t = F.tidy(S.folders, S.receipts, S.saveTo);
  if (t.changed) {
    await db.saveFolders(t.folders, t.moved);
    S.folders = t.folders; t.moved.forEach((m) => { receipt(m.id).folderId = m.folderId; });
  }
  if (t.saveTo !== S.saveTo) setSaveTo(t.saveTo);
}
addEventListener('hashchange', render);
load().then(() => {
  history.replaceState(null, '', '#/'); // 켤 때는 항상 첫 화면
  fixNames();
  render();
  S.receipts.filter((r) => r.pending).forEach((r) => readQueue(r.id));
  // 새 방식으로 다시 읽는 것은 합계를 못 읽었거나 확인 표시가 남은 영수증뿐이다. 이미 다 된 영수증은 건드리지 않는다
  const again = S.receipts.filter((r) => !r.pending && (r.readV || 1) < READ_V && ((r.total === null && !r.edited.includes('total')) || !r.checked && (r.sum || needsCheck(r) || r.guessed.includes('date')))); again.forEach((r) => reread(r.id));
  if (again.length) toast(`새 버전으로 영수증 ${again.length}장을 다시 읽고 있어요`); else if (sessionStorage.fresh) toast('새 버전으로 바꿨어요');
  sessionStorage.removeItem('fresh');
  fixScreens();
  fillOld();
  navigator.storage?.persist?.().catch(() => {});
}).catch((e) => { console.error(e); app.innerHTML = '<p class="empty">저장소를 열 수 없어요. 개인정보 보호 모드라면 일반 모드로 열어 주세요.</p>'; });
// 새 버전을 다 받으면 저절로 바꿔 끼운다. 찍거나 고치는 중이면 첫 화면이나 폴더 목록으로 돌아왔을 때
const sw = navigator.serviceWorker; let renew = false, taking = 0;
const renewNow = () => { if (renew && !dlg.open && !capturing && Date.now() - taking > 180000 && ['', '#/', '#/folders'].includes(location.hash) && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { renew = false; sessionStorage.fresh = 1; location.reload(); } };
if (sw) {
  let had = !!sw.controller; // 처음 설치할 때의 신호는 새 버전이 아니다
  sw.addEventListener('controllerchange', () => { if (had) { renew = true; renewNow(); } had = true; });
  sw.register('sw.js', { updateViaCache: 'none' }).then((g) => document.addEventListener('visibilitychange', () => { if (!document.hidden) { g.update().catch(() => {}); renewNow(); } })).catch(console.error);
  addEventListener('hashchange', renewNow);
  // 아이폰 카메라나 앨범을 열어 둔 동안 바꾸면 고른 사진을 잃는다
  for (const s of ['#pick', '#shoot', '#restore']) { $(s).addEventListener('click', () => { taking = Date.now(); }); for (const e of ['change', 'cancel']) $(s).addEventListener(e, () => { taking = 0; }); }
}
