import { cuisineLabel, canonCuisine, transitKm, transitMin, bbox, travelMinutes, sortRestaurants } from './lib.js';

const PARIS = [48.8589, 2.3470]; // Châtelet
const MODES = {
  walk: { label: 'à pied', costing: 'pedestrian', gmaps: 'walking', kmh: 4.5 },
  bike: { label: 'à vélo', costing: 'bicycle', gmaps: 'bicycling', kmh: 15 },
  transit: { label: 'en transports', gmaps: 'transit' },
  car: { label: 'en voiture', costing: 'auto', gmaps: 'driving', kmh: 18 },
};
const COLORS = ['#2F7A5B', '#8AA84B', '#E9A23B', '#E2553B'];
const PAGE = 50;
const KEY = 'portee:v1';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (id, extra = '') => `<svg ${extra}><use href="#i-${id}"/></svg>`;
const mobile = () => matchMedia('(max-width: 760px)').matches;

// ---------- storage ----------
const store = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || { saved: {} }; } catch { return { saved: {} }; } })();
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { toast('Impossible d\'enregistrer sur cet appareil'); } };
const isSaved = id => !!store.saved[id];
const ratingOf = id => store.saved[id]?.rating || 0;

// ---------- state ----------
const state = { origin: PARIS, mode: 'walk', minutes: 15, prices: new Set(), cuisines: new Set(), sort: 'time',
  savedSort: 'recent', shown: PAGE, inRange: [], contours: [], selected: null, loading: true };
let all = [];
let reqId = 0;
const dataReady = fetch('data/restaurants.json').then(r => r.json())
  .then(d => { all = d; for (const r of all) r.c = [...new Set(r.c.map(canonCuisine))]; })
  .catch(() => toast('Données indisponibles, rechargez la page'));

// ---------- map ----------
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView(PARIS, 14);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Isochrones <a href="https://valhalla.github.io/valhalla/">Valhalla</a>',
  maxZoom: 19, className: 'tiles',
}).addTo(map);
const canvas = L.canvas({ padding: 0.4 });
const isoLayer = L.layerGroup().addTo(map);
const dotLayer = L.layerGroup().addTo(map);
let selRing = null;
const originMarker = L.marker(PARIS, { draggable: true, zIndexOffset: 1000, keyboard: false,
  icon: L.divIcon({ className: 'origin', html: '<span></span>', iconSize: [22, 22] }) }).addTo(map)
  .bindTooltip('Votre point de départ (glissez-moi)', { direction: 'top', offset: [0, -12] });
originMarker.on('dragend', () => setOrigin(originMarker.getLatLng()));
map.on('click', e => { if (state.selected) closeDetail(); else setOrigin(e.latlng); });

function setOrigin(ll) {
  const p = Array.isArray(ll) ? ll : [ll.lat, ll.lng];
  state.origin = p;
  originMarker.setLatLng(p);
  refresh();
}

// ---------- isochrones ----------
function circle([lat, lon], km) {
  const pts = [];
  for (let i = 0; i <= 64; i++) {
    const a = i / 64 * 2 * Math.PI;
    pts.push([lon + km / (111.32 * Math.cos(lat * Math.PI / 180)) * Math.cos(a), lat + km / 111.32 * Math.sin(a)]);
  }
  return { type: 'Polygon', coordinates: [pts] };
}

