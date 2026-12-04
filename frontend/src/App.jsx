import { useState, useCallback, useEffect, useRef } from 'react';
// Upload workflow disabled by request; preserved for future restoration.
// import AppUpload from './AppUpload';
import ParamPanel from './components/ParamPanel';
import SkillMap from './components/SkillMap';
import TimeSeriesChart from './components/TimeSeriesChart';
// import ModelCompareChart from './components/ModelCompareChart';
import DatasetEvaluation from './components/DatasetEvaluation';
import AnnualModelComparison from './components/AnnualModelComparison';
import RegionalModelComparison from './components/RegionalModelComparison';
import CioProjectionResult from './components/CioProjectionResult';
import NormalizationPanel from './components/NormalizationPanel';
import { isStaticMode, staticCaseInfo } from './staticMode';
import { initialCase, initialComparisonRegion } from './utils/caseSelection';
import './App.css';

const API_BASE = import.meta.env.VITE_DATA_API_BASE || import.meta.env.VITE_API_BASE || '';
const defaults = initialCase(window.location.search);
// 2026-10-15 按 PM 要求：初始「Selected grid · rainfall time series」取 113.25°E, 25.25°N（行 21 / 列 53）。
const DEFAULT_GRID = { i: 21, j: 53 };
const EAST_ASIA_BOUNDS = { i0: 0, i1: 80, j0: 0, j1: 100 };
// 2026-10-15 按 PM 要求：区域时序卡沿用与 reference EOF1 卡同款的开关，暂时隐藏；恢复时置 true。
const SHOW_REGIONAL_MODEL_COMPARISON = false;

async function read(path, signal) {
  const response = await fetch(`${API_BASE}${path}`, { signal });
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : `Unable to load results (${response.status}).`);
  return payload;
}

