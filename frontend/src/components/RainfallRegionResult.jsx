import { useEffect, useState } from 'react';
import { Brush, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { loadRainfallRegion } from '../staticMode';
import { rainfallBoundsLabel } from '../utils/rainfallPoint';
import StyledSelect from './StyledSelect';

const metric = value => Number.isFinite(value) ? value.toFixed(5) : 'Undefined';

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

export default function RainfallRegionResult({ year, lead, selection, focus, focusDownloadUrl }) {
  const bounds = selection?.bounds;
  const region = selection?.region ?? 'focus';
  const key = bounds && `${year}/${lead}/${bounds.i0},${bounds.i1},${bounds.j0},${bounds.j1}`;
  const [result, setResult] = useState(null);
  const current = result?.key === key ? result : null;
  useEffect(() => {
    if (!bounds) return undefined;
    let alive = true;
    loadRainfallRegion(year, lead, bounds).then(
      data => { if (alive) setResult({ key, data }); },
      error => { if (alive) setResult({ key, error: error.message }); },
    );
    return () => { alive = false; };
  }, [year, lead, bounds, key]);

  if (!selection && !focus) return null;
  const regionName = region === 'custom' ? 'Custom region' : region === 'eastasia' ? 'East Asia' : 'South China';
  const data = bounds ? current?.data : focus;
  const chartData = data?.pred.map((prediction, index) => ({
    day: index + 1,
    date: data.dates?.[index] || `Day ${index + 1}`,
    prediction,
    truth: (bounds ? data.real : data.truth)?.[index] ?? null,
  }));

  return <section className="result-card" aria-busy={!data && !current?.error}>
    <div className="result-header rainfall-region-header">
      <h3 className="result-title">{regionName} prediction &amp; observation</h3>
      {selection && <StyledSelect ariaLabel="Rainfall region" variant="light" value={region}
        onChange={event => selection.onRegion(event.target.value)}>
        <option value="focus">South China</option>
        <option value="eastasia">East Asia</option>
        <option value="custom" disabled={!selection.customBounds}>Custom region</option>
      </StyledSelect>}
    </div>
    {selection && <div className="rainfall-region-controls">
      <p>Click to select a grid point. Drag to average rainfall over a rectangle.</p>
      {region === 'custom' && <div>
        <span role="status">{rainfallBoundsLabel(bounds)}</span>
        <button type="button" className="export-btn" onClick={() => selection.onBounds(null)}>Clear region</button>
      </div>}
    </div>}
    {data ? <div data-region-result={key || 'south-china'} data-aggregation-ms={data.aggregationMs}>
      <div className="focus-series-chart" key={region}>
        <div className="focus-series-axis-label">Area-mean rainfall anomaly (mm/day)</div>
        <ResponsiveContainer width="100%" height={250}>
          <LineChart data={chartData} margin={{ top: 14, right: 16, bottom: 14, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="day" ticks={[1, 15, 29, 43, 57, 71, 85, 99, 112]} minTickGap={24} height={60} tickMargin={8} label={{ value: 'Time step', position: 'insideBottom', offset: 18, fontSize: 12 }} fontSize={11} />
            <YAxis width={38} fontSize={11} />
            <Tooltip labelFormatter={(_, entries) => entries?.[0]?.payload?.date || '—'} formatter={value => value == null ? '—' : String(value)} />
            <Line type="monotone" dataKey="truth" name="Area-mean observation" stroke="#1a478a" dot={false} strokeWidth={2} />
            <Line type="monotone" dataKey="prediction" name="Area-mean prediction" stroke="#e63946" dot={false} strokeWidth={2} strokeDasharray="4 2" />
            <Brush dataKey="day" height={20} travellerWidth={8} stroke="#47838b" />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="focus-series-legend" aria-label="Area-mean legend">
        <span className="focus-series-truth"><i />Area-mean observation</span>
        <span className="focus-series-prediction"><i />Area-mean prediction</span>
      </div>
      <div className="focus-evaluation-groups">
        <section className="focus-evaluation-group">
          <h4>Area-mean series metrics</h4>
          <div className="focus-metrics">
            {[
              ['Pearson r', bounds ? data.r : data.seriesR, ''],
              ['RMSE', data.rmse, 'mm/day'],
              ['MAE', data.mae, 'mm/day'],
            ].map(([label, value, unit]) => <div className="focus-metric" key={label}>
              <span>{label}</span><strong>{metric(value)}</strong>{unit && <small>{unit}</small>}
            </div>)}
          </div>
        </section>
        <section className="focus-evaluation-group">
          <h4>Grid-point metrics</h4>
          <div className="prediction-summary">
            <span>Mean grid-point r</span><strong>{metric(data.meanPointR)}</strong>
            <span>Defined grid points</span><strong>{data.definedPointR} / {data.definedPointR + data.undefinedPointR}</strong>
          </div>
        </section>
      </div>
      {bounds
        ? <button type="button" className="export-btn" onClick={() => downloadSeries(year, lead, bounds, data)}>Download region CSV</button>
        : <a className="download-prediction-btn" href={focusDownloadUrl} download>Download daily South China CSV</a>}
    </div> : <p className="static-demo-note" role="status">
      {current?.error ? `Region series unavailable. ${current.error}` : 'Loading the selected region…'}
    </p>}
  </section>;
}