async function fetchContours([lat, lon], mode, T) {
  const steps = [...new Set([1, 2, 3, 4].map(k => Math.max(1, Math.round(T * k / 4))))];
  const m = MODES[mode];
  let costing = m.costing, costing_options = {}, label = t => t;
  if (mode === 'transit') {
    // ponytail: transit approximated on the street graph at an average metro speed; real GTFS routing would need a backend
    costing = 'pedestrian';
    if (T > 8) {
      const kmh = transitKm(T) / T * 60;
      costing = 'bicycle';
      costing_options = { bicycle: { cycling_speed: +kmh.toFixed(1), use_roads: 1, use_hills: 1 } };
      label = t => Math.round(transitMin(kmh * t / 60));
    }
  }
  const body = { locations: [{ lat, lon }], costing, costing_options, contours: steps.map(time => ({ time })), polygons: true };
  try {
    const res = await fetch('https://valhalla1.openstreetmap.de/isochrone?json=' + encodeURIComponent(JSON.stringify(body)),
      { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(res.status);
    const j = await res.json();
    if (!j.features?.length) throw new Error('empty');
    return { contours: j.features.map(f => ({ min: label(f.properties.contour), geom: f.geometry })).sort((a, b) => a.min - b.min) };
  } catch {
    const km = mode === 'transit' ? transitKm : t => m.kmh * t / 60;
    return { fallback: true, contours: steps.map(t => ({ min: t, geom: circle([lat, lon], km(t)) })) };
  }
}

function haversine([a1, o1], [a2, o2]) {
  const r = Math.PI / 180, x = Math.sin((a2 - a1) * r / 2) ** 2 + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin((o2 - o1) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

async function refresh() {
  const id = ++reqId;
  state.loading = true;
  renderResults();
  const [iso] = await Promise.all([fetchContours(state.origin, state.mode, state.minutes), dataReady]);
  if (id !== reqId) return;
  state.contours = iso.contours;
  const outer = iso.contours[iso.contours.length - 1];
  const [w, s, e, n] = bbox(outer.geom);
  state.inRange = [];
  for (const r of all) {
    if (r.o < w || r.o > e || r.a < s || r.a > n) continue;
    const min = travelMinutes([r.o, r.a], iso.contours);
    if (min != null) state.inRange.push({ ...r, min, km: haversine(state.origin, [r.a, r.o]) });
  }
  state.loading = false;
  state.shown = PAGE;
  const flying = drawIso();
  renderLegend();
  renderCuisines(); renderResults(); renderSaved();
  // Dots go in once the camera lands: avoids projecting them mid-flight, and reads as a sequence.
  if (flying) map.once('moveend', renderMarkers); else renderMarkers();
  if (iso.fallback) toast('Service d\'itinéraire indisponible : estimation à vol d\'oiseau');
}

function drawIso() {
  isoLayer.clearLayers();
  const cs = state.contours;
  let outerLayer;
  cs.slice().reverse().forEach((c, k) => {
    const i = cs.length - 1 - k;
    const layer = L.geoJSON(c.geom, { interactive: false, style: {
      color: COLORS[i], weight: i === cs.length - 1 ? 2.5 : 0, fillColor: COLORS[i], fillOpacity: .09,
      className: i === cs.length - 1 ? 'iso iso-edge' : 'iso' } }).addTo(isoLayer);
    if (i === cs.length - 1) outerLayer = layer;
  });
  if (outerLayer) {
    const opts = mobile() ? { paddingTopLeft: [20, 20], paddingBottomRight: [20, innerHeight * .62] }
      : { paddingTopLeft: [470, 40], paddingBottomRight: [40, 40] };
    map.flyToBounds(outerLayer.getBounds(), { ...opts, duration: .9 });
    return true;
  }
  return false;
}

const colorFor = min => COLORS[Math.max(0, state.contours.findIndex(c => c.min === min))];

function renderLegend() {
  $('#legend').innerHTML = state.contours.map((c, i) =>
    `<span><i style="background:${COLORS[i]}"></i>${i ? '' : '≤ '}${c.min} min</span>`).join('') +
    (state.mode === 'transit' ? '<span>· estimation métro</span>' : state.mode === 'car' ? '<span>· hors trafic</span>' : '');
}

// ---------- filtering ----------
function priceFiltered() {
  return state.prices.size ? state.inRange.filter(r => state.prices.has(r.p)) : state.inRange;
}
function filtered() {
  let list = priceFiltered();
  if (state.cuisines.size) list = list.filter(r => r.c.some(c => state.cuisines.has(c)));
  const ratings = Object.fromEntries(Object.values(store.saved).map(s => [s.i, s.rating || 0]));
  return sortRestaurants(list, state.sort, ratings);
}


function renderCuisines() {
  const counts = new Map();
  for (const r of priceFiltered()) for (const c of r.c) counts.set(c, (counts.get(c) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 16);
  for (const c of state.cuisines) if (!counts.has(c)) top.push([c, 0]);
  $('#cuisines').innerHTML = `<button class="chip" data-cuisine="" aria-pressed="${!state.cuisines.size}">Toutes</button>` +
    top.map(([c, n]) => `<button class="chip" data-cuisine="${esc(c)}" aria-pressed="${state.cuisines.has(c)}">${esc(cuisineLabel(c))}<small>${n}</small></button>`).join('');
}

function priceHtml(p) { return `<span class="price" title="Prix estimé">${'€'.repeat(p)}<i>${'€'.repeat(3 - p)}</i></span>`; }
function starsHtml(n) { return n ? `<span class="mini-stars" aria-label="${n} sur 5">${icon('star').repeat(n)}</span>` : ''; }
const fmtKm = km => km < 1 ? `${Math.round(km * 100) * 10} m` : `${km.toFixed(1).replace('.', ',')} km`;
const cuisineText = r => r.c.length ? [...new Set(r.c.map(cuisineLabel))].join(' · ') : (r.ff ? 'Restauration rapide' : 'Restaurant');

function cardHtml(r, i, { note = false } = {}) {
  const saved = isSaved(r.i);
  const time = r.min != null
    ? `<div class="badge-time" style="--c:${colorFor(r.min)}"><b>${r.min}</b><small>min</small></div>`
    : `<div class="badge-time" style="--c:#B9AEA2"><b>${icon('pin')}</b></div>`;
  return `<li class="card${state.selected === r.i ? ' active' : ''}" style="--i:${i}" data-id="${esc(r.i)}" tabindex="0">
    ${time}
    <div class="card-body">
      <h3>${esc(r.n)}</h3>
      <p>${esc(cuisineText(r))}</p>
      <div class="meta">${priceHtml(r.p)}${r.km != null ? `<span>${fmtKm(r.km)}</span>` : ''}${starsHtml(ratingOf(r.i))}</div>
      ${note && store.saved[r.i]?.note ? `<div class="note-line">« ${esc(store.saved[r.i].note)} »</div>` : ''}
    </div>
    <button class="heart" aria-pressed="${saved}" aria-label="${saved ? 'Retirer de ma liste' : 'Ajouter à ma liste'}" data-heart>${icon('heart')}</button>
  </li>`;
}

function renderResults() {
  const el = $('#results');
  if (state.loading) {
    $('#status').innerHTML = 'Calcul de votre zone…';
    el.innerHTML = Array.from({ length: 6 }, () => '<li class="skel"></li>').join('');
    return;
  }
  const list = filtered();
  setCount('#cExplore', list.length);
  const m = MODES[state.mode];
  $('#status').innerHTML = `<b>${list.length.toLocaleString('fr-FR')}</b> restaurant${list.length > 1 ? 's' : ''} à moins de ${state.minutes} min ${m.label}`;
  if (!list.length) {
    el.innerHTML = `<li class="empty"><div class="mark"><i></i><i></i><i></i></div><h4>Rien par ici</h4>Augmentez le temps de trajet ou retirez un filtre.</li>`;
    return;
  }
  el.innerHTML = list.slice(0, state.shown).map((r, i) => cardHtml(r, i)).join('') +
    (list.length > state.shown ? `<li><button class="more" data-more>Afficher ${Math.min(PAGE, list.length - state.shown)} de plus</button></li>` : '');
}

function renderMarkers() {
  dotLayer.clearLayers();
  for (const r of filtered()) {
    const saved = isSaved(r.i);
    L.circleMarker([r.a, r.o], { renderer: canvas, radius: saved ? 7 : 4.5, color: saved ? '#1D1A16' : '#fff', weight: saved ? 2.5 : 1.2,
      fillColor: colorFor(r.min), fillOpacity: .95, bubblingMouseEvents: false })
      .bindTooltip(esc(r.n), { direction: 'top', offset: [0, -6] })
      .on('click', () => openDetail(r.i, { pan: false }))
      .addTo(dotLayer);
  }
}

function savedList() {
  const byId = new Map(state.inRange.map(r => [r.i, r]));
  const list = Object.values(store.saved).map(s => {
    const live = byId.get(s.i);
    return { ...s, min: live?.min ?? null, km: haversine(state.origin, [s.a, s.o]) };
  });
  const cmp = { recent: (a, b) => b.savedAt - a.savedAt, rating: (a, b) => (b.rating || 0) - (a.rating || 0) || b.savedAt - a.savedAt,
    time: (a, b) => a.km - b.km }[state.savedSort];
  return list.sort(cmp);
}

function renderSaved() {
  const list = savedList();
  setCount('#cSaved', list.length);
  $('#savedList').innerHTML = list.length ? list.map((r, i) => cardHtml(r, i, { note: true })).join('')
    : `<li class="empty"><div class="mark"><i></i><i></i><i></i></div><h4>Votre liste est vide</h4>Touchez le cœur d'un restaurant pour le garder ici, puis notez-le.</li>`;
}

const counts = {};
function setCount(sel, n) {
  const el = $(sel);
  if (counts[sel] !== n) { el.textContent = n.toLocaleString('fr-FR'); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  counts[sel] = n;
}

// ---------- detail ----------
function findR(id) {
  return state.inRange.find(r => r.i === id) || (store.saved[id] && { ...store.saved[id], min: null, km: haversine(state.origin, [store.saved[id].a, store.saved[id].o]) });
}

function openDetail(id, { pan = true } = {}) {
  const r = findR(id);
  if (!r) return;
  state.selected = id;
  const saved = store.saved[id];
  const m = MODES[state.mode];
  const gm = `https://www.google.com/maps/dir/?api=1&origin=${state.origin[0]},${state.origin[1]}&destination=${r.a},${r.o}&travelmode=${m.gmaps}`;
  const web = /^https?:\/\//i.test(r.w || '') ? r.w : r.w ? 'https://' + r.w : '';
  const d = $('#detail');
  d.innerHTML = `
    <button class="close" data-close aria-label="Fermer">${icon('x')}</button>
    <div class="kicker">${esc(cuisineText(r))}</div>
    <h2>${esc(r.n)}</h2>
    <div class="tags">${r.ts ? '<span class="tag">Terrasse</span>' : ''}${r.vg ? '<span class="tag">Options végétariennes</span>' : ''}${r.ff ? '<span class="tag">Sur le pouce</span>' : ''}</div>
    <div class="facts">
      <div class="fact"><b>${r.min != null ? '≈ ' + r.min : '–'}</b><small>min ${m.label}</small></div>
      <div class="fact"><b>${fmtKm(r.km)}</b><small>à vol d'oiseau</small></div>
      <div class="fact"><b>${'€'.repeat(r.p)}</b><small>prix estimé</small></div>
    </div>
    <div class="lines">
      ${r.ad ? `<div>${icon('pin')}<span>${esc(r.ad)}, Paris</span></div>` : ''}
      ${r.h ? `<div>${icon('clock')}<span>${esc(r.h)}</span></div>` : ''}
      ${web ? `<div>${icon('globe')}<a href="${esc(web)}" target="_blank" rel="noopener">${esc(web.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''))}</a></div>` : ''}
      ${r.ph ? `<div>${icon('phone')}<a href="tel:${esc(r.ph.replace(/\s/g, ''))}">${esc(r.ph)}</a></div>` : ''}
    </div>
    <div class="actions">
      <button class="btn primary ${saved ? 'saved' : ''}" data-save>${icon('heart')}${saved ? 'Dans ma liste' : 'Ajouter à ma liste'}</button>
      <a class="btn ghost" href="${gm}" target="_blank" rel="noopener">${icon('route')}Itinéraire</a>
    </div>
    <div class="rate" style="margin-top:16px">
      <h4>Ma note</h4>
      <div class="stars" role="radiogroup" aria-label="Note sur 5">${[1, 2, 3, 4, 5].map(n =>
        `<button role="radio" aria-checked="${(saved?.rating || 0) === n}" aria-label="${n} étoile${n > 1 ? 's' : ''}" data-star="${n}" class="${(saved?.rating || 0) >= n ? 'on' : ''}">${icon('star')}</button>`).join('')}</div>
      <textarea id="note" placeholder="Vos impressions, le plat à commander…" aria-label="Note personnelle">${esc(saved?.note || '')}</textarea>
      <p class="hint">Noter ou commenter ajoute le restaurant à votre liste. Tout reste sur cet appareil.</p>
    </div>`;
  d.classList.add('open');
  d.scrollTop = 0;
  document.querySelectorAll('.card.active').forEach(c => c.classList.remove('active'));
  document.querySelectorAll(`.card[data-id="${CSS.escape(id)}"]`).forEach(c => c.classList.add('active'));
  selRing?.remove();
  selRing = L.circleMarker([r.a, r.o], { radius: 13, color: '#1D1A16', weight: 3, fill: false, interactive: false, className: 'iso' }).addTo(map);
  if (pan) {
    // Centre the place in the part of the map not covered by the panels.
    const z = Math.max(map.getZoom(), 16);
    const shift = mobile() ? [0, innerHeight * .3] : [-Math.min(822, innerWidth * .6) / 2, 0];
    map.flyTo(map.unproject(map.project([r.a, r.o], z).add(shift), z), z, { duration: .7 });
  }
}

function closeDetail() {
  state.selected = null;
  $('#detail').classList.remove('open');
  selRing?.remove();
  document.querySelectorAll('.card.active').forEach(c => c.classList.remove('active'));
}

function save(id, patch = {}) {
  const r = findR(id);
  if (!r) return;
  const { min, km, ...base } = r;
  store.saved[id] = { ...base, savedAt: Date.now(), ...store.saved[id], ...patch };
  persist();
}
function unsave(id) { delete store.saved[id]; persist(); }

function toggleSave(id) {
  const was = isSaved(id);
  was ? unsave(id) : save(id);
  toast(was ? 'Retiré de votre liste' : 'Ajouté à votre liste');
  return !was;
}

function afterSaveChange(id) {
  renderSaved();
  renderMarkers();
  if ($('#explore').hidden) return;
  document.querySelectorAll(`#results .card[data-id="${CSS.escape(id)}"] .heart`).forEach(h => h.setAttribute('aria-pressed', isSaved(id)));
}

// ---------- events ----------
function onListClick(e) {
  const card = e.target.closest('.card');
  if (e.target.closest('[data-more]')) { state.shown += PAGE; renderResults(); return; }
  if (!card) return;
  const id = card.dataset.id;
  const heart = e.target.closest('[data-heart]');
  if (heart) {
    const now = toggleSave(id);
    heart.setAttribute('aria-pressed', now);
    heart.classList.remove('pop'); void heart.offsetWidth; if (now) heart.classList.add('pop');
    renderMarkers();
    setTimeout(renderSaved, e.currentTarget.id === 'savedList' ? 250 : 0);
    if (state.selected === id) openDetail(id, { pan: false });
    return;
  }
  openDetail(id);
}
for (const sel of ['#results', '#savedList']) {
  $(sel).addEventListener('click', onListClick);
  $(sel).addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('card')) onListClick(e); });
}

$('#detail').addEventListener('click', e => {
  const id = state.selected;
  if (e.target.closest('[data-close]')) return closeDetail();
  if (e.target.closest('[data-save]')) { toggleSave(id); openDetail(id, { pan: false }); afterSaveChange(id); return; }
  const star = e.target.closest('[data-star]');
  if (star) {
    const n = +star.dataset.star;
    save(id, { rating: ratingOf(id) === n ? 0 : n });
    openDetail(id, { pan: false });
    $(`#detail [data-star="${n}"]`).classList.add('just');
    afterSaveChange(id);
    if (state.sort === 'rating') renderResults();
  }
});
let noteTimer;
$('#detail').addEventListener('input', e => {
  if (e.target.id !== 'note') return;
  const id = state.selected, wasSaved = isSaved(id);
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    save(id, { note: e.target.value.trim().slice(0, 1000) });
    if (!wasSaved) { $('#detail [data-save]').outerHTML = `<button class="btn primary saved" data-save>${icon('heart')}Dans ma liste</button>`; }
    afterSaveChange(id);
  }, 400);
});
addEventListener('keydown', e => { if (e.key === 'Escape') closeDetail(); });