export default function App() {
  const [params, setParams] = useState(defaults);
  const [running, setRunning] = useState(true);
  const [results, setResults] = useState(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const [selectedFold, setSelectedFold] = useState(null);
  const [comparisonRegion, setComparisonRegion] = useState(() => initialComparisonRegion(window.location.search));
  const [grid, setGrid] = useState(DEFAULT_GRID);
  const [rainRegion, setRainRegion] = useState('focus');
  const [customBounds, setCustomBounds] = useState(null);
  const [rainTimeIndex, setRainTimeIndex] = useState(0);
  const [gridLoading, setGridLoading] = useState(false);
  // 静态演示站：当前组合是否带逐日场与格点序列（普通构建恒为 null，不参与判断）。
  const [caseInfo, setCaseInfo] = useState(null);
  const requests = useRef(null);
  const gridRequests = useRef(null);

  const load = useCallback(async (selection, point) => {
    requests.current?.abort();
    gridRequests.current?.abort();
    const controller = new AbortController();
    requests.current = controller;
    setRunning(true);
    setGridLoading(false);
    setError(null);
    setResults(null);
    setJob(null);
    setCaseInfo(null);
    const query = new URLSearchParams({ year: selection.predYear, lead: selection.leadTime });
    // Load the selected cell explicitly; /api/run's legacy series belongs to another cell.
    const gridQuery = new URLSearchParams({
      i: point.i, j: point.j, region: 'eastasia',
      year: selection.predYear, lead: selection.leadTime,
    });
    const settled = await Promise.allSettled([
      read(`/api/run?${query}&region=eastasia`, controller.signal),
      read(`/api/default-cio?${query}`, controller.signal),
      staticCaseInfo(selection.predYear, selection.leadTime),
      read(`/api/grid?${gridQuery}`, controller.signal),
    ]);
    if (controller.signal.aborted) return;
    const [rain, cio, info, gridSeries] = settled;
    if (info.status === 'fulfilled') setCaseInfo(info.value);
    if (rain.status === 'fulfilled') {
      setResults({
        ...rain.value,
        year: selection.predYear,
        lead: selection.leadTime,
        timeSeries: gridSeries.status === 'fulfilled' ? gridSeries.value : null,
      });
      setSelectedFold(rain.value.table?.[0]?.experiment);
    }
    if (cio.status === 'fulfilled') setJob(cio.value);
    const failures = settled.filter(item => item.status === 'rejected').map(item => item.reason.message);
    if (failures.length) setError(failures.join(' '));
    setRunning(false);
  }, []);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => { if (mounted) load(defaults, DEFAULT_GRID); });
    return () => { mounted = false; requests.current?.abort(); gridRequests.current?.abort(); };
  }, [load]);

  const handleGridClick = useCallback(async (i, j) => {
    if (!results) return;
    gridRequests.current?.abort();
    const controller = new AbortController();
    gridRequests.current = controller;
    setGrid({ i, j });
    setGridLoading(true);
    setError(null);
    setResults(previous => ({ ...previous, timeSeries: null }));
    try {
      const query = new URLSearchParams({ i, j, region: 'eastasia', year: results.year, lead: results.lead });
      const series = await read(`/api/grid?${query}`, controller.signal);
      if (!controller.signal.aborted) {
        setResults(previous => previous?.year === results.year && previous?.lead === results.lead
          ? { ...previous, timeSeries: series } : previous);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.message);
    } finally {
      if (!controller.signal.aborted) setGridLoading(false);
    }
  }, [results]);

  // 模型名跟随后端 /api/run 的 "model" 字段（后端 DATA_FAMILY：默认 ASTGRN，LSTM 站为 LSTM）。
  // 不写死：写死就会把 LSTM 站的数据标成 ASTGRN——正是"旧数值改标签充当 ASTGRN"要防的错。
  // 回落只能是 'LSTM'：没有 model 字段的后端 = 2026-10-12 换树之前起的旧代码，旧代码只有
  // LSTM 树；回落到 'ASTGRN' 才会把旧数据标错名（8001 上现挂的旧后端即此情形）。
  const modelName = results?.model || 'LSTM';
  // 静态演示站：数据集里每个组合都带逐日场/格点序列；只有烘焙时没写完整层的
  // 数据集才会把 caseInfo.full 置为 false。普通构建 caseInfo 为 null → 全放开。
  const dailyAvailable = !caseInfo || caseInfo.full;
  const selectedBounds = rainRegion === 'custom' ? customBounds
    : rainRegion === 'eastasia' ? EAST_ASIA_BOUNDS : null;
  const selectBounds = bounds => {
    setCustomBounds(bounds);
    setRainRegion(bounds ? 'custom' : 'focus');
  };
  const selectionAvailable = isStaticMode() && dailyAvailable;
  const rainfallSelection = selectionAvailable ? {
    point: grid, bounds: selectedBounds, region: rainRegion, customBounds,
    onPoint: handleGridClick, onBounds: selectBounds, onRegion: setRainRegion,
  } : null;

  return <div className="app" lang="en">
    <aside className="sidebar">
      <div className="logo">
        <h1>CIO-RainCast</h1>
        <p>East Asian Summer Monsoon Intraseasonal Rainfall Prediction</p>
      </div>
      <div className="panel-section">
        <h3 className="section-title">Data source</h3>
        <span className="default-source">System CIO dataset <i>✓</i></span>
      </div>
      <ParamPanel params={params} onChange={(key, value) => setParams(previous => ({ ...previous, [key]: value }))} disabled={running} />
      <div className="panel-section">
        <button className="run-btn" onClick={() => load(params, grid)} disabled={running}>
          {running ? 'Loading results…' : 'Explore results'}
        </button>
      </div>
      <nav className="section-nav" aria-label="Results sections">
        <a href="#cio-projection">01 / CIO & U850</a>
        <a href="#model-input">02 / Model input</a>
        <a href="#rainfall">03 / Rainfall prediction</a>
      </nav>
      <div className="sidebar-footer">
        <p>Based on Zhou et al. (2024), GRL</p>
        {/* 2026-10-15 按 PM 要求隐藏重播入口；恢复时删除本注释与下行注释符即可。 */}
        {/* <button className="intro-replay" onClick={() => window.dispatchEvent(new Event('cio-rain:replay-intro'))}>Replay intro</button> */}
      </div>
    </aside>
    <main className="main-content" aria-busy={running}>
      {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={() => setError(null)} className="error-close" aria-label="Dismiss error">×</button></div>}
      {running && <div className="empty-state" role="status"><h2>Loading your forecast</h2><p>Opening locally prepared results…</p></div>}
      {job && <>
        <section id="cio-projection" className="chain-stage-group">
          <h2 className="chain-stage-heading">01 / CIO & Indian Ocean U850</h2>
          <CioProjectionResult key={job.jobId} job={job} apiBase={API_BASE} />
        </section>
        <section id="model-input" className="chain-stage-group">
          <h2 className="chain-stage-heading">02 / {modelName} input</h2>
          <NormalizationPanel key={job.jobId} job={job} apiBase={API_BASE} model={modelName} />
        </section>
      </>}
      {results && <section id="rainfall" className="chain-stage-group">
        <h2 className="chain-stage-heading">03 / East Asian rainfall · {results.year} · lead time = {results.lead.replace(/^pre/, '')}</h2>
        <div className="result-row overview-row">
          <div className="result-col"><SkillMap key={`${results.year}-${results.lead}`}
            data={results.skillMap} region="eastasia" selectedPoint={grid} selectedBounds={selectedBounds}
            onGridClick={dailyAvailable ? handleGridClick : undefined}
            onRegionSelect={selectionAvailable ? selectBounds : undefined} /></div>
          <div className="result-col">
            {/* <ModelCompareChart data={results.s2s} /> */}
            <AnnualModelComparison year={results.year} lead={results.lead} apiBase={API_BASE}
              selectedRegion={comparisonRegion} onRegionChange={setComparisonRegion}
              onYearSelect={year => setParams(previous => ({ ...previous, predYear: year }))} />
          </div>
        </div>
        {results.timeSeries
          ? <TimeSeriesChart data={results.timeSeries} gridLabel={`${(100 + grid.j * .25).toFixed(2)}°E, ${(20 + grid.i * .25).toFixed(2)}°N`} />
          : <p className="static-demo-note" role="status">{gridLoading
            ? 'Loading the selected grid time series…'
            : 'The selected grid series could not be loaded. Retry the case or select another cell.'}</p>}
        {SHOW_REGIONAL_MODEL_COMPARISON && <RegionalModelComparison year={results.year} lead={results.lead} apiBase={API_BASE}
          selectedRegion={comparisonRegion} onRegionChange={setComparisonRegion} />}
        {!dailyAvailable && <p className="static-demo-note" role="status">
          Day-by-day fields and grid-point time series are missing from this static demo dataset, so clicking the skill map is disabled here.
        </p>}
        {dailyAvailable
          ? <DatasetEvaluation key={`${results.year}-${results.lead}-${selectedFold}`} year={results.year}
            lead={results.lead} fold={selectedFold} timeIndex={rainTimeIndex} onTimeIndexChange={setRainTimeIndex}
            rainfallSelection={rainfallSelection} />
          : <p className="static-demo-note" role="status">
            The evaluation panel (daily prediction / observation / error fields and downloads) is missing from this static demo dataset.
          </p>}
      </section>}
    </main>
  </div>;
}
