import { useEffect, useState } from 'react';
import TimeSeriesChart from './TimeSeriesChart';
import { loadRainfallRegion } from '../staticMode';
import { rainfallBoundsLabel } from '../utils/rainfallPoint';

function downloadSeries(year, lead, bounds, data) {
  const { i0, i1, j0, j1 } = bounds;
  const rows = [
    ['year', 'lead', 'south_lat', 'north_lat', 'west_lon', 'east_lon', 'date',
      'paired_cells', 'observation_mm_day', 'prediction_mm_day'],
    ...data.dates.map((date, t) => [year, lead, 20 + i0 * .25, 20 + i1 * .25, 100 + j0 * .25,
      100 + j1 * .25, date, data.cells[t], data.real[t], data.pred[t]]),
  ];
  const url = URL.createObjectURL(new Blob([rows.map(row => row.join(',')).join('\r\n') + '\r\n'],
    { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `rainfall_region_${year}_${lead}_${i0}-${i1}_${j0}-${j1}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function RainfallRegionResult({ year, lead, bounds }) {
  const key = `${year}/${lead}/${bounds.i0},${bounds.i1},${bounds.j0},${bounds.j1}`;
  const [result, setResult] = useState(null);
  const current = result?.key === key ? result : null;
  useEffect(() => {
    let alive = true;
    loadRainfallRegion(year, lead, bounds).then(
      data => { if (alive) setResult({ key, data }); },
      error => { if (alive) setResult({ key, error: error.message }); },
    );
    return () => { alive = false; };
  }, [year, lead, bounds, key]);
  if (!current?.data) return <p className="static-demo-note" role="status">
    {current?.error ? `Region series unavailable. ${current.error}` : 'Loading the selected region…'}
  </p>;

  const data = current.data;
  const metric = value => Number.isFinite(value) ? value.toFixed(3) : 'Undefined';
  const cells = data.cells.filter(count => count > 0);
  const cellRange = cells.length ? `${Math.min(...cells)}–${Math.max(...cells)}` : '0';
  return <section aria-label="Selected region results" data-region-result={key} data-aggregation-ms={data.aggregationMs}>
    <TimeSeriesChart data={data} title="Selected region · rainfall time series" gridLabel={rainfallBoundsLabel(bounds)}
      details={<div className="rainfall-region-controls">
        <p>RMSE {metric(data.rmse)} mm/day · MAE {metric(data.mae)} mm/day · {data.n}/{data.dates.length} paired dates · {cellRange} cells per paired date</p>
        <p>Each date averages cells with both values. Metrics score the paired regional means across dates.</p>
        <button type="button" className="export-btn" onClick={() => downloadSeries(year, lead, bounds, data)}>Download region CSV</button>
      </div>} />
  </section>;
}