// Modes
$('#modes').addEventListener('click', e => {
  const b = e.target.closest('[data-mode]');
  if (!b || b.dataset.mode === state.mode) return;
  state.mode = b.dataset.mode;
  document.querySelectorAll('#modes button').forEach((x, i) => {
    x.setAttribute('aria-checked', x === b);
    if (x === b) $('#modes').style.setProperty('--idx', i);
  });
  closeDetail();
  refresh();
});

// Minutes slider
const slider = $('#minutes');
let slideTimer;
function syncSlider() {
  const v = +slider.value;
  slider.style.setProperty('--pct', `${(v - slider.min) / (slider.max - slider.min) * 100}%`);
  const num = $('#minVal');
  if (num.textContent !== String(v)) { num.textContent = v; num.classList.remove('tick'); void num.offsetWidth; num.classList.add('tick'); }
}
slider.addEventListener('input', () => {
  syncSlider();
  clearTimeout(slideTimer);
  slideTimer = setTimeout(() => { state.minutes = +slider.value; refresh(); }, 350);
});
syncSlider();

// Price chips
$('#prices').addEventListener('click', e => {
  const b = e.target.closest('[data-price]');
  if (!b) return;
  const p = +b.dataset.price;
  state.prices.has(p) ? state.prices.delete(p) : state.prices.add(p);
  b.setAttribute('aria-pressed', state.prices.has(p));
  state.shown = PAGE;
  renderCuisines(); renderResults(); renderMarkers();
});

