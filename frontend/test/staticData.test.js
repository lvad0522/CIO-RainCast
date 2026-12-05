import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initialCase } from '../src/utils/caseSelection.js';
import {
  buildFieldFrame,
  buildGridResponse,
  buildProjectionFrame,
  decodeFrameBundle,
  decodeInputPool,
  float64Payload,
  rainfallColorLimit,
  REMOTE_PREFIX,
  resolveAssetUrl,
} from '../src/utils/staticRebuild.js';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DEMO_DATA_DIR || join(here, '..', 'public', 'demo-data');
const DATA_ROOT = '/demo-data/';

// ── formula unit tests (no data files needed) ───────────────────────────────

test('grid rebuild slices the (rows, cols, steps) block at the clicked point', () => {
  const arrays = {
    rows: 2,
    cols: 3,
    steps: 2,
    // index = (row * cols + col) * steps + step
    predict2: Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
    real2: Float32Array.from([21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]),
    pearsonR: Float32Array.from([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
  };
  assert.deepStrictEqual(buildGridResponse(arrays, 0, 0), {
    real: [21, 22], pred: [1, 2], r: Math.fround(0.1), source: 'dataset',
  });
  assert.deepStrictEqual(buildGridResponse(arrays, 1, 2), {
    real: [31, 32], pred: [11, 12], r: Math.fround(0.6), source: 'dataset',
  });
  assert.throws(() => buildGridResponse(arrays, 2, 0), /outside the 2x3 field/);
  assert.throws(() => buildGridResponse(arrays, 0, -1), /outside the 2x3 field/);
});

test('frame rebuild keeps window limits separate from the daily extremes', () => {
  const arrays = {
    rows: 2,
    cols: 2,
    steps: 2,
    predict2: Float32Array.from([0, 1, 2, -3, 40, 5, 6, 7]), // window max |v| = 40
    real2: Float32Array.from([8, 9, 10, 11, 12, 13, 14, 15]),
    pearsonR: new Float32Array(4),
  };
  const frame = buildFieldFrame(arrays, 'prediction', 1);
  assert.equal(frame.timeIndex, 1);
  assert.equal(frame.rows, 2);
  assert.equal(frame.cols, 2);
  assert.deepStrictEqual(frame.data, [[1, -3], [5, 7]]);
  assert.equal(frame.min, -3);
  assert.equal(frame.max, 7);
  assert.equal(frame.scaleMax, 40); // shared prediction/truth window limit
  assert.equal(frame.fieldScaleMax, 40); // this field's own window limit
  assert.deepStrictEqual(buildFieldFrame(arrays, 'truth', 0).data, [[8, 10], [12, 14]]);
  assert.throws(() => buildFieldFrame(arrays, 'prediction', 2), /outside the 2-day window/);
});

test('non-finite values become null and never enter the window limit', () => {
  const values = Float32Array.from([Number.NaN, 3, Infinity, -4]);
  assert.equal(rainfallColorLimit(values), 4);
  assert.equal(rainfallColorLimit(Float32Array.from([Number.NaN])), 1e-6);
  assert.equal(rainfallColorLimit(new Float32Array(0)), 1e-6);
  const arrays = {
    rows: 1,
    cols: 3,
    steps: 1,
    predict2: Float32Array.from([Number.NaN, 2, -5]),
    real2: Float32Array.from([1, Number.NaN, 3]),
    pearsonR: new Float32Array(3),
  };
  const frame = buildFieldFrame(arrays, 'prediction', 0);
  assert.deepStrictEqual(frame.data, [[null, 2, -5]]);
  assert.equal(frame.min, -5);
  assert.equal(frame.max, 2);
  assert.equal(frame.scaleMax, 5); // truth's NaN is skipped, its 3 is kept
});

test('asset paths split into the repository layer and the external host', () => {
  const manifest = { remoteBase: 'https://example.org/datasets/demo/resolve/main/' };
  assert.equal(
    resolveAssetUrl(manifest, 'cases/2000-pre1/run.json', DATA_ROOT),
    `${DATA_ROOT}cases/2000-pre1/run.json`,
  );
  assert.equal(
    resolveAssetUrl(manifest, `${REMOTE_PREFIX}cases/2000-pre1/frames.bin.gz`, DATA_ROOT),
    'https://example.org/datasets/demo/resolve/main/cases/2000-pre1/frames.bin.gz',
  );
  // A base without the trailing slash must not glue paths together.
  assert.equal(
    resolveAssetUrl({ remoteBase: 'https://example.org/data' }, `${REMOTE_PREFIX}input/2000.f32.gz`, DATA_ROOT),
    'https://example.org/data/input/2000.f32.gz',
  );
  assert.throws(
    () => resolveAssetUrl({}, `${REMOTE_PREFIX}input/2000.f32.gz`, DATA_ROOT),
    /remoteBase/,
  );
});

// ── parity with the baked backend responses ────────────────────────────────

function loadBytes(relpath) {
  const raw = readFileSync(join(dataDir, relpath));
  return relpath.endsWith('.gz') ? gunzipSync(raw) : raw;
}

function loadFloat32(relpath) {
  const buffer = loadBytes(relpath);
  assert.equal(buffer.byteLength % 4, 0, `${relpath}: not a float32 payload`);
  return new Float32Array(
    buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  );
}

function decodeBase64(text, label) {
  const buffer = Buffer.from(text, 'base64');
  assert.ok(buffer.byteLength > 0, `${label}: empty base64 payload`);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

/** The bake's own tolerance model: `abs(a - b) <= tol * max(1, abs(b))`. */
function assertClose(actual, expected, tol, label) {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} != ${expected} (tol ${tol})`,
  );
}

function loadDemoData() {
  const manifestPath = join(dataDir, 'manifest.json');
  assert.ok(
    existsSync(manifestPath),
    `静态演示数据缺失：${manifestPath}。先运行 python scripts/bake_demo_data.py。`,
  );
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return { manifest, fixtures: manifest.testFixtures };
}

test('the opening case and protected cases ship with the site', () => {
  const { manifest, fixtures } = loadDemoData();
  assert.equal(manifest.version, 2, 'manifest 版本不是 2');
  assert.ok(manifest.remoteBase, 'manifest 缺少 remoteBase');
  if (process.env.DEMO_DATA_DIR) {
    assert.match(manifest.remoteMirrorBase ?? '', /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[a-f0-9]{40}\/$/);
    assert.equal(manifest.remoteBase, manifest.remoteMirrorBase, 'Older bundles must also read GitHub first');
  }
  const cases = Object.entries(manifest.cases);
  assert.ok(cases.length > 0, 'manifest 里没有任何用例');
  const landing = manifest.defaultCase;
  const { predYear, leadTime } = initialCase();
  assert.equal(landing, `${predYear}-${leadTime}`, 'the opening case changed without updating the bake');
  assert.ok(cases.some(([caseId]) => caseId === landing), `默认用例 ${landing} 不在 manifest 里`);
  const bundled = new Set([landing, '2000-pre20', '2012-pre2', '2015-pre3', '2015-pre10', '2019-pre19']);
  const remote = new Set();
  const heavyPaths = entry => [
    entry.arrays.predict2, entry.arrays.real2, entry.arrays.pearsonR,
    entry.frames.index, entry.frames.bundle, entry.input,
  ];
  for (const [caseId, entry] of cases) {
    assert.ok(entry.full, `${caseId}: 不是完整层用例`);
    const paths = heavyPaths(entry);
    if (bundled.has(caseId)) {
      // 访客打开的第一页必须自带全套数据：数据集宿主不可达时它仍要完整渲染。
      for (const path of paths) {
        assert.ok(!path.startsWith(REMOTE_PREFIX), `${caseId}: ${path} 仍走外置层`);
        assert.ok(existsSync(join(dataDir, path)), `${caseId}: ${path} 不在仓库层`);
      }
    } else {
      for (const path of paths) {
        assert.ok(path.startsWith(REMOTE_PREFIX), `${caseId}: ${path} 没有走外置层`);
        remote.add(path.slice(REMOTE_PREFIX.length));
      }
    }
  }
  for (const caseId of bundled) assert.ok(manifest.cases[caseId], caseId);
  for (const path of Object.values(manifest.shared)) {
    assert.ok(!path.startsWith(REMOTE_PREFIX) && existsSync(join(dataDir, path)), path);
  }
  assert.deepEqual(Object.keys(manifest.remoteSha256).sort(), [...remote].sort());
  for (const hash of Object.values(manifest.remoteSha256)) assert.match(hash, /^[a-f0-9]{64}$/);
  assert.ok(fixtures?.parity && fixtures?.projection && fixtures?.arrays, '测试夹具不完整');
});

const pageOrigin = 'https://demo.example';
let fetchHarnessId = 0;

async function apiWithFetch(fetch) {
  globalThis.window = { fetch };
  try {
    const { resolveApi } = await import(`../src/staticMode.js?test=${fetchHarnessId++}`);
    return path => resolveApi(new URL(path, pageOrigin));
  } finally {
    delete globalThis.window;
  }
}

test('the opening case and reported cases rebuild rainfall and CIO without an external host', async () => {
  const { manifest } = loadDemoData();
  const opened = new Set();
  const api = await apiWithFetch(input => {
    const { origin, pathname } = new URL(input, pageOrigin);
    opened.add(origin);
    assert.equal(origin, pageOrigin);
    return Promise.resolve(new Response(readFileSync(join(dataDir, pathname.slice(DATA_ROOT.length)))));
  });
  for (const caseId of [manifest.defaultCase, '2012-pre2', '2015-pre3', '2015-pre10', '2019-pre19']) {
    const [year, lead] = caseId.split('-');
    const entry = manifest.cases[caseId];
    const [series, rainfall, projection] = await Promise.all([
      api(`/api/grid?year=${year}&lead=${lead}&i=21&j=53`),
      api(`/api/dataset/${year}/${lead.slice(3)}/${entry.fold}/preview?time_index=88`),
      api(`/api/chain/jobs/${entry.jobId}/projection-preview?time_index=88`),
    ]).then(responses => Promise.all(responses.map(response => response.json())));
    assert.equal(series.pred.length, entry.steps, caseId);
    const { dates } = JSON.parse(loadBytes(entry.files.datasetFocus));
    assert.equal(series.dates.length, series.pred.length, caseId);
    assert.deepEqual(series.dates, dates, caseId);
    assert.equal(rainfall.data.length, entry.rows, caseId);
    assert.equal(projection.stages.length, 3, caseId);
  }
  assert.deepEqual([...opened], [pageOrigin]);
});

test('the pinned public mirror serves a complete external case and the alternate API serves identical bytes', {
  skip: process.env.VERIFY_DEMO_MIRROR !== '1',
}, async () => {
  const { manifest } = loadDemoData();
  const entry = manifest.cases['2018-pre6'];
  const paths = [...Object.values(entry.arrays), ...Object.values(entry.frames), entry.input];
  const sources = paths.map(path => {
    assert.ok(path.startsWith(REMOTE_PREFIX), path);
    return {
      path,
      url: resolveAssetUrl({ remoteBase: manifest.remoteMirrorBase }, path, DATA_ROOT),
    };
  });
  const [owner, repo, revision] = new URL(manifest.remoteMirrorBase).pathname.split('/').slice(1);
  const prediction = entry.arrays.predict2;
  sources.push({
    path: prediction,
    url: `https://api.github.com/repos/${owner}/${repo}/contents/${prediction.slice(REMOTE_PREFIX.length)}?ref=${revision}`,
    accept: 'application/vnd.github.raw+json',
  });
  await Promise.all(sources.map(async ({ path, url, accept }) => {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(30_000),
      headers: { Origin: 'https://lvad0522.github.io', ...(accept ? { Accept: accept } : {}) },
    });
    assert.ok(response.ok, `${url}: HTTP ${response.status}`);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'),
      manifest.remoteSha256[path.slice(REMOTE_PREFIX.length)], path);
  }));
});

