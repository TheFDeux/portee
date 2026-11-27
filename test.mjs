import assert from 'node:assert/strict';
import { estimatePrice, cuisines, transitKm, transitMin, inGeometry, travelMinutes, sortRestaurants, bbox } from './lib.js';

assert.equal(estimatePrice({ amenity: 'fast_food' }), 1);
assert.equal(estimatePrice({ amenity: 'restaurant', cuisine: 'kebab' }), 1);
assert.equal(estimatePrice({ amenity: 'restaurant', cuisine: 'french' }), 2);
assert.equal(estimatePrice({ amenity: 'restaurant', cuisine: 'fine_dining' }), 3);
assert.deepEqual(cuisines({ cuisine: 'Italian_Pizza; pizza;burger' }), ['pizza', 'burger']);

for (const t of [3, 8, 15, 30]) assert.ok(Math.abs(transitMin(transitKm(t)) - t) < 1e-9);
assert.ok(transitKm(30) > transitKm(15) * 1.5); // metro kicks in after the walking overhead

const square = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] };
assert.ok(inGeometry([1, 1], square));
assert.ok(!inGeometry([5, 5], square)); // in the hole
assert.ok(!inGeometry([11, 5], square));
assert.ok(inGeometry([1, 1], { type: 'MultiPolygon', coordinates: [square.coordinates] }));
assert.deepEqual(bbox(square), [0, 0, 10, 10]);

const small = { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] };
const contours = [{ min: 5, geom: small }, { min: 10, geom: square }];
assert.equal(travelMinutes([1, 1], contours), 5);
assert.equal(travelMinutes([8, 8], contours), 10);
assert.equal(travelMinutes([20, 20], contours), null);

const list = [{ i: 'a', n: 'B', p: 3, min: 5, km: .1 }, { i: 'b', n: 'A', p: 1, min: 10, km: .9 }, { i: 'c', n: 'C', p: 2, min: 5, km: .3 }];
assert.deepEqual(sortRestaurants([list[2], list[0]], 'time').map(r => r.i), ['a', 'c']); // same band: closer first
assert.deepEqual(sortRestaurants(list, 'time').map(r => r.i), ['a', 'c', 'b']);
assert.deepEqual(sortRestaurants(list, 'priceAsc').map(r => r.i), ['b', 'c', 'a']);
assert.deepEqual(sortRestaurants(list, 'priceDesc').map(r => r.i), ['a', 'c', 'b']);
assert.deepEqual(sortRestaurants(list, 'rating', { b: 5, c: 3 }).map(r => r.i), ['b', 'c', 'a']);
console.log('ok');