// Cuisine chips
$('#cuisines').addEventListener('click', e => {
  const b = e.target.closest('[data-cuisine]');
  if (!b) return;
  const c = b.dataset.cuisine;
  if (!c) state.cuisines.clear();
  else state.cuisines.has(c) ? state.cuisines.delete(c) : state.cuisines.add(c);
  state.shown = PAGE;
  const x = $('#cuisines').scrollLeft;
  renderCuisines(); $('#cuisines').scrollLeft = x;
  renderResults(); renderMarkers();
});
$('#sort').addEventListener('change', e => { state.sort = e.target.value; state.shown = PAGE; renderResults(); });

$('#savedSort').addEventListener('click', e => {
  const b = e.target.closest('[data-s]');
  if (!b) return;
  state.savedSort = b.dataset.s;
  document.querySelectorAll('#savedSort .chip').forEach(x => x.setAttribute('aria-pressed', x === b));
  renderSaved();
});

// Tabs
function moveBar() {
  const t = document.querySelector('.tabs [aria-selected="true"]');
  $('#tabBar').style.transform = `translateX(${t.offsetLeft}px) scaleX(${t.offsetWidth})`;
}
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  document.querySelectorAll('.tabs [data-tab]').forEach(x => x.setAttribute('aria-selected', x === b));
  for (const v of ['explore', 'saved']) {
    const el = $('#' + v);
    el.hidden = v !== b.dataset.tab;
    if (!el.hidden) { el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter'); }
  }
  if (b.dataset.tab === 'saved') renderSaved();
  $('#scroller').scrollTop = 0;
  moveBar();
  $('#panel').classList.remove('collapsed');
});
// Tab widths change when the web font arrives and on resize.
const tabObserver = new ResizeObserver(moveBar);
document.querySelectorAll('.tabs [data-tab]').forEach(t => tabObserver.observe(t));

