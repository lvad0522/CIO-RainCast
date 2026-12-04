// Canvas rows are drawn north-first; forecast arrays store the southern row first.
export function rainfallGridPoint(clientX, clientY, rect, rows, cols) {
  if (![clientX, clientY, rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)
    || rect.width <= 0 || rect.height <= 0 || !Number.isInteger(rows) || rows < 1
    || !Number.isInteger(cols) || cols < 1) return null;
  const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
  const y = Math.max(0, Math.min(rect.height, clientY - rect.top));
  const j = Math.min(cols - 1, Math.floor(x / rect.width * cols));
  const i = rows - 1 - Math.min(rows - 1, Math.floor(y / rect.height * rows));
  return {
    i, j, x, y,
    lon: 100 + j * 25 / Math.max(cols - 1, 1),
    lat: 20 + i * 20 / Math.max(rows - 1, 1),
  };
}

export function rainfallGridBounds(start, end) {
  return {
    i0: Math.min(start.i, end.i), i1: Math.max(start.i, end.i),
    j0: Math.min(start.j, end.j), j1: Math.max(start.j, end.j),
  };
}

export function rainfallGridRect({ i0, i1, j0, j1 }, rows) {
  return { x: j0, y: rows - 1 - i1, width: j1 - j0 + 1, height: i1 - i0 + 1 };
}

export function rainfallBoundsLabel({ i0, i1, j0, j1 }) {
  const lon = j => (100 + j * .25).toFixed(2);
  const lat = i => (20 + i * .25).toFixed(2);
  return `${lon(j0)}–${lon(j1)}°E, ${lat(i0)}–${lat(i1)}°N`;
}
