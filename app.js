console.info('همسة: نسخة app.js v3 (مباني 3D فوق القمر الصناعي)');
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
if (!window.maplibregl) { fail('مكتبة الخريطة ما اتحملتش. اتأكد من النت وجرّب تاني.'); return; }

/* ================= الخريطة (فكتور + مباني 3D) ================= */
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';   // مجاني من غير مفتاح، وفيه مباني بارتفاعاتها
const SAT3D_OPACITY = 0.3, SAT3D_MIN_H = 40;   // مجسم القمر الصناعي: الشفافية وأقل ارتفاع (متر) يظهر له مجسم
const PITCH3D = 62, TILT_ON = 17.5, TILT_OFF = 16.5;                  // من زوم 17.5 الخريطة بتميل وتبان المباني 3D
let map;
try {
  map = new maplibregl.Map({ container: 'map', style: STYLE_URL, center: [39.8262, 21.4225], zoom: 14, minZoom: 10, maxZoom: 21, maxPitch: 70, attributionControl: false, fadeDuration: 150 });
} catch (e) { console.error(e); fail('الخريطة محتاجة WebGL ومش شغالة على الجهاز ده. جرّب متصفح تاني.'); return; }

const ptl = a => [a[1], a[0]];   // [lat,lng] → [lng,lat]
const toBounds = pts => { const b = new maplibregl.LngLatBounds(); pts.forEach(p => b.extend(ptl(p))); return b; };
function hav(a, b) {
  const r = Math.PI / 180, dl = (b[0] - a[0]) * r, dg = (b[1] - a[1]) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dg / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
}
const EMPTY = { type: 'FeatureCollection', features: [] };
function setLine(k, pts) {
  const s = map.getSource('r-' + k); if (!s) return;
  s.setData(pts.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map(ptl) } } : EMPTY);
}

let HOTELS = [], HARAM = null, markers = {}, cur = null, token = 0, anim = null;
const R = { walker: null, gate: null, meetH: null, meetG: null };   // علامات المسار

/* مباني 3D: بنستبدل طبقة مباني الستايل بطبقة بتتلوّن حسب الارتفاع */
function setup3D() {
  try {
    const layers = map.getStyle().layers || [], firstSym = (layers.find(l => l.type === 'symbol') || {}).id;
    if (map.getSource('openmaptiles')) {
      layers.filter(l => l.type === 'fill-extrusion').forEach(l => map.removeLayer(l.id));
      const H = ['coalesce', ['get', 'render_height'], 10];
      map.addLayer({ id: 'b3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 15,
        filter: ['!=', ['get', 'hide_3d'], true],
        paint: { 'fill-extrusion-color': ['interpolate', ['linear'], H, 0, '#efe8da', 40, '#e4d9c3', 120, '#d3c2a0', 300, '#b89f72'],
                 'fill-extrusion-height': H, 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 0.93 } }, firstSym);
    }
    map.setLight({ anchor: 'viewport', color: '#ffffff', intensity: 0.4, position: [1.4, 210, 40] });
  } catch (e) { console.warn('تعذّر تفعيل المباني 3D', e); }
}

