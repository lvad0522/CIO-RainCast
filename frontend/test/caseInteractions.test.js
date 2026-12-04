import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import { build } from 'vite';

// Exercise the real component callbacks with deterministic hooks and network responses.
async function componentCode(entry) {
  const result = await build({
    configFile: false, publicDir: false, logLevel: 'silent',
    oxc: { jsx: { runtime: 'automatic' } },
    build: { write: false, minify: false, lib: {
      entry: fileURLToPath(new URL(entry, import.meta.url)), formats: ['cjs'], fileName: 'interactions',
    } },
    plugins: [{
      name: 'interaction-test-boundaries',
      enforce: 'pre',
      resolveId(source) {
        if (['react', 'react/jsx-runtime', 'recharts'].includes(source)
          || source.endsWith('.css') || source === './staticMode'
          || source.startsWith('./components/')
          || ['./StyledSelect', './CurrentModelMetrics', './ArchivedComparisonSummary', './GridPointTooltip'].includes(source)) {
          return `\0test:${source}`;
        }
      },
      load(id) {
        if (!id.startsWith('\0test:')) return;
        const name = id.slice(6);
        if (name === 'react') return ['useState', 'useCallback', 'useEffect', 'useRef', 'useMemo']
          .map(key => `export const ${key} = (...args) => globalThis.hooks.${key}(...args);`).join('\n')
          + '\nexport const memo = component => component;';
        if (name === 'react/jsx-runtime') return 'export const Fragment = "fragment"; export const jsx = (type, props) => ({type, props}); export const jsxs = jsx;';
        if (name === 'recharts') return [
          ...['CartesianGrid', 'Line', 'LineChart', 'ReferenceLine', 'ResponsiveContainer', 'Tooltip', 'XAxis', 'YAxis', 'ZIndexLayer']
            .map(key => `export const ${key} = "${key}";`),
          'export const DefaultZIndexes = { activeDot: 1200 };',
          'export const usePlotArea = () => ({ x: 60, y: 10, width: 380, height: 200 });',
          'export const useXAxisInverseDataSnapScale = () => x => 2000 + Math.round((x - 60) / 20);',
        ].join('\n');
        if (name.endsWith('.css')) return '';
        if (name === './staticMode') return 'export const staticCaseInfo = async () => ({full: true}); export const isStaticMode = () => globalThis.staticMode;';
        return `export default ${JSON.stringify(name.split('/').at(-1))};`;
      },
    }],
  });
  return (Array.isArray(result) ? result[0] : result).output.find(item => item.type === 'chunk').code;
}

const appCode = await componentCode('../src/App.jsx');
const annualCode = await componentCode('../src/components/AnnualModelComparison.jsx');
const skillMapCode = await componentCode('../src/components/SkillMap.jsx');
const flush = () => new Promise(resolve => setImmediate(resolve));
const sameDeps = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

function harness(code, fetch = async () => {}, staticMode = false) {
  const slots = [];
  let cursor = 0;
  let effects = [];
  const memo = (fn, deps) => {
    const index = cursor++;
    if (!sameDeps(slots[index]?.deps, deps)) slots[index] = { deps, value: fn() };
    return slots[index].value;
  };
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: initial => memo(() => ({ current: initial }), []),
    useMemo: memo,
    useCallback: (fn, deps) => memo(() => fn, deps),
    useEffect(fn, deps) {
      const index = cursor++;
      if (!sameDeps(slots[index]?.deps, deps)) {
        const cleanup = slots[index]?.cleanup;
        effects.push(() => { cleanup?.(); slots[index] = { deps, cleanup: fn() }; });
      }
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, hooks, fetch, staticMode,
    window: { location: { search: '?year=2018&pre=5' } },
    URLSearchParams, AbortController, queueMicrotask, console });
  return {
    render(props) {
      cursor = 0;
      const tree = module.exports(props);
      const pending = effects; effects = []; pending.forEach(effect => effect());
      return tree;
    },
  };
}

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
const find = (tree, type) => nodes(tree).find(node => node.type === type);
const explore = tree => nodes(tree).find(node => node.type === 'button' && node.props.className === 'run-btn');
const coordinates = tree => {
  const point = find(tree, 'SkillMap').props.selectedPoint;
  return [point.i, point.j];
};

async function app(intercept = () => undefined, staticMode = false) {
  const requests = [];
  const instance = harness(appCode, async (path, options) => {
    const url = new URL(path, 'http://test.local');
    requests.push(url);
    const q = url.searchParams;
    const supplied = intercept(url, options);
    if (supplied) return supplied;
    const body = url.pathname === '/api/run'
      ? { skillMap: {}, timeSeries: { legacy: true }, table: [{ experiment: 1 }] }
      : url.pathname === '/api/grid'
        ? { real: [1, 2], pred: [2, 3], r: Number(q.get('lead').slice(3)) / 20,
          source: `${q.get('year')}/${q.get('lead')}/${q.get('i')}/${q.get('j')}` }
        : { jobId: 'fixture' };
    return { ok: true, json: async () => body };
  }, staticMode);
  instance.render();
  await flush();
  return { ...instance, requests };
}

