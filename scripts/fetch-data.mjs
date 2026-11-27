// Builds data/restaurants.json from OpenStreetMap (Overpass). Run: node scripts/fetch-data.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import { estimatePrice, cuisines } from '../lib.js';

const BBOX = '48.80,2.22,48.92,2.47'; // Paris intra-muros + bois
const QUERY = `[out:json][timeout:120];nwr["amenity"~"^(restaurant|fast_food)$"]["name"](${BBOX});out center tags;`;
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

async function fetchOverpass() {
  for (let attempt = 0; attempt < 8; attempt++) {
    const url = MIRRORS[attempt % MIRRORS.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'portee-data-script' },
        body: 'data=' + encodeURIComponent(QUERY),
      });
      if (res.ok) return await res.json();
      console.warn(`${url} -> ${res.status}`);
    } catch (e) { console.warn(`${url} -> ${e.message}`); }
    await new Promise(r => setTimeout(r, 5000 * 2 ** Math.min(attempt, 4)));
  }
  throw new Error('Overpass unreachable');
}

const { elements } = await fetchOverpass();
const out = [];
const seen = new Set();
for (const e of elements) {
  const t = e.tags, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
  if (!lat || !t.name) continue;
  const key = t.name.toLowerCase() + Math.round(lat * 2000) + Math.round(lon * 2000);
  if (seen.has(key)) continue; // same place mapped as node + building
  seen.add(key);
  const r = { i: e.type[0] + e.id, n: t.name, a: +lat.toFixed(6), o: +lon.toFixed(6), c: cuisines(t), p: estimatePrice(t) };
  const addr = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  if (addr) r.ad = addr;
  if (t.website || t['contact:website']) r.w = t.website || t['contact:website'];
  if (t.phone || t['contact:phone']) r.ph = t.phone || t['contact:phone'];
  if (t.opening_hours) r.h = t.opening_hours;
  if (t.outdoor_seating === 'yes') r.ts = 1;
  if (t['diet:vegetarian'] === 'yes' || t['diet:vegetarian'] === 'only') r.vg = 1;
  if (t.amenity === 'fast_food') r.ff = 1;
  out.push(r);
}
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/restaurants.json', import.meta.url), JSON.stringify(out));
console.log(`${out.length} restaurants written`);
