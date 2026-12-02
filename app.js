(function () {
'use strict';

/* ================= إعدادات وأدوات صغيرة ================= */
const $ = s => document.querySelector(s);
const Q = new URLSearchParams(location.search);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STATIC = Q.has('static') || REDUCED;   // من غير حركة: الخريطة بتعرض المسار كله مرة واحدة
const DEBUG = Q.has('debug');
const FAR_M = 3000;          // أبعد من كده: تنبيه "هتحتاج مواصلات"
const SHEET_TIMEOUT = 8000;  // مهلة تحميل الشيت قبل ما نرجع لـ data.json

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fail(msg) {
  $('#info').innerHTML = `<div class="warn"><b>${esc(msg)}</b></div><div class="row"><button class="p" id="retry" type="button">↻ جرّب تاني</button></div>`;
  $('#retry').onclick = () => location.reload();
}
if (!window.L) { fail('مكتبة الخريطة ما اتحملتش. اتأكد من النت وجرّب تاني.'); return; }

/* ================= الخريطة ================= */
const map = L.map('map', { zoomControl: false, attributionControl: false, minZoom: 11, maxZoom: 21 }).setView([21.4225, 39.8262], 15);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap',   // بعد 19 الخريطة بتكبّر نفس المربعات (الشارع أقرب بس مش أوضح)
  updateWhenZooming: false   // مايحمّلش مربعات وسيطة وقت الزوم (أخف على الموبايل)
}).addTo(map);

let HOTELS = [], HARAM = null, markers = {}, cur = null, token = 0, anim = null;
const R = { ghost: null, done: null, head: null, walker: null, gate: null, meetH: null, meetG: null };   // طبقات المسار

/* أزرار التكبير / التصغير / الرجوع */
const zin = $('#zin'), zout = $('#zout');
function syncZoom() { zin.disabled = map.getZoom() >= map.getMaxZoom(); zout.disabled = map.getZoom() <= map.getMinZoom(); }
zin.onclick = () => map.zoomIn();
zout.onclick = () => map.zoomOut();
$('#home').onclick = () => overview();
$('#street').onclick = () => { const c = map.getCenter(); window.open(svUrl(c.lat.toFixed(6), c.lng.toFixed(6)), '_blank', 'noopener'); };
map.on('zoomend', syncZoom); syncZoom();

