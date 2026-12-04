import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateRainfallRegion } from '../src/utils/rainfallRegion.js';
import { rainfallGridBounds, rainfallGridPoint, rainfallGridRect } from '../src/utils/rainfallPoint.js';

test('uses the same finite cells for both daily means and scores the resulting series', () => {
  const arrays = {
    rows: 1, cols: 2, steps: 4,
    real2: Float32Array.of(1, 2, NaN, 4, 3, 100, NaN, 6),
    predict2: Float32Array.of(3, 4, 9, 5, 3, NaN, NaN, 7),
    pearsonR: Float32Array.of(.75, NaN),
  };
  const r = aggregateRainfallRegion(arrays, { i0: 0, i1: 0, j0: 0, j1: 1 });
  assert.deepEqual(r.real, [2, 2, null, 5]);
  assert.deepEqual(r.pred, [3, 4, null, 6]);
  assert.deepEqual(r.cells, [2, 1, 0, 2]);
  assert.equal(r.n, 3);
  assert.equal(r.mae, 4 / 3);
  assert.equal(r.rmse, Math.sqrt(2));
  assert.equal(r.meanPointR, .75);
  assert.equal(r.definedPointR, 1);
  assert.equal(r.undefinedPointR, 1);
  assert.ok(Math.abs(r.r - 5 / Math.sqrt(28)) < 1e-12);
  assert.equal(aggregateRainfallRegion(arrays, { i0: 0, i1: 0, j0: 1, j1: 1 }).r, 1);
  assert.throws(() => aggregateRainfallRegion(arrays, { i0: 0, i1: 1, j0: 0, j1: 1 }), /invalid/);
});

test('reverse drags and clipped endpoints select inclusive cells in array order', () => {
  const rect = { left: 10, top: 20, width: 505, height: 405 };
  const southeast = rainfallGridPoint(600, 500, rect, 81, 101);
  const northwest = rainfallGridPoint(-1, -1, rect, 81, 101);
  const extent = { i0: 0, i1: 80, j0: 0, j1: 100 };
  assert.deepEqual(rainfallGridBounds(southeast, northwest), extent);
  assert.deepEqual(rainfallGridBounds(northwest, southeast), extent);
  assert.deepEqual(rainfallGridRect({ i0: 16, i1: 24, j0: 48, j1: 64 }, 81), {
    x: 48, y: 56, width: 17, height: 9,
  });
});