test('remote requests switch sources and reject mismatched mirror data', async () => {
  const { manifest, fixtures } = loadDemoData();
  manifest.remoteMirrorBase = 'https://raw.githubusercontent.com/lvad0522/CIO-RainCast/test/';
  const entry = manifest.cases[fixtures.case];
  const localAsset = pathname => pathname === `${DATA_ROOT}manifest.json`
    ? Response.json(manifest)
    : new Response(readFileSync(join(dataDir, pathname.slice(DATA_ROOT.length))));
  const blobs = new Map();
  entry.arrays = Object.fromEntries(Object.entries(fixtures.arrays).map(([key, path]) => {
    const blob = readFileSync(join(dataDir, path));
    blobs.set(path, blob);
    manifest.remoteSha256[path] = createHash('sha256').update(blob).digest('hex');
    return [key, `remote:${path}`];
  }));
  let allowOriginal = false;
  const attempted = [];
  const api = await apiWithFetch(async input => {
    const { origin, pathname } = new URL(input, pageOrigin);
    if (origin === pageOrigin) return localAsset(pathname);
    attempted.push(origin);
    if (origin === 'https://huggingface.co') {
      if (!allowOriginal) throw new TypeError('Failed to fetch');
      return new Response(blobs.get(pathname.slice(new URL(manifest.remoteFallbackBase).pathname.length)));
    }
    assert.equal(origin, 'https://raw.githubusercontent.com');
    const path = pathname.slice(new URL(manifest.remoteMirrorBase).pathname.length);
    return new Response(path === fixtures.arrays.real2 ? 'invalid bytes' : blobs.get(path));
  });
  const endpoint = `/api/grid?year=${entry.year}&lead=${fixtures.case.split('-')[1]}&i=0&j=0`;
  await assert.rejects(api(endpoint), /SHA-256 mismatch/);
  assert.equal(attempted[0], 'https://raw.githubusercontent.com');
  allowOriginal = true;
  const grid = await (await api(endpoint)).json();
  assert.equal(grid.real.length, entry.steps);
  assert.ok(attempted.includes('https://huggingface.co'));
  // A new page uses the verified copy on its first request.
  const fromMirror = await apiWithFetch(async input => {
    const { origin, pathname } = new URL(input, pageOrigin);
    if (origin === pageOrigin) return localAsset(pathname);
    assert.equal(origin, 'https://raw.githubusercontent.com');
    return new Response(blobs.get(pathname.slice(new URL(manifest.remoteMirrorBase).pathname.length)));
  });
  assert.deepEqual(await (await fromMirror(endpoint)).json(), grid);

  const revision = 'a'.repeat(40);
  manifest.remoteMirrorBase = `https://raw.githubusercontent.com/lvad0522/CIO-RainCast/${revision}/`;
  manifest.remoteBase = manifest.remoteMirrorBase;
  const failoverHosts = new Set();
  const fromContentsApi = await apiWithFetch(async (input, init) => {
    const url = new URL(input, pageOrigin);
    if (url.origin === pageOrigin) return localAsset(url.pathname);
    failoverHosts.add(url.hostname);
    if (url.origin !== 'https://api.github.com') throw new TypeError('Failed to fetch');
    assert.equal(url.searchParams.get('ref'), revision);
    assert.equal(init.headers.Accept, 'application/vnd.github.raw+json');
    assert.ok(url.pathname.startsWith('/repos/lvad0522/CIO-RainCast/contents/'));
    return new Response(blobs.get(url.pathname.slice('/repos/lvad0522/CIO-RainCast/contents/'.length)));
  });
  assert.deepEqual(await (await fromContentsApi(endpoint)).json(), grid);
  assert.deepEqual([...failoverHosts], ['raw.githubusercontent.com', 'api.github.com']);

  const lastResortHosts = new Set();
  const fromUpstream = await apiWithFetch(async input => {
    const url = new URL(input, pageOrigin);
    if (url.origin === pageOrigin) return localAsset(url.pathname);
    lastResortHosts.add(url.hostname);
    if (url.origin !== 'https://huggingface.co') throw new TypeError('Failed to fetch');
    return new Response(blobs.get(url.pathname.slice(new URL(manifest.remoteFallbackBase).pathname.length)));
  });
  assert.deepEqual(await (await fromUpstream(endpoint)).json(), grid);
  assert.deepEqual([...lastResortHosts], ['raw.githubusercontent.com', 'api.github.com', 'huggingface.co']);
});