test('keeps the manually selected cell when switching lead time and then year', async () => {
  const page = await app();
  assert.deepEqual(coordinates(page.render()), [21, 53]);
  await find(page.render(), 'SkillMap').props.onGridClick(21, 61);
  find(page.render(), 'ParamPanel').props.onChange('leadTime', 'pre7');
  await explore(page.render()).props.onClick();
  let tree = page.render();
  assert.deepEqual(coordinates(tree), [21, 61]);
  assert.equal(find(tree, 'TimeSeriesChart').props.data.source, '2018/pre7/21/61');
  assert.equal(find(tree, 'TimeSeriesChart').props.data.r, 7 / 20);
  const count = page.requests.length;
  find(tree, 'AnnualModelComparison').props.onYearSelect(2016);
  tree = page.render();
  assert.equal(find(tree, 'ParamPanel').props.params.predYear, 2016);
  assert.equal(find(tree, 'ParamPanel').props.params.leadTime, 'pre7');
  assert.equal(find(tree, 'TimeSeriesChart').props.data.source, '2018/pre7/21/61');
  assert.equal(page.requests.length, count, 'prefilling must not fetch a case');
  await explore(tree).props.onClick();
  tree = page.render();
  assert.deepEqual(coordinates(tree), [21, 61]);
  assert.equal(find(tree, 'TimeSeriesChart').props.data.source, '2016/pre7/21/61');
});

test('both rainfall maps share edits to the grid point and region across case changes', async () => {
  const page = await app(undefined, true);
  const daily = () => find(page.render(), 'DatasetEvaluation').props;
  const map = () => find(page.render(), 'SkillMap').props;
  const bounds = { i0: 16, i1: 24, j0: 48, j1: 64 };
  assert.equal(daily().rainfallSelection.region, 'focus');

  map().onRegionSelect(bounds);
  assert.equal(daily().rainfallSelection.bounds, bounds);
  await daily().rainfallSelection.onPoint(21, 61);
  assert.deepEqual(coordinates(page.render()), [21, 61]);
  await map().onGridClick(21, 53);
  assert.equal(daily().rainfallSelection.point.j, 53);

  daily().rainfallSelection.onRegion('eastasia');
  assert.equal(map().selectedBounds.j1, 100);
  assert.equal(daily().rainfallSelection.customBounds, bounds);
  daily().rainfallSelection.onRegion('custom');
  assert.equal(map().selectedBounds, bounds);
  daily().onTimeIndexChange(88);
  find(page.render(), 'ParamPanel').props.onChange('leadTime', 'pre7');
  await explore(page.render()).props.onClick();
  assert.equal(daily().timeIndex, 88);
  assert.equal(daily().rainfallSelection.bounds, bounds);
  assert.deepEqual(coordinates(page.render()), [21, 53]);

  daily().rainfallSelection.onBounds(null);
  assert.equal(map().selectedBounds, null);
  assert.equal(daily().rainfallSelection.region, 'focus');
  assert.deepEqual(coordinates(page.render()), [21, 53]);
});

test('a failed selected-cell request retains the marker and never uses the legacy fallback', async () => {
  const page = await app(url => url.pathname === '/api/grid' && url.searchParams.get('lead') === 'pre7'
    ? Promise.resolve({ ok: false, json: async () => ({ detail: 'Grid unavailable' }) }) : undefined);
  await find(page.render(), 'SkillMap').props.onGridClick(21, 61);
  find(page.render(), 'ParamPanel').props.onChange('leadTime', 'pre7');
  await explore(page.render()).props.onClick();
  assert.deepEqual(coordinates(page.render()), [21, 61]);
  assert.equal(find(page.render(), 'TimeSeriesChart'), undefined);
  find(page.render(), 'ParamPanel').props.onChange('leadTime', 'pre8');
  await explore(page.render()).props.onClick();
  assert.equal(find(page.render(), 'TimeSeriesChart').props.data.source, '2018/pre8/21/61');
});

