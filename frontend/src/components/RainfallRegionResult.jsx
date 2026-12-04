import { useEffect, useState } from 'react';
import { Brush, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { loadRainfallRegion } from '../staticMode';
import { rainfallBoundsLabel } from '../utils/rainfallPoint';
import RainfallCoverage from './RainfallCoverage';
import RegionalModelComparison from './RegionalModelComparison';
import StyledSelect from './StyledSelect';

const metric = value => Number.isFinite(value) ? value.toFixed(5) : 'Undefined';
const comparisonApiBase = import.meta.env.VITE_REGIONAL_COMPARISON_API_BASE?.trim().replace(/\/+$/, '') || '';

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
  const [showComparison, setShowComparison] = useState(false);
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
  const extent = region === 'custom' ? rainfallBoundsLabel(bounds)
    : region === 'eastasia' ? '100–125°E, 20–40°N' : '112–121°E, 23–27°N';
  const data = bounds ? current?.data : focus;
  const canCompare = Boolean(selection && (region !== 'custom' || comparisonApiBase));
  const comparing = showComparison && canCompare;
  const cellCount = bounds && (bounds.i1 - bounds.i0 + 1) * (bounds.j1 - bounds.j0 + 1);
  const chartData = data?.pred.map((prediction, index) => ({
    day: index + 1,
    date: data.dates?.[index] || `Day ${index + 1}`,
    prediction,
    truth: (bounds ? data.real : data.truth)?.[index] ?? null,
    commonCells: data.cells?.[index],
  }));

  return <section className="result-card rainfall-region-card" aria-busy={!comparing && !data && !current?.error}>
    <div className="result-header rainfall-region-header">
      <h3 className="result-title">{regionName} prediction &amp; observation</h3>
      {selection && <StyledSelect ariaLabel="Rainfall region" variant="light" value={region}
        onChange={event => selection.onRegion(event.target.value)}>
        <option value="focus">South China</option>
        <option value="eastasia">East Asia</option>
        <option value="custom" disabled={!selection.customBounds}>Custom region</option>
      </StyledSelect>}
    </div>
    <div className="rainfall-region-extent">
      <span role="status">{extent}</span>
      {region === 'custom' && <button type="button" onClick={() => selection.onBounds(null)}>Clear region</button>}
    </div>
    {comparing ? <RegionalModelComparison embedded year={year} lead={lead} selectedRegion={region}
      bounds={region === 'custom' ? bounds : undefined} apiBase={region === 'custom' ? comparisonApiBase : ''} />
    : data ? <div data-region-result={key || 'south-china'} data-aggregation-ms={data.aggregationMs}>
      {bounds && <RainfallCoverage minimum={Math.min(...data.cells)} maximum={Math.max(...data.cells)}
        total={cellCount} pairedDates={data.n} dates={data.dates.length} />}
      <div className="rainfall-region-chart" key={region}>
        <div className="rainfall-chart-header">
          <span>Area-mean anomaly (mm/day)</span>
          <div className="rainfall-chart-legend" aria-label="Area-mean legend">
            <span><i />Observation</span>
            <span><i />Prediction</span>
          </div>
        </div>
        <div className="rainfall-chart-plot">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 14, bottom: 2, left: 0 }}>
              <CartesianGrid vertical={false} stroke="#e3ebef" />
              <XAxis dataKey="day" ticks={[1, 15, 29, 43, 57, 71, 85, 99, 112]} minTickGap={18}
                height={44} tickMargin={6} tickLine={false} axisLine={{ stroke: '#aebec7' }}
                label={{ value: 'Time step', position: 'insideBottom', offset: 7, fill: '#576d7b', fontSize: 11 }}
                tick={{ fill: '#576d7b', fontSize: 11 }} />
              <YAxis width={31} tickMargin={6} tickLine={false} axisLine={false} tick={{ fill: '#576d7b', fontSize: 11 }} />
              <ReferenceLine y={0} stroke="#aebec7" />
              <Tooltip filterNull={false} labelFormatter={(_, entries) => {
                const sample = entries?.[0]?.payload;
                return sample?.commonCells != null ? `${sample.date} · ${sample.commonCells} common finite cells` : sample?.date || '—';
              }} formatter={value => Number.isFinite(value) ? value.toFixed(3) : '—'} />
              <Line type="monotone" dataKey="truth" name="Area-mean observation" stroke="#1a478a" dot={false} strokeWidth={2} isAnimationActive={false} />
              <Line type="monotone" dataKey="prediction" name="Area-mean prediction" stroke="#e63946" dot={false} strokeWidth={2} strokeDasharray="4 2" isAnimationActive={false} />
              <Brush dataKey="day" height={13} travellerWidth={7} fill="#f6fafb" stroke="#789ba8" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="rainfall-region-metrics">
        <section>
          <h4>Area-mean series</h4>
          <dl>
            {[
              ['Pearson r', bounds ? data.r : data.seriesR, ''],
              ['RMSE', data.rmse, 'mm/day'],
              ['MAE', data.mae, 'mm/day'],
            ].map(([label, value, unit]) => <div key={label}>
              <dt>{label} {unit && <small>{unit}</small>}</dt><dd>{metric(value)}</dd>
            </div>)}
          </dl>
        </section>
        <section>
          <h4>Grid-point skill</h4>
          <dl>
            <div><dt>Mean Pearson r</dt><dd>{metric(data.meanPointR)}</dd></div>
            <div><dt>Defined points</dt><dd>{data.definedPointR} / {data.definedPointR + data.undefinedPointR}</dd></div>
          </dl>
        </section>
      </div>
    </div> : <p className="static-demo-note" role="status">
      {current?.error ? `Region series unavailable. ${current.error}` : 'Loading the selected region…'}
    </p>}
    {selection && region === 'custom' && !canCompare && <p className="rainfall-comparison-note">
      This rectangle shows ASTGRN and observation. Select South China or East Asia to compare all three models.
    </p>}
    <div className="rainfall-region-footer">
      {selection && <p>Click to select a grid point. Drag to average rainfall over a rectangle.</p>}
      {canCompare && <button type="button" className="export-btn" aria-pressed={comparing}
        onClick={() => setShowComparison(open => !open)}>Compare models</button>}
      {!comparing && data && (bounds
        ? <button type="button" className="export-btn" onClick={() => downloadSeries(year, lead, bounds, data)}>Download CSV</button>
        : <a className="export-btn" href={focusDownloadUrl} download>Download CSV</a>)}
    </div>
  </section>;
}