test('browser rebuild reproduces the baked backend responses exactly', () => {
  const { manifest, fixtures } = loadDemoData();
  const parity = JSON.parse(loadBytes(fixtures.parity).toString('utf8'));
  const entry = manifest.cases[parity.case];
  assert.ok(entry?.full, `${parity.case} 必须是完整层用例`);
  // The arrays live on the external host, so the fixture ships its own copy.
  const arrays = {
    predict2: loadFloat32(fixtures.arrays.predict2),
    real2: loadFloat32(fixtures.arrays.real2),
    pearsonR: loadFloat32(fixtures.arrays.pearsonR),
    rows: fixtures.shape.rows,
    cols: fixtures.shape.cols,
    steps: fixtures.shape.steps,
  };
  for (const sample of parity.grid) {
    assert.deepStrictEqual(
      buildGridResponse(arrays, sample.i, sample.j),
      sample.response,
      `grid (${sample.i}, ${sample.j}) 与后端响应不一致`,
    );
  }
  for (const frame of parity.frames) {
    assert.deepStrictEqual(
      buildFieldFrame(arrays, frame.which, frame.timeIndex),
      frame.response,
      `${frame.which} frame t=${frame.timeIndex} 与后端响应不一致`,
    );
  }
});

test('browser projection rebuild reproduces the baked backend responses', () => {
  const { manifest, fixtures } = loadDemoData();
  const payload = JSON.parse(loadBytes(fixtures.projection).toString('utf8'));
  assert.equal(payload.case, fixtures.case, '投影夹具与数组夹具必须来自同一用例');

  const bundle = decodeFrameBundle(decodeBase64(payload.bundle_b64, 'bundle'));
  const pool = decodeInputPool(decodeBase64(payload.pool_b64, 'pool'));
  const weights = float64Payload(decodeBase64(payload.weights_b64, 'weights'));
  assert.equal(bundle.rows, payload.grid.rows);
  assert.equal(bundle.cols, payload.grid.cols);
  assert.equal(bundle.steps, payload.samples.length);
  assert.equal(weights.length, payload.grid.rows * payload.grid.cols);

  const { lat, lon } = manifest.projection;
  payload.samples.forEach((sample, position) => {
    // The fixture bundle holds only the sampled days, so the position inside
    // the shrunken index is what the shim passes in; the date check below is
    // what proves the day was picked correctly.
    const frame = buildProjectionFrame(payload.index, bundle, weights, pool, position, lat, lon);
    assert.equal(frame.date, sample.date, `第 ${position} 帧的日期对不上`);
    assert.equal(frame.totalSteps, payload.samples.length);
    assert.equal(frame.targetYear, payload.index.targetYear);
    assertClose(frame.projectedCio, sample.projectedCio, 1e-9, `${sample.date} projectedCio`);
    assertClose(frame.contributionSum, sample.contributionSum, 1e-9, `${sample.date} contributionSum`);
    for (const key of ['projectedCio', 'positiveSum', 'negativeSum', 'net', 'closureError']) {
      assertClose(
        frame.selectedContribution[key], sample.selectedContribution[key],
        1e-9, `${sample.date} selectedContribution.${key}`,
      );
    }
    for (const [key, index] of [['input', 0], ['processed', 1], ['contribution', 2]]) {
      const stage = frame.stages[index];
      assertClose(stage.scaleMax, sample.scaleMax[key], 1e-12, `${sample.date} stages.${key}.scaleMax`);
      assert.equal(stage.data.length, payload.grid.rows, `${sample.date} stages.${key} 行数`);
      assert.equal(stage.data[0].length, payload.grid.cols, `${sample.date} stages.${key} 列数`);
    }
    assertClose(
      frame.windowContribution.scaleMax, sample.averageAbsScaleMax, 1e-12,
      `${sample.date} windowContribution.scaleMax`,
    );
    // The window average is baked as float64 and passed through untouched.
    assert.equal(frame.windowContribution.averageAbs, payload.index.averageAbs);
    // Cell samples: float32 payloads carry ~7 significant digits, so compare
    // with the bake's own tolerance model; `input` is float32 on both sides.
    for (const cell of sample.cells) {
      const [row, col] = [cell.row, cell.col];
      assert.equal(frame.stages[0].data[row][col], cell.input, `${sample.date} input[${row}][${col}]`);
      assertClose(frame.stages[1].data[row][col], cell.processed, 1e-6, `${sample.date} processed[${row}][${col}]`);
      assertClose(frame.stages[2].data[row][col], cell.contribution, 1e-6, `${sample.date} contribution[${row}][${col}]`);
    }
  });
});