test('late grid responses cannot overwrite a newer point or a newer case', async () => {
  let release;
  const page = await app(url => url.pathname === '/api/grid' && url.searchParams.get('j') === '61'
    && url.searchParams.get('lead') === 'pre5'
    ? new Promise(resolve => { release = resolve; }) : undefined);
  const old = find(page.render(), 'SkillMap').props.onGridClick(21, 61);
  assert.equal(find(page.render(), 'TimeSeriesChart'), undefined, 'clear the previous curve during loading');
  await find(page.render(), 'SkillMap').props.onGridClick(21, 62);
  release({ ok: true, json: async () => ({ source: 'stale point' }) });
  await old;
  assert.equal(find(page.render(), 'TimeSeriesChart').props.data.source, '2018/pre5/21/62');
  const previousCase = find(page.render(), 'SkillMap').props.onGridClick(21, 61);
  find(page.render(), 'ParamPanel').props.onChange('leadTime', 'pre7');
  await explore(page.render()).props.onClick();
  release({ ok: true, json: async () => ({ source: 'stale case' }) });
  await previousCase;
  assert.deepEqual(coordinates(page.render()), [21, 61]);
  assert.equal(find(page.render(), 'TimeSeriesChart').props.data.source, '2018/pre7/21/61');
});

test('annual markers select only their actual year by click or keyboard', () => {
  const selected = [];
  const chart = harness(annualCode).render({ year: 2018, lead: 'pre5', onYearSelect: year => selected.push(year) });
  assert.equal(nodes(chart).find(node => node.props?.className === 'cio-comparison-chart').props.role, 'group');
  const line = find(chart, 'Line');
  for (const dot of [line.props.dot, line.props.activeDot]) {
    const marker = dot.type({ ...dot.props, cx: 10, cy: 10, payload: { year: 2016 } });
    assert.equal(marker.props.role, 'button');
    marker.props.onClick();
    marker.props.onKeyDown({ key: 'Enter', preventDefault() {} });
    marker.props.onKeyDown({ key: ' ', preventDefault() {} });
    marker.props.onKeyDown({ key: 'ArrowRight', preventDefault() {} });
    const invalid = dot.type({ ...dot.props, cx: 10, cy: 10, payload: { year: 2025 } });
    assert.equal(invalid.props.onClick, undefined);
  }
  assert.deepEqual(selected, [2016, 2016, 2016, 2016, 2016, 2016]);
});

test('clicks away from the curves use only the horizontal position to prefill a year', () => {
  const selected = [];
  const chart = harness(annualCode).render({ year: 2018, lead: 'pre5', onYearSelect: year => selected.push(year) });
  const clickArea = nodes(find(chart, 'LineChart')).find(node => node.type?.name === 'YearClickArea');
  const rect = clickArea.type(clickArea.props).props.children;
  const currentTarget = { getBoundingClientRect: () => ({ left: 100, width: 190 }) };
  assert.equal(rect.props.height, 200);
  rect.props.onClick({ clientX: 260, clientY: 15, currentTarget });
  rect.props.onClick({ clientX: 260, clientY: 190, currentTarget });
  rect.props.onClick({ clientX: 269, clientY: 190, currentTarget });
  assert.deepEqual(selected, [2016, 2016, 2017]);
});

test('the map keeps the controlled marker while reading correlation from the new case', () => {
  const map = harness(skillMapCode, async () => ({ ok: true, json: async () => ({}) }));
  const render = value => map.render({ region: 'eastasia', selectedPoint: { i: 21, j: 61 },
    data: { rows: 81, cols: 101, data: Array.from({ length: 81 }, () => Array(101).fill(value)) } });
  for (const value of [.6, -.3]) {
    const tree = render(value);
    const marker = nodes(tree).find(node => node.type === 'rect' && node.props.width === 1);
    assert.equal(marker.props.x, 61);
    assert.equal(marker.props.y, 59);
    assert.ok(nodes(tree).some(node => node.type === 'strong' && node.props.children === `r = ${value.toFixed(3)}`));
  }
});

test('the skill map keeps the South China outline and only reports undefined points when present', () => {
  const map = harness(skillMapCode, async () => ({ ok: true, json: async () => ({}) }));
  const selectedBounds = { i0: 15, i1: 31, j0: 24, j1: 57 };
  const render = value => {
    const data = Array.from({ length: 81 }, () => Array(101).fill(.5));
    data[0][0] = value;
    return nodes(map.render({ region: 'eastasia', selectedBounds, data: { rows: 81, cols: 101, data } }));
  };
  const defined = render(.5);
  assert.ok(defined.some(node => node.type === 'rect' && node.props.stroke === '#0057b8'));
  assert.ok(defined.some(node => node.type === 'rect' && node.props.className === 'rainfall-selection-outline'));
  assert.ok(!defined.some(node => node.props.children === 'Undefined grid points'));
  const missing = render(null);
  assert.ok(missing.some(node => node.props.children === 'Undefined grid points'));
  assert.ok(missing.some(node => node.type === 'strong' && Array.isArray(node.props.children)
    && node.props.children.join('') === '1 / 8181'));
});