/* ================= قراءة البيانات (شيت CSV أو data.json) ================= */
function parseCSV(t) {
  const rows = []; let r = [], c = '', q = false; t = t.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch == '"') { if (t[i + 1] == '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch == '"') q = true;
    else if (ch == ',') { r.push(c); c = ''; }
    else if (ch == '\n' || ch == '\r') { if (ch == '\r' && t[i + 1] == '\n') i++; r.push(c); c = ''; if (r.length > 1 || r[0]) rows.push(r); r = []; }
    else c += ch;
  }
  if (c || r.length) { r.push(c); rows.push(r); }
  const head = (rows.shift() || []).map(k => k.trim());
  return { head, list: rows.map(x => Object.fromEntries(head.map((k, i) => [k, (x[i] || '').trim()]))) };
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const west = s => String(s ?? '').replace(/[٠-٩]/g, d => AR_DIGITS.indexOf(d)).replace(/٫/g, '.').trim();   // أرقام عربية → غربية
const num = v => { if (typeof v === 'number') return v; let s = west(v); if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.'); return s === '' ? NaN : Number(s); };
const okPt = p => p && isFinite(p[0]) && isFinite(p[1]);

function parseRoute(v) {
  if (Array.isArray(v)) return v.map(p => [num(p[0]), num(p[1])]).filter(okPt);
  return west(v).replace(/،/g, ',').replace(/؛/g, ';').split(';').map(p => p.split(',').map(num)).filter(p => p.length === 2 && okPt(p));
}

/* بيرجّع نفس هيكل البيانات القديم بالظبط. الصف اللي إحداثياته ناقصة أو غلط بيتتجاهل ومابيوقّفش الباقي. */
function clean(o) {
  const lat = num(o.lat), lng = num(o.lng);
  if (!String(o.id || '').trim() || !isFinite(lat) || !isFinite(lng)) return null;
  let gl = num(o.gate_lat), gg = num(o.gate_lng);
  if (!isFinite(gl) || !isFinite(gg)) { gl = HARAM.lat; gg = HARAM.lng; }
  // نقطة تجمع الفندق: لو مكتوبة في الشيت تتستخدم، وإلا بتبقى مدخل الفندق
  let ml = num(o.meet_lat), mg = num(o.meet_lng); const hotelCustom = isFinite(ml) && isFinite(mg);
  if (!hotelCustom) { ml = lat; mg = lng; }
  // نقطة تجمع الحرم: من الشيت، وإلا من data.json (haram.meet_*)، وإلا الباب نفسه
  let hl = num(o.haram_meet_lat), hg = num(o.haram_meet_lng), haramCustom = isFinite(hl) && isFinite(hg);
  if (!haramCustom && HARAM.meet) { hl = HARAM.meet.lat; hg = HARAM.meet.lng; haramCustom = true; }
  if (!haramCustom) { hl = gl; hg = gg; }
  let route = parseRoute(o.route);
  const hasRoute = route.length > 1;
  if (!hasRoute) route = [[lat, lng], [gl, gg]];
  const mode = hasRoute && String(o.route_mode).trim().toLowerCase() === 'path' ? 'path' : 'direction';  // مفيش "مسار فعلي" من غير نقاط مسار
  return {
    id: String(o.id).trim(), name: String(o.name || '').trim(),
    stars: Math.min(5, Math.max(0, Math.round(num(o.stars)) || 0)),
    lat, lng, verified: /^(yes|y|1|true|نعم)$/i.test(west(o.verified)),   // أي حاجة غير "yes" = غير مؤكد (الأمان أولاً)
    area: String(o.area || '').trim(), hamsa_dist: String(o.hamsa_dist || '').trim(), hamsa_walk: String(o.hamsa_walk || '').trim(),
    gate: String(o.gate || '').trim(), gate_lat: gl, gate_lng: gg,
    dist_m: num(o.dist_m), walk_min: num(o.walk_min), route_mode: mode, route, note: String(o.note || '').trim(),
    photo: safeUrl(o.photo),   // عمود اختياري: صورة مدخل الفندق
    meet: { lat: ml, lng: mg, custom: hotelCustom, name: String(o.meet_name || '').trim() || 'تجمع الفندق' },
    meetH: { lat: hl, lng: hg, custom: haramCustom, name: String(o.haram_meet_name || (HARAM.meet && HARAM.meet.name) || '').trim() || 'تجمع الحرم' },
    meet_note: String(o.meet_note || '').trim()
  };
}

/* بيقبل مسار نسبي (photos/x.jpg) أو رابط https بس. أي حاجة تانية (javascript: مثلاً) بتتتجاهل. */
function safeUrl(v) {
  const s = String(v || '').trim();
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (/^[\w][\w\-\/.%]*$/.test(s)) return s;
  return '';
}

function uniq(list) { const seen = new Set(); return list.filter(h => { if (seen.has(h.id)) { console.warn('id مكرر، اتجاهل:', h.id); return false; } seen.add(h.id); return true; }); }

async function getText(url) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), SHEET_TIMEOUT);
  try { const r = await fetch(url, { signal: c.signal, cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); }
  finally { clearTimeout(t); }
}

async function load() {
  const url = (window.HAMSA_SHEET_CSV || '').trim();
  // الاتنين بيتحمّلوا مع بعض بدل ورا بعض
  const [fbRes, shRes] = await Promise.allSettled([
    fetch('data.json').then(r => { if (!r.ok) throw new Error('data.json HTTP ' + r.status); return r.json(); }),
    url ? getText(url).then(t => { const p = parseCSV(t); if (!p.head.includes('id') || !p.head.includes('lat')) throw new Error('الرابط مش شيت فنادق (غالباً مش منشور CSV)'); return p.list; }) : Promise.resolve(null)
  ]);
  if (fbRes.status !== 'fulfilled') throw fbRes.reason;
  const fb = fbRes.value; HARAM = { lat: num(fb.haram && fb.haram.lat), lng: num(fb.haram && fb.haram.lng) };
  if (!okPt([HARAM.lat, HARAM.lng])) throw new Error('إحداثيات الحرم ناقصة في data.json');
  if (fb.haram && isFinite(num(fb.haram.meet_lat)) && isFinite(num(fb.haram.meet_lng))) HARAM.meet = { lat: num(fb.haram.meet_lat), lng: num(fb.haram.meet_lng), name: String(fb.haram.meet_name || '').trim() };
  let list = null, src = 'data.json';
  if (shRes.status === 'fulfilled' && shRes.value) { const l = uniq(shRes.value.map(clean).filter(Boolean)); if (l.length) { list = l; src = 'sheet'; } }
  else if (shRes.status === 'rejected') console.warn('الشيت ماتحملش، بنستخدم data.json:', shRes.reason);
  if (!list) list = uniq((fb.hotels || []).map(clean).filter(Boolean));
  if (!list.length) throw new Error('مفيش فنادق صالحة');
  return { list, src };
}

