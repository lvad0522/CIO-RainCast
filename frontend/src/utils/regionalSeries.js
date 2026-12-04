export const REGIONAL_MODELS = Object.freeze(['LSTM', 'ASTGRN', 'STDN']);
export const REGIONAL_SERIES = Object.freeze(['observation', ...REGIONAL_MODELS]);
const BOUND_KEYS = ['i0', 'i1', 'j0', 'j1'];

export function normalizeRegionalSelection({ year, lead, region, bounds }) {
  const selectedYear = Number(year);
  const selectedLead = Number(String(lead).replace(/^pre/, ''));
  if (!Number.isInteger(selectedYear) || selectedYear < 2000 || selectedYear > 2019
    || !Number.isInteger(selectedLead) || selectedLead < 1 || selectedLead > 20
    || !['focus', 'eastasia', 'custom'].includes(region)) {
    throw new Error('Select a year from 2000–2019, pre1–pre20, and a rainfall region.');
  }
  const selected = { year: selectedYear, lead: selectedLead, region };
  if (region !== 'custom') return selected;
  if (!bounds || !BOUND_KEYS.every(key => Number.isInteger(bounds[key])) || bounds.i0 < 0 || bounds.j0 < 0
    || bounds.i0 > bounds.i1 || bounds.j0 > bounds.j1 || bounds.i1 > 80 || bounds.j1 > 100) {
    throw new Error('Select a rectangle within the rainfall grid.');
  }
  return { ...selected, bounds: Object.fromEntries(BOUND_KEYS.map(key => [key, bounds[key]])) };
}

export function validateRegionalSeries(payload, selection) {
  const selected = normalizeRegionalSelection(selection);
  const bounds = selected.bounds;
  const capacity = bounds && (bounds.i1 - bounds.i0 + 1) * (bounds.j1 - bounds.j0 + 1);
  const cells = bounds && payload?.commonFiniteCells;
  const minimum = payload?.coverage?.minimumSharedGridpointsPerSample;
  const maximum = payload?.coverage?.maximumSharedGridpointsPerSample;
  const countsValid = Number.isInteger(minimum) && Number.isInteger(maximum) && minimum >= 0 && minimum <= maximum
    && (!bounds || (Array.isArray(cells) && cells.length === 112
    && cells.every(value => Number.isInteger(value) && value >= 0 && value <= capacity)
    && minimum === Math.min(...cells) && maximum === Math.max(...cells)));
  const sampleCount = bounds ? Array.isArray(cells) && cells.filter(value => value > 0).length : 112;
  if (payload?.schemaVersion !== 1 || payload.year !== selected.year || payload.lead !== selected.lead
    || payload.configuration !== `pre${selected.lead}` || payload.region?.id !== selected.region
    || (bounds && !BOUND_KEYS.every(key => payload.region.bounds?.[key] === bounds[key])) || !countsValid
    || payload.run !== 1 || payload.retainedSamples !== 112
    || !Array.isArray(payload.samples) || payload.samples.length !== 112
    || payload.samples.some((sample, index) => sample?.index !== index + 1
      || typeof sample.date !== 'string' || !sample.date.startsWith(`${selected.year}-`)
      || REGIONAL_SERIES.some(method => bounds && cells[index] === 0
        ? sample[method] !== null : !Number.isFinite(sample[method])))
    || !Array.isArray(payload.metrics) || payload.metrics.length !== REGIONAL_MODELS.length
    || REGIONAL_MODELS.some(model => {
      const matches = payload.metrics.filter(row => row.model === model);
      return matches.length !== 1 || matches[0].sampleCount !== sampleCount
        || (matches[0].r !== null && (!Number.isFinite(matches[0].r) || Math.abs(matches[0].r) > 1.0000001))
        || (sampleCount === 0 && matches[0].r !== null)
        || ['rmse', 'mae'].some(metric => sampleCount === 0 ? matches[0][metric] !== null
          : !Number.isFinite(matches[0][metric]) || matches[0][metric] < 0);
    })) {
    throw new Error('Regional time series do not match the selected case or contain incomplete values.');
  }
  return payload;
}

export async function loadRegionalSeries(selection, {
  apiBase = '', bakedBase = '/demo-data/', signal, fetchImpl = fetch,
} = {}) {
  const selected = normalizeRegionalSelection(selection);
  const { bounds, ...caseSelection } = selected;
  const query = new URLSearchParams({ ...caseSelection, ...bounds });
  let response;
  try {
    response = await fetchImpl(`${apiBase}/api/regional-model-series?${query}`, { signal });
  } catch (reason) {
    if (reason.name === 'AbortError' || signal?.aborted) throw reason;
    if (bounds) throw new Error('Custom-region comparison could not reach the data service.', { cause: reason });
  }
  if (!response && bounds) throw new Error('Custom-region comparison is unavailable.');
  if (!response || (!bounds && response.status === 404)) {
    response = await fetchImpl(`${bakedBase}regional-model-series/${selected.year}-pre${selected.lead}_${selected.region}.json`, { signal });
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.detail === 'string'
    ? payload.detail : `Regional time series unavailable (${response.status}).`);
  return validateRegionalSeries(payload, selected);
}

export function buildRegionalSeriesCsv(payload) {
  validateRegionalSeries(payload, { year: payload.year, lead: payload.lead, region: payload.region?.id, bounds: payload.region?.bounds });
  const cells = payload.commonFiniteCells;
  const rows = [
    ['Regional-mean rainfall time series'],
    ['Year', payload.year], ['Input-window configuration', payload.configuration],
    ['Region', payload.region.id], ...(cells ? [['Bounds', payload.region.label]] : []),
    ['Run', payload.run], ['Samples', payload.retainedSamples], ['Units', 'mm/day'],
    [], ['Model', 'Regional-mean series Pearson r', 'Regional-mean series RMSE', 'Regional-mean series MAE'],
    ...payload.metrics.map(row => [row.model, row.r ?? '', row.rmse ?? '', row.mae ?? '']),
    [], ['Retained sample', 'Target date', 'Observation', ...REGIONAL_MODELS, ...(cells ? ['Common finite cells'] : [])],
    ...payload.samples.map((row, index) => [row.index, row.date, ...REGIONAL_SERIES.map(method => row[method] ?? ''),
      ...(cells ? [cells[index]] : [])]),
  ];
  const cell = value => /[",\r\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value);
  return `${rows.map(row => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
