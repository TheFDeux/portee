// Pure helpers shared by the browser app and the Node data script.

// OSM has no reliable price tag, so the tier is a heuristic from venue type and cuisine.
const CHEAP = new Set(['kebab', 'burger', 'sandwich', 'crepe', 'falafel', 'bubble_tea', 'chicken', 'fried_chicken',
  'fish_and_chips', 'hot_dog', 'bagel', 'tacos', 'french_tacos', 'friture', 'fast_food', 'bakery', 'snack', 'pita', 'poke', 'donut']);
const PRICEY = new Set(['fine_dining', 'gastronomic', 'haute_cuisine', 'caviar', 'oyster', 'seafood_fine']);

// Merge near-duplicate OSM cuisine keys so filter chips are not split.
const ALIAS = { italian_pizza: 'pizza', pancake: 'crepe', crepes: 'crepe', french_tacos: 'tacos', arab: 'oriental',
  grill: 'steak_house', barbecue: 'bbq', burgers: 'burger', sushi_bar: 'sushi' };
export const canonCuisine = c => ALIAS[c] || c;

export function cuisines(tags) {
  return [...new Set((tags.cuisine || '').split(';').map(s => canonCuisine(s.trim().toLowerCase())).filter(Boolean))];
}

export function estimatePrice(tags) {
  const c = cuisines(tags);
  if (tags.michelin || tags['michelin:stars'] || tags.stars || c.some(x => PRICEY.has(x))) return 3;
  if (tags.amenity === 'fast_food' || tags.takeaway === 'only' || c.some(x => CHEAP.has(x))) return 1;
  return 2;
}

const LABELS = {
  french: 'Française', italian: 'Italienne', pizza: 'Pizza', japanese: 'Japonaise', sushi: 'Sushi',
  chinese: 'Chinoise', indian: 'Indienne', lebanese: 'Libanaise', vietnamese: 'Vietnamienne', thai: 'Thaï',
  korean: 'Coréenne', burger: 'Burger', kebab: 'Kebab', asian: 'Asiatique', mexican: 'Mexicaine',
  regional: 'Régionale', sandwich: 'Sandwich', crepe: 'Crêpes', greek: 'Grecque', moroccan: 'Marocaine',
  african: 'Africaine', american: 'Américaine', spanish: 'Espagnole', portuguese: 'Portugaise',
  turkish: 'Turque', seafood: 'Fruits de mer', vegetarian: 'Végétarien', vegan: 'Vegan', ramen: 'Ramen',
  noodle: 'Nouilles', bagel: 'Bagel', coffee_shop: 'Café', brunch: 'Brunch', breakfast: 'Petit-déj',
  chicken: 'Poulet', fried_chicken: 'Poulet frit', tacos: 'Tacos', falafel: 'Falafel', bistro: 'Bistrot',
  brasserie: 'Brasserie', steak_house: 'Grill', bbq: 'Barbecue', cambodian: 'Cambodgienne', peruvian: 'Péruvienne',
  brazilian: 'Brésilienne', ethiopian: 'Éthiopienne', senegalese: 'Sénégalaise', georgian: 'Géorgienne',
  persian: 'Persane', israeli: 'Israélienne', middle_eastern: 'Moyen-Orient', mediterranean: 'Méditerranéenne',
  tapas: 'Tapas', poke: 'Poké', salad: 'Salades', ice_cream: 'Glaces', dessert: 'Desserts', cake: 'Pâtisserie',
  tea: 'Salon de thé', international: 'Internationale', fusion: 'Fusion', crepes: 'Crêpes', couscous: 'Couscous',
  tunisian: 'Tunisienne', algerian: 'Algérienne', pakistani: 'Pakistanaise', sri_lankan: 'Sri-lankaise',
  nepalese: 'Népalaise', tibetan: 'Tibétaine', taiwanese: 'Taïwanaise', hawaiian: 'Hawaïenne', dumplings: 'Raviolis',
  italian_pizza: 'Pizza', pasta: 'Pâtes', french_tacos: 'Tacos', pancake: 'Crêpes', arab: 'Orientale',
  oriental: 'Orientale', barbecue: 'Barbecue', fish: 'Poisson', argentinian: 'Argentine', caribbean: 'Caribéenne',
  grill: 'Grill', donut: 'Donuts', fine_dining: 'Gastronomique',
};

export function cuisineLabel(key) {
  if (LABELS[key]) return LABELS[key];
  const s = key.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Valhalla has no public-transit network, so transit is approximated:
// ~8 min of walking/waiting overhead, then the metro covers ~24 km/h on average.
const WALK_KMH = 4.5, OVERHEAD_MIN = 8, METRO_KMH = 24;
const OVERHEAD_KM = WALK_KMH * OVERHEAD_MIN / 60;

export function transitKm(min) {
  return min <= OVERHEAD_MIN ? WALK_KMH * min / 60 : OVERHEAD_KM + METRO_KMH * (min - OVERHEAD_MIN) / 60;
}

export function transitMin(km) {
  return km <= OVERHEAD_KM ? km / WALK_KMH * 60 : OVERHEAD_MIN + (km - OVERHEAD_KM) / METRO_KMH * 60;
}

// Ray casting on a GeoJSON Polygon / MultiPolygon (holes respected). pt = [lon, lat].
function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function inGeometry(pt, geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return polys.some(([outer, ...holes]) => inRing(pt, outer) && !holes.some(h => inRing(pt, h)));
}

export function bbox(geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of polys) for (const [x, y] of p[0]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a, b, c, d];
}

// contours: [{min, geom}] sorted ascending. Returns the smallest contour time containing pt, or null.
export function travelMinutes(pt, contours) {
  for (const c of contours) if (inGeometry(pt, c.geom)) return c.min;
  return null;
}

export function sortRestaurants(list, by, ratings = {}) {
  const r = [...list];
  // Within a time band, the closer place comes first.
  const near = (a, b) => a.min - b.min || (a.km ?? 0) - (b.km ?? 0);
  const cmp = {
    time: near,
    priceAsc: (a, b) => a.p - b.p || near(a, b),
    priceDesc: (a, b) => b.p - a.p || near(a, b),
    name: (a, b) => a.n.localeCompare(b.n, 'fr'),
    rating: (a, b) => (ratings[b.i] || 0) - (ratings[a.i] || 0) || near(a, b),
  }[by];
  return r.sort(cmp);
}