/* ================= رموز الخريطة ================= */
const pin = (txt, cls) => L.divIcon({ className: '', html: `<div class="pin ${cls || ''}">${txt}</div>`, iconSize: [34, 34], iconAnchor: [17, 17] });
const label = (txt, cls) => L.divIcon({ className: '', html: `<div class="lbl ${cls}">${esc(txt)}</div>`, iconSize: null });
const meetIcon = (txt, dot) => L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="meet${dot ? ' dot' : ''}"><span class="meet-tag">📍 ${esc(txt)}</span>${dot ? '<i class="meet-dot"></i>' : ''}</div>` });
const svUrl = (lat, lng) => 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' + lat + ',' + lng;   // شوف الشارع من جوه (جوجل ستريت فيو)
function zoomTo(p, z) { map.flyToBounds(L.latLngBounds([[p.lat, p.lng], [p.lat, p.lng]]), { ...pad(), duration: 1, maxZoom: z || 20, animate: !STATIC }); }
const walkerIcon = L.divIcon({ className: '', html: '<div class="walker"></div>', iconSize: [22, 22], iconAnchor: [11, 11] });

/* مساحة الخريطة اللي مش مغطيّاها البطاقة السفلية */
function pad() {
  const d = $('#dock');
  return innerWidth >= 800
    ? { paddingTopLeft: [d.offsetWidth + 120, 70], paddingBottomRight: [90, 50] }   // البطاقة على الشمال + لافتة الباب ليها مساحة
    : { paddingTopLeft: [84, 64], paddingBottomRight: [50, d.offsetHeight + 20] };   // 84 = عرض أزرار الزوم + هامش
}
function fit(animate) {
  const pts = HOTELS.filter(h => !(h.dist_m > FAR_M)).map(h => [h.lat, h.lng]).concat([[HARAM.lat, HARAM.lng]]);
  map.flyToBounds(L.latLngBounds(pts), { ...pad(), duration: 0.9, maxZoom: 17, animate: !!animate && !STATIC });
}

/* ================= بطاقة الفندق ================= */
const fmtDist = m => !isFinite(m) ? '—' : m >= 1000 ? (m / 1000).toFixed(1) + ' كم' : Math.round(m) + ' متر';
function fmtMin(m) {
  if (!isFinite(m) || m <= 0) return '—';
  if (m < 60) return m + ' دقيقة';
  const h = Math.floor(m / 60), r = m % 60, w = h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h <= 10 ? h + ' ساعات' : h + ' ساعة';
  return w + (r ? ' و' + r + ' دقيقة' : '');
}
const HINT = '<p class="hint">دوس على أي فندق من القائمة أو من الخريطة، والخريطة هتقرّب عليه وتوريك الطريق للحرم.</p>';

function infoHTML(h) {
  const far = h.dist_m > FAR_M;
  let w = '';
  if (!h.verified) w += `<div class="warn" role="alert"><b>⚠ مكان الفندق غير مؤكد</b>الدبوس ده أقرب نتيجة لقيناها ومش مطابق لصفحة همسة، فالمسار والوقت تقريبيين. اتأكد من همسة قبل ما تتحرك.</div>`;
  if (far) w += `<div class="warn"><b>المسافة كبيرة (${(h.dist_m / 1000).toFixed(1)} كم)</b>الغالب هتحتاج مواصلات مش مشي.</div>`;
  if (h.note && !(!h.verified && h.note.includes('غير مؤكد'))) w += `<div class="note">${esc(h.note)}</div>`;
  const dirTxt = h.route_mode === 'path'
    ? 'المسار على الخريطة مأخوذ من بيانات خرائط مفتوحة (تقريبي).'
    : 'الخط المتقطع بيوضح الاتجاه للباب بس، مش مسار المشي الفعلي. حواليه شوارع وأنفاق ومناطق مشاة، فاتبع اللافتات ورجال الأمن.';
  const g = 'https://www.google.com/maps/dir/?api=1&travelmode=walking&origin=' + h.lat + ',' + h.lng + '&destination=' + h.gate_lat + ',' + h.gate_lng;
  const said = [h.hamsa_dist, h.hamsa_walk].filter(Boolean).join('، ');
  return `<h2>${esc(h.name)}<span class="stars" role="img" aria-label="${h.stars} نجوم">${'★'.repeat(h.stars)}</span></h2>
 <div class="area">${h.verified ? esc(h.area) : 'المكتوب في صفحة همسة: ' + esc(h.area)}</div>
 ${w}
 <div class="row"><button class="p" id="pp" type="button"></button><button id="rp" type="button">↻ أعد الحركة</button></div>
 <div class="facts${h.verified ? '' : ' bad'}"><div><b>${fmtMin(h.walk_min)}</b>مشي تقريبي</div><div><b>${fmtDist(h.dist_m)}</b>المسافة للباب</div><div class="wide"><b>${esc(h.gate || '—')}</b>أقرب باب</div></div>
 <div class="meets"><b>📍 نقاط التجمع</b>
  <div class="row"><button id="zh" type="button">${esc(h.meet.name)}: قرّب</button><a target="_blank" rel="noopener" href="${svUrl(h.meet.lat, h.meet.lng)}">👁 الشارع من جوه</a></div>
  <div class="row"><button id="zg" type="button">${esc(h.meetH.name)}: قرّب</button><a target="_blank" rel="noopener" href="${svUrl(h.meetH.lat, h.meetH.lng)}">👁 الشارع من جوه</a></div>
  ${h.meet_note ? `<div class="small">${esc(h.meet_note)}</div>` : ''}</div>
 ${h.photo ? `<figure class="photo"><img class="ph" src="${esc(h.photo)}" alt="مدخل فندق ${esc(h.name)}" loading="lazy" decoding="async"><figcaption>${h.verified ? 'صورة المدخل من صفحة همسة.' : 'صورة تقريبية من صفحة همسة، وممكن ما تكونش للفندق نفسه.'}</figcaption></figure>` : ''}
 <div class="small">الوقت والمسافة تقدير من خرائط جوجل للمشي العادي. وقت الزحمة (الصلوات والمواسم) بيزيد.${said ? ' صفحة همسة بتقول: ' + esc(said) + '.' : ''}</div>
 <div class="note">${dirTxt}</div>
 <div class="row"><a target="_blank" rel="noopener" href="${g}">${h.verified ? 'افتح في خرائط جوجل' : 'خرائط جوجل (مكان تقريبي)'}</a><button id="back" type="button">كل الفنادق</button></div>`;
}

function setUrl(id) {
  try { const p = new URLSearchParams(location.search); id ? p.set('h', id) : p.delete('h'); const s = p.toString(); history.replaceState(null, '', location.pathname + (s ? '?' + s : '')); } catch (e) { /* مش مهم */ }
}

function markSelected(id) {
  document.querySelectorAll('.chip').forEach(c => { const on = c.dataset.id === id; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
  for (const k in markers) { const m = markers[k], on = k === id, e = m.getElement(); if (e && e.firstChild) e.firstChild.classList.toggle('sel', on); m.setZIndexOffset(on ? 1000 : 0); }
}

function showBanner(h) {
  const b = $('#banner');
  if (h && !h.verified) { b.textContent = '⚠ مكان هذا الفندق غير مؤكد'; b.hidden = false; } else b.hidden = true;
}

/* ================= اختيار فندق ================= */
function select(id) {
  const h = HOTELS.find(x => x.id === id); if (!h) return;
  const my = ++token; cur = h;
  stopAnim(); clearRoute(); markSelected(id); showBanner(h); setUrl(id);
  $('#info').innerHTML = infoHTML(h);
  const ph = $('#info img.ph');
  if (ph) ph.addEventListener('error', () => {   // لو الصورة ماتحملتش: جرّب نفس الاسم في الفولدر الرئيسي، وإلا اخفيها
    const src = ph.getAttribute('src'), base = src.split('/').pop();
    if (!ph.dataset.fb && !/^https:/i.test(src) && base !== src) { ph.dataset.fb = 1; ph.src = base; } else ph.closest('figure').remove();
  });
  $('#zh').onclick = () => zoomTo(h.meet, 20); $('#zg').onclick = () => zoomTo(h.meetH, 20);
  $('#pp').onclick = togglePlay; $('#rp').onclick = () => play(true); $('#back').onclick = () => overview();

  drawRoute(h);
  const bounds = L.latLngBounds(h.dist_m > FAR_M ? [[h.lat, h.lng], [h.gate_lat, h.gate_lng]] : h.route.concat([[h.gate_lat, h.gate_lng], [h.meetH.lat, h.meetH.lng], [h.meet.lat, h.meet.lng]]));
  settle(my, () => {                       // الحركة تبدأ لما الخريطة تخلّص طيران، مش بعد وقت ثابت
    if (STATIC) { renderAt(1); anim.done = true; anim.el = anim.dur; syncBtn(); }
    else setTimeout(() => { if (my === token) play(true); }, 250);
  });
  syncBtn();
  // أي قراءة بتجبر المتصفح يحسب التخطيط (scrollTop / offsetHeight) بنأجلها لآخر الشغل في الإطار الجاي،
  // عشان التخطيط يتحسب مرة واحدة بدل ما يتحسب بعد كل تعديل
  requestAnimationFrame(() => {
    if (my !== token) return;
    $('#sheet').scrollTop = 0;     // مهم: العنوان والتحذير لازم يبانوا دايماً من فوق، حتى لو البطاقة كانت مسحوبة لتحت
    const chip = document.querySelector('.chip.on'); if (chip) chip.scrollIntoView({ inline: 'center', block: 'nearest' });
    map.flyToBounds(bounds, { ...pad(), duration: 1.2, maxZoom: 18, animate: !STATIC });
  });
}

function settle(my, cb) {
  let fired = false, t;
  const go = () => { if (fired) return; fired = true; clearTimeout(t); map.off('moveend', go); if (my === token) cb(); };
  map.on('moveend', go); t = setTimeout(go, 2500);   // شبكة أمان لو moveend ماجاش
}

function overview() {
  const my = ++token; stopAnim(); clearRoute(); cur = null;
  markSelected(null); showBanner(null); setUrl(null);
  $('#info').innerHTML = HINT;
  requestAnimationFrame(() => { if (token !== my) return; $('#sheet').scrollTop = 0; fit(true); });
}

/* ================= رسم المسار والحركة ================= */
function clearRoute() { for (const k in R) { if (R[k]) { map.removeLayer(R[k]); R[k] = null; } } }

function drawRoute(h) {
  const color = h.verified ? '#0f5a43' : '#b3261e', solid = h.route_mode === 'path';
  const base = { color, lineCap: 'round', lineJoin: 'round', interactive: false, dashArray: solid ? null : '4 12' };
  const pts = h.route.map(p => L.latLng(p[0], p[1]));
  R.ghost = L.polyline(pts, { ...base, weight: solid ? 6 : 5, opacity: 0.28 }).addTo(map);     // المسار كله باهت من الأول
  R.done = L.polyline([], { ...base, weight: solid ? 7 : 6, opacity: 0.95 }).addTo(map);       // الجزء اللي اتمشّى (بيتحدّث بس لما نعدّي نقطة)
  R.head = L.polyline([], { ...base, weight: solid ? 7 : 6, opacity: 0.95 }).addTo(map);       // آخر مقطع (نقطتين بس كل إطار)
  R.gate = L.marker([h.gate_lat, h.gate_lng], { icon: label(h.gate || 'الباب', 'gate'), interactive: false, keyboard: false, zIndexOffset: 600 }).addTo(map);
  R.meetG = L.marker([h.meetH.lat, h.meetH.lng], { icon: meetIcon(h.meetH.name, true), interactive: false, keyboard: false, zIndexOffset: 700 }).addTo(map);
  R.meetH = L.marker([h.meet.lat, h.meet.lng], { icon: meetIcon(h.meet.name, h.meet.custom), interactive: false, keyboard: false, zIndexOffset: 700 }).addTo(map);
  R.walker = L.marker(pts[0], { icon: walkerIcon, interactive: false, keyboard: false, zIndexOffset: 900 }).addTo(map);
  const seg = [0]; for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1] + pts[i - 1].distanceTo(pts[i]));
  const tot = seg[seg.length - 1] || 1;
  anim = { pts, seg, tot, dur: Math.min(9000, Math.max(3500, tot * 6)), el: 0, last: 0, raf: 0, playing: false, done: false, i: 0 };
}

function renderAt(k) {
  const a = anim, d = k * a.tot, n = a.pts.length;
  let i = 1; while (i < n - 1 && a.seg[i] < d) i++;
  if (a.i !== i) { R.done.setLatLngs(i > 1 ? a.pts.slice(0, i) : []); a.i = i; }
  const A = a.pts[i - 1], B = a.pts[i], f = Math.min(1, Math.max(0, (d - a.seg[i - 1]) / ((a.seg[i] - a.seg[i - 1]) || 1)));
  const p = L.latLng(A.lat + (B.lat - A.lat) * f, A.lng + (B.lng - A.lng) * f);
  R.head.setLatLngs([A, p]); R.walker.setLatLng(p);
}

function tick(now) {
  const a = anim; if (!a || !a.playing) return;
  a.el += Math.min(80, Math.max(0, now - a.last)); a.last = now;   // لو الموبايل وقف لحظة، الحركة ماتقفزش
  const k = Math.min(1, a.el / a.dur); renderAt(k);
  if (k >= 1) { a.playing = false; a.done = true; syncBtn(); return; }
  a.raf = requestAnimationFrame(tick);
}

function play(fromStart) {
  const a = anim; if (!a) return;
  if (fromStart || a.done) { a.el = 0; a.i = 0; a.done = false; }
  cancelAnimationFrame(a.raf);
  a.playing = true; a.last = performance.now(); renderAt(Math.min(1, a.el / a.dur));
  a.raf = requestAnimationFrame(tick); syncBtn();
}
function pause() { const a = anim; if (!a) return; a.playing = false; cancelAnimationFrame(a.raf); syncBtn(); }
function togglePlay() { if (anim) anim.playing ? pause() : play(false); }
function stopAnim() { if (anim) { anim.playing = false; cancelAnimationFrame(anim.raf); } anim = null; }
function syncBtn() {
  const b = $('#pp'); if (!b) return;
  const a = anim, mid = a && !a.playing && !a.done && a.el > 0;
  b.textContent = a && a.playing ? '❚❚ إيقاف مؤقت' : mid ? '▶ كمّل' : '▶ شغّل الحركة';
  b.setAttribute('aria-pressed', !!(a && a.playing));
}

/* ================= تشغيل ================= */
load().then(({ list, src }) => {
  HOTELS = list;
  L.marker([HARAM.lat, HARAM.lng], { icon: label('الحرم', 'haram'), title: 'الحرم', interactive: false, keyboard: false, zIndexOffset: 500 }).addTo(map);
  list.forEach((h, i) => {
    const m = L.marker([h.lat, h.lng], { icon: pin(i + 1, h.verified ? '' : 'bad'), title: h.name + (h.verified ? '' : ' (مكان غير مؤكد)'), riseOnHover: true }).addTo(map);
    m.on('click', () => select(h.id)); markers[h.id] = m;
    const el = m.getElement(); if (el) el.setAttribute('aria-label', 'فندق ' + h.name + (h.verified ? '' : '، مكانه غير مؤكد'));
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip' + (h.verified ? '' : ' bad'); b.dataset.id = h.id;
    b.textContent = (i + 1) + '. ' + h.name + (h.verified ? '' : ' ⚠'); b.onclick = () => select(h.id);
    $('#chips').appendChild(b);
  });
  $('#info').innerHTML = HINT;
  fit(false);
  const q = Q.get('h'); if (q) select(q);
  if (DEBUG) { console.info('مصدر البيانات:', src); window.__hamsa = { map, select, overview, get anim() { return anim; }, get src() { return src; } }; }
}).catch(e => { console.error(e); fail('حصلت مشكلة في تحميل بيانات الفنادق. اتأكد من النت وجرّب تاني.'); });
})();
