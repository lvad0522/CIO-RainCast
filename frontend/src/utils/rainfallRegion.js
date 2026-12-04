// Include a cell on a date only when prediction and observation are both finite.
export function aggregateRainfallRegion({ predict2, real2, pearsonR, rows, cols, steps }, bounds) {
  const { i0, i1, j0, j1 } = bounds;
  if (![i0, i1, j0, j1].every(Number.isInteger) || i0 < 0 || j0 < 0
    || i0 > i1 || j0 > j1 || i1 >= rows || j1 >= cols
    || predict2.length !== rows * cols * steps || real2.length !== predict2.length) {
    throw new Error('Region bounds or matched rainfall arrays are invalid.');
  }
  const realSum = Array(steps).fill(0);
  const predSum = Array(steps).fill(0);
  const cells = Array(steps).fill(0);
  let sumPointR = 0, definedPointR = 0;
  for (let i = i0; i <= i1; i += 1) {
    for (let j = j0; j <= j1; j += 1) {
      const cell = i * cols + j;
      const pointR = pearsonR?.[cell];
      if (Number.isFinite(pointR)) {
        sumPointR += pointR;
        definedPointR += 1;
      }
      const start = cell * steps;
      for (let t = 0; t < steps; t += 1) {
        const observation = real2[start + t];
        const prediction = predict2[start + t];
        if (Number.isFinite(observation) && Number.isFinite(prediction)) {
          realSum[t] += observation;
          predSum[t] += prediction;
          cells[t] += 1;
        }
      }
    }
  }
  const real = realSum.map((sum, t) => cells[t] ? sum / cells[t] : null);
  const pred = predSum.map((sum, t) => cells[t] ? sum / cells[t] : null);
  const pairs = real.flatMap((value, t) => value === null ? [] : [[value, pred[t]]]);
  const n = pairs.length;
  const meanPointR = definedPointR ? sumPointR / definedPointR : null;
  const undefinedPointR = (i1 - i0 + 1) * (j1 - j0 + 1) - definedPointR;
  const series = { real, pred, cells, n, meanPointR, definedPointR, undefinedPointR };
  if (!n) return { ...series, r: null, rmse: null, mae: null };
  const mean = column => pairs.reduce((sum, pair) => sum + pair[column], 0) / n;
  const realMean = mean(0), predMean = mean(1);
  let cov = 0, realVar = 0, predVar = 0, squared = 0, absolute = 0;
  for (const [observation, prediction] of pairs) {
    cov += (observation - realMean) * (prediction - predMean);
    realVar += (observation - realMean) ** 2;
    predVar += (prediction - predMean) ** 2;
    squared += (prediction - observation) ** 2;
    absolute += Math.abs(prediction - observation);
  }
  const scale = Math.sqrt(realVar * predVar);
  return {
    ...series, r: scale > 0 ? Math.max(-1, Math.min(1, cov / scale)) : null,
    rmse: Math.sqrt(squared / n), mae: absolute / n,
  };
}