/* نوع الخريطة (زي خرائط جوجل): عادي / قمر صناعي (Esri World Imagery) + خانة الأسماء */
const SAT_ATTR = '<a href="https://www.esri.com" target="_blank" rel="noopener">Esri, Maxar, Earthstar Geographics</a>';
const MAP_ATTR = $('#attr') ? $('#attr').innerHTML : '';
const svgUri = x => 'data:image/svg+xml,' + encodeURIComponent(x);
const THUMBS = {
  map: svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#e9eef0"/><path d="M0 40C14 34 22 44 34 38S52 30 64 36V64H0z" fill="#bfe3f2"/><rect x="38" y="4" width="22" height="20" rx="4" fill="#9ad6ae"/><path d="M-4 20L68 8" stroke="#fff" stroke-width="7"/><path d="M-4 20L68 8" stroke="#f6c85f" stroke-width="3"/><path d="M26-4L38 68" stroke="#fff" stroke-width="5"/><path d="M0 52L64 58" stroke="#fff" stroke-width="4"/></svg>'),
  sat: svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#6b6556"/><rect x="2" y="4" width="20" height="16" fill="#8a8272"/><rect x="42" y="2" width="20" height="22" fill="#4f4a3e"/><rect x="4" y="44" width="24" height="18" fill="#4b5240"/><rect x="44" y="46" width="18" height="16" fill="#9a917e"/><path d="M-4 34C16 28 36 40 68 28" stroke="#3d3d3d" stroke-width="12" fill="none"/><path d="M-4 34C16 28 36 40 68 28" stroke="#cfcfcf" stroke-width="1.5" stroke-dasharray="5 4" fill="none"/></svg>')
};
let base = 'map', showLabels = true;
const symVis = {};   // الظهور الأصلي لطبقات الأسماء
function setupSatellite() {
  try {
    const layers = map.getStyle().layers || [], firstSym = (layers.find(l => l.type === 'symbol') || {}).id;
    layers.filter(l => l.type === 'symbol').forEach(l => { symVis[l.id] = (l.layout && l.layout.visibility) || 'visible'; });
    map.addSource('sat', { type: 'raster', tileSize: 256, maxzoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'] });
    map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 150 } }, map.getLayer('b3d') ? 'b3d' : firstSym);   // الصورة تحت المباني عشان المجسم يبان فوقها
    if (Q.has('sat')) { const q = Q.get('sat'); applyMap('sat', !(q === 'pure' || q === 'photo')); }
  } catch (e) { console.warn('تعذّر تفعيل القمر الصناعي', e); }
}
function applyMap(b, labels) {
  if (!map.getLayer('sat')) return;
  base = b === 'sat' ? 'sat' : 'map'; showLabels = !!labels;
  const isSat = base === 'sat';
  map.setLayoutProperty('sat', 'visibility', isSat ? 'visible' : 'none');
  if (map.getLayer('b3d')) {   // في القمر الصناعي المباني بتفضل مجسمة بس شبه شفافة عشان الصورة تفضل باينة تحتها
    map.setLayoutProperty('b3d', 'visibility', 'visible');
    map.setFilter('b3d', isSat ? ['all', ['!=', ['get', 'hide_3d'], true], ['>=', ['coalesce', ['get', 'render_height'], 10], SAT3D_MIN_H]] : ['!=', ['get', 'hide_3d'], true]);   // في القمر الصناعي: الأبراج العالية بس
    map.setPaintProperty('b3d', 'fill-extrusion-opacity', isSat ? SAT3D_OPACITY : 0.93);
    map.setPaintProperty('b3d', 'fill-extrusion-color', isSat ? ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 10], 0, '#8d949b', 100, '#6f767d', 250, '#4f565c'] : ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 10], 0, '#efe8da', 40, '#e4d9c3', 120, '#d3c2a0', 300, '#b89f72']);
  }
  for (const id in symVis) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', showLabels ? symVis[id] : 'none');
  const sb = $('#sat'); if (sb) sb.setAttribute('aria-pressed', isSat);
  const at = $('#attr'); if (at) at.innerHTML = isSat ? SAT_ATTR + ' · ' + MAP_ATTR : MAP_ATTR;
  const m = $('#basemenu');
  if (m) { m.querySelectorAll('[data-base]').forEach(x => x.setAttribute('aria-checked', x.dataset.base === base)); const c = m.querySelector('input'); if (c) c.checked = showLabels; }
}
function closeModeMenu() { const m = $('#basemenu'); if (m) m.remove(); const b = $('#sat'); if (b) b.setAttribute('aria-expanded', 'false'); }
function openModeMenu() {
  if ($('#basemenu')) { closeModeMenu(); return; }
  const btn = $('#sat'), r = btn.getBoundingClientRect(), m = document.createElement('div');
  m.id = 'basemenu'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'نوع الخريطة');
  const opt = (id, label) => `<button type="button" class="bm-opt" role="radio" data-base="${id}" aria-checked="${id === base}"><img src="${THUMBS[id]}" alt="" width="64" height="64"><span>${label}</span></button>`;
  m.innerHTML = `<b class="bm-title">نوع الخريطة</b><div class="bm-opts" role="radiogroup" aria-label="نوع الخريطة">${opt('map', 'عادي')}${opt('sat', 'قمر صناعي')}</div><label class="bm-lbl"><input type="checkbox"${showLabels ? ' checked' : ''}> الأسماء</label>`;
  m.style.top = Math.max(8, r.top) + 'px';
  if (r.left > innerWidth / 2) m.style.right = (innerWidth - r.left + 8) + 'px'; else m.style.left = (r.right + 8) + 'px';
  document.body.appendChild(m); btn.setAttribute('aria-expanded', 'true');
  m.onclick = e => { const b = e.target.closest('[data-base]'); if (b) applyMap(b.dataset.base, showLabels); };
  m.querySelector('input').onchange = e => applyMap(base, e.target.checked);
  const first = m.querySelector('[aria-checked="true"]'); if (first) first.focus();
}
document.addEventListener('pointerdown', e => { if ($('#basemenu') && !e.target.closest('#basemenu, #sat')) closeModeMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#basemenu')) { closeModeMenu(); const b = $('#sat'); if (b) b.focus(); } });

/* طبقات المسار (بتكبر مع الزوم) */
function setupRouteLayers() {
  const w = ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 6, 18, 10, 21, 16];
  ['ghost', 'done', 'head'].forEach(k => {
    map.addSource('r-' + k, { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'r-' + k, type: 'line', source: 'r-' + k, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0f5a43', 'line-width': w, 'line-opacity': k === 'ghost' ? 0.3 : 0.95 } });
  });
}

const ready = new Promise((res, rej) => {
  map.once('load', () => { setup3D(); setupSatellite(); setupRouteLayers(); res(); });
  setTimeout(() => rej(new Error('الخريطة اتأخرت في التحميل')), 20000);
});
map.on('error', e => console.warn('map:', e && e.error));

/* أزرار التكبير / التصغير / الرجوع / الشارع / 3D */
const zin = $('#zin'), zout = $('#zout'), d3 = $('#d3');
let flatLock = false;   // لو المستخدم سطّح الخريطة بإيده، ماتميلش تاني لحد ما يبعد
const tilted = () => map.getPitch() > 5;
function setTilt(on) { map.easeTo({ pitch: on ? PITCH3D : 0, bearing: on ? map.getBearing() : 0, duration: STATIC ? 0 : 700 }); }
function syncZoom() { zin.disabled = map.getZoom() >= map.getMaxZoom() - 0.01; zout.disabled = map.getZoom() <= map.getMinZoom() + 0.01; }
function syncTilt() { d3.setAttribute('aria-pressed', tilted()); }
const satBtn = $('#sat');
if (satBtn) satBtn.onclick = openModeMenu;
zin.onclick = () => map.zoomIn();
zout.onclick = () => map.zoomOut();
$('#home').onclick = () => overview();
$('#street').onclick = () => { const c = map.getCenter(); window.open(svUrl(c.lat.toFixed(6), c.lng.toFixed(6)), '_blank', 'noopener'); };
d3.onclick = () => {
  const on = !tilted(); flatLock = !on;
  if (on && map.getZoom() < TILT_ON) map.easeTo({ pitch: PITCH3D, zoom: TILT_ON, duration: STATIC ? 0 : 800 }); else setTilt(on);
};
map.on('zoomend', () => {
  syncZoom(); const z = map.getZoom();
  if (z < TILT_OFF) flatLock = false;
  if (z >= TILT_ON && !tilted() && !flatLock) setTilt(true);   // أقصى قرب = 3D تلقائي
  else if (z < TILT_OFF && tilted()) setTilt(false);
});
map.on('pitchend', syncTilt); map.on('moveend', syncTilt);
syncZoom();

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
function mkMarker(html, lngLat, o) {
  o = o || {};
  const el = document.createElement('div'); el.innerHTML = html;
  if (o.size != null) { el.style.width = o.size + 'px'; el.style.height = o.size + 'px'; }
  if (o.z) el.style.zIndex = o.z;
  return new maplibregl.Marker({ element: el, anchor: o.anchor || 'center' }).setLngLat(lngLat).addTo(map);
}
const pinHTML = (txt, cls) => `<div class="pin ${cls || ''}">${txt}</div>`;
const labelHTML = (txt, cls) => `<div class="lbl ${cls}">${esc(txt)}</div>`;
const walkerHTML = '<div class="walker"></div>';
const meetHTML = (txt, dot) => `<div class="meet${dot ? ' dot' : ''}"><span class="meet-tag">📍 ${esc(txt)}</span>${dot ? '<i class="meet-dot"></i>' : ''}</div>`;
const svUrl = (lat, lng) => 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' + lat + ',' + lng;   // شوف الشارع من جوه (جوجل ستريت فيو)

/* مساحة الخريطة اللي مش مغطيّاها البطاقة السفلية */
function pad() {
  const d = $('#dock'), W = innerWidth, H = innerHeight;
  const p = W >= 800 ? { top: 70, left: d.offsetWidth + 120, right: 90, bottom: 50 }   // البطاقة على الشمال + لافتة الباب ليها مساحة
                     : { top: 64, left: 84, right: 50, bottom: d.offsetHeight + 20 };   // 84 = عرض أزرار الزوم + هامش
  const mw = $('#map').clientWidth || W, mh = $('#map').clientHeight || H;
  if (p.left + p.right > mw * 0.7) { const k = mw * 0.7 / (p.left + p.right); p.left *= k; p.right *= k; }
  if (p.top + p.bottom > mh * 0.7) { const k = mh * 0.7 / (p.top + p.bottom); p.top *= k; p.bottom *= k; }
  return { padding: p };
}
function zoomTo(p, z) {
  const q = pad().padding;
  map.flyTo({ center: [p.lng, p.lat], zoom: z || 19.5, offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2], duration: STATIC ? 0 : 1200 });
}
function fit(animate) {
  const pts = HOTELS.filter(h => !(h.dist_m > FAR_M)).map(h => [h.lat, h.lng]).concat([[HARAM.lat, HARAM.lng]]);
  map.fitBounds(toBounds(pts), { ...pad(), duration: animate && !STATIC ? 900 : 0, maxZoom: 16, pitch: 0, bearing: 0 });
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
  for (const k in markers) { const m = markers[k], on = k === id, e = m.getElement(); if (e && e.firstChild) e.firstChild.classList.toggle('sel', on); e.style.zIndex = on ? 1000 : 0; }
}

function showBanner(h) {
  const b = $('#banner');
  if (h && !h.verified) { b.textContent = '⚠ مكان هذا الفندق غير مؤكد'; b.hidden = false; } else b.hidden = true;
}

function hotelBounds(h) {
  return toBounds(h.dist_m > FAR_M ? [[h.lat, h.lng], [h.gate_lat, h.gate_lng]] : h.route.concat([[h.gate_lat, h.gate_lng], [h.meetH.lat, h.meetH.lng], [h.meet.lat, h.meet.lng]]));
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
  const bounds = hotelBounds(h);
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
    map.fitBounds(bounds, { ...pad(), duration: STATIC ? 0 : 1200, maxZoom: 17, pitch: 0, bearing: 0 });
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

/* ================= طي البطاقة السفلية ================= */
const foldBtn = $('#fold');
function setFolded(on) {
  const d = $('#dock'); d.classList.toggle('folded', on);
  foldBtn.setAttribute('aria-expanded', !on);
  foldBtn.querySelector('span').textContent = on ? 'اعرض التفاصيل' : 'اطوي البطاقة';
  foldBtn.querySelector('i').textContent = on ? '▴' : '▾';
  if (!HARAM) return;
  requestAnimationFrame(() => {   // الخريطة تتظبط على المساحة الفاضية الجديدة
    const o = { ...pad(), duration: STATIC ? 0 : 500, maxZoom: cur ? 17 : 16, pitch: 0, bearing: 0 };
    if (cur) map.fitBounds(hotelBounds(cur), o); else fit(true);
  });
}
if (foldBtn) foldBtn.onclick = () => setFolded(!$('#dock').classList.contains('folded'));

/* ================= رسم المسار والحركة ================= */
function clearRoute() {
  ['ghost', 'done', 'head'].forEach(k => setLine(k, []));
  for (const k in R) { if (R[k]) { R[k].remove(); R[k] = null; } }
}

function drawRoute(h) {
  const color = h.verified ? '#0f5a43' : '#b3261e', solid = h.route_mode === 'path';
  ['ghost', 'done', 'head'].forEach(k => {
    map.setPaintProperty('r-' + k, 'line-color', color);
    map.setPaintProperty('r-' + k, 'line-dasharray', solid ? null : [0.2, 2.4]);
  });
  const pts = h.route;   // [lat,lng]
  setLine('ghost', pts); setLine('done', []); setLine('head', []);     // المسار كله باهت من الأول
  R.gate = mkMarker(labelHTML(h.gate || 'الباب', 'gate'), [h.gate_lng, h.gate_lat], { anchor: 'top-left', z: 600 });
  R.meetG = mkMarker(meetHTML(h.meetH.name, true), [h.meetH.lng, h.meetH.lat], { size: 0, z: 700 });
  R.meetH = mkMarker(meetHTML(h.meet.name, h.meet.custom), [h.meet.lng, h.meet.lat], { size: 0, z: 700 });
  R.walker = mkMarker(walkerHTML, ptl(pts[0]), { size: 22, z: 900 });
  const seg = [0]; for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1] + hav(pts[i - 1], pts[i]));
  const tot = seg[seg.length - 1] || 1;
  anim = { pts, seg, tot, dur: Math.min(9000, Math.max(3500, tot * 6)), el: 0, last: 0, raf: 0, playing: false, done: false, i: 0 };
}

function renderAt(k) {
  const a = anim, d = k * a.tot, n = a.pts.length;
  let i = 1; while (i < n - 1 && a.seg[i] < d) i++;
  if (a.i !== i) { setLine('done', i > 1 ? a.pts.slice(0, i) : []); a.i = i; }
  const A = a.pts[i - 1], B = a.pts[i], f = Math.min(1, Math.max(0, (d - a.seg[i - 1]) / ((a.seg[i] - a.seg[i - 1]) || 1)));
  const p = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
  setLine('head', [A, p]); R.walker.setLngLat(ptl(p));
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
Promise.all([load(), ready]).then(([{ list, src }]) => {
  HOTELS = list;
  mkMarker(labelHTML('الحرم', 'haram'), [HARAM.lng, HARAM.lat], { anchor: 'top-left', z: 500 });
  list.forEach((h, i) => {
    const m = mkMarker(pinHTML(i + 1, h.verified ? '' : 'bad'), [h.lng, h.lat], { size: 34 }); markers[h.id] = m;
    const el = m.getElement(); el.style.cursor = 'pointer'; el.title = h.name + (h.verified ? '' : ' (مكان غير مؤكد)');
    el.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('aria-label', 'فندق ' + h.name + (h.verified ? '' : '، مكانه غير مؤكد'));
    el.addEventListener('click', e => { e.stopPropagation(); select(h.id); });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(h.id); } });
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip' + (h.verified ? '' : ' bad'); b.dataset.id = h.id;
    b.textContent = (i + 1) + '. ' + h.name + (h.verified ? '' : ' ⚠'); b.onclick = () => select(h.id);
    $('#chips').appendChild(b);
  });
  $('#info').innerHTML = HINT;
  fit(false);
  const q = Q.get('h'); if (q) select(q);
  if (DEBUG) { console.info('مصدر البيانات:', src); window.__hamsa = { map, select, overview, get anim() { return anim; }, get src() { return src; } }; }
}).catch(e => { console.error(e); fail('حصلت مشكلة في تحميل الخريطة أو بيانات الفنادق. اتأكد من النت وجرّب تاني.'); });
})();