$('#handle').addEventListener('click', () => $('#panel').classList.toggle('collapsed'));

// Geolocation
function locate({ silent = false } = {}) {
  if (!navigator.geolocation) return silent || toast('Géolocalisation non disponible');
  const btn = $('#locate');
  btn.classList.add('busy');
  navigator.geolocation.getCurrentPosition(pos => {
    btn.classList.remove('busy');
    const p = [pos.coords.latitude, pos.coords.longitude];
    if (haversine(p, PARIS) > 12) toast('Vous semblez hors de Paris : les restaurants couverts sont ceux de Paris intra-muros');
    setOrigin(p);
  }, () => {
    btn.classList.remove('busy');
    if (!silent) toast('Position refusée : cherchez une adresse ou cliquez sur la carte');
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
}
$('#locate').addEventListener('click', () => locate());

// Address search (Photon, OSM-based geocoder with CORS)
let searchTimer, searchCtl, suggestions = [], active = -1;
const q = $('#q');
q.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const text = q.value.trim();
  if (text.length < 3) return showSuggest([]);
  searchTimer = setTimeout(async () => {
    searchCtl?.abort();
    searchCtl = new AbortController();
    try {
      const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&lat=${PARIS[0]}&lon=${PARIS[1]}&limit=5&bbox=2.2,48.79,2.5,48.93`, { signal: searchCtl.signal });
      const j = await res.json();
      showSuggest(j.features || []);
    } catch (err) { if (err.name !== 'AbortError') toast('Recherche indisponible'); }
  }, 280);
});
function showSuggest(list) {
  suggestions = list; active = -1;
  $('#suggest').innerHTML = list.map((f, i) => {
    const p = f.properties;
    const title = p.name || [p.housenumber, p.street].filter(Boolean).join(' ');
    const sub = [p.name && p.street ? [p.housenumber, p.street].filter(Boolean).join(' ') : '', p.postcode, p.city].filter(Boolean).join(', ');
    return `<li role="option" data-i="${i}">${esc(title)}<small>${esc(sub)}</small></li>`;
  }).join('');
}
function pick(i) {
  const f = suggestions[i];
  if (!f) return;
  const [lon, lat] = f.geometry.coordinates;
  q.value = f.properties.name || [f.properties.housenumber, f.properties.street].filter(Boolean).join(' ');
  showSuggest([]);
  q.blur();
  setOrigin([lat, lon]);
}
$('#suggest').addEventListener('mousedown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(+li.dataset.i); } });
q.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
    document.querySelectorAll('#suggest li').forEach((li, i) => li.classList.toggle('on', i === active));
  }
});
$('#searchForm').addEventListener('submit', e => { e.preventDefault(); pick(Math.max(active, 0)); });
q.addEventListener('blur', () => setTimeout(() => showSuggest([]), 150));

// Toast
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- start ----------
renderSaved();
refresh();
locate({ silent: true });
