import { useEffect, useMemo, useRef, useState } from 'react';
import Viewer, { type AnatomyState, type ViewMode } from './Viewer';
import ParamControl from './ParamControl';
import {
	bracketSnapshots,
	interpolateCurve,
	loadPdeManifest,
	loadPdeRun,
	type PdeRun,
	type RunInputs,
	type RunId,
} from './pdeLoader';
import { PDE_DISPLAY_MAX_UG_PER_ML, PDE_DISPLAY_MIN_UG_PER_ML } from './provider';

const anatomyNames = [
	'Vitreous', 'Sclera', 'Choroid', 'Retina', 'Macula', 'Fovea', 'Optic disc',
	'Optic nerve', 'Cornea', 'Iris', 'Lens', 'Ciliary body', 'Zonules',
	'Retinal vessels', 'Injection location', 'On-axis target proxy',
];

const initialAnatomy = (): AnatomyState => Object.fromEntries(
	anatomyNames.map((name) => [name, { visible: true, opacity: 1 }]),
) as AnatomyState;

const INPUT_INFO: Record<string, { label: string; unitKey: string }> = {
	a: { label: 'Axial semi-axis a', unitKey: 'a' },
	D: { label: 'Diffusion coefficient D', unitKey: 'D' },
	P_ant: { label: 'Anterior permeability P_ant', unitKey: 'P_ant' },
	P_post: { label: 'Posterior permeability P_post', unitKey: 'P_post' },
	rho: { label: 'Injection radius ρ', unitKey: 'rho' },
	q: { label: 'Injection axial position q', unitKey: 'q' },
};

const CURVE_WIDTH = 260;
const CURVE_HEIGHT = 90;
const INPUT_STEPS: Record<keyof RunInputs, number> = {
	a: 0.01,
	D: 0.0001,
	P_ant: 0.0001,
	P_post: 0.000001,
	rho: 0.005,
	q: 0.01,
};
const INITIAL_INPUTS: RunInputs = {
	a: 8.89,
	D: 9.2448,
	P_ant: 16.5024,
	P_post: 0.156384,
	rho: 0.25,
	q: 0,
};
const INPUT_RANGES: PdeRun['manifest']['study_input_ranges'] = {
	a: { lo: 8.16, hi: 10.7, scale: 'uniform' },
	D: { lo: 4.6224, hi: 13.8672, scale: 'log' },
	P_ant: { lo: 10.7136, hi: 33.8688, scale: 'log' },
	P_post: { lo: 0.108, hi: 0.210816, scale: 'log' },
	rho: { lo: 0.1, hi: 0.45, scale: 'uniform' },
	q: { lo: -0.4, hi: 0.4, scale: 'uniform' },
};

function displayNumber(value: number | null | undefined, digits = 3): string {
	return value === null || value === undefined || !Number.isFinite(value)
		? 'Unavailable'
		: value.toLocaleString(undefined, { maximumSignificantDigits: digits });
}

function buildCurvePaths(
	times: number[],
	values: (number | null)[],
	minValue: number,
	maxValue: number,
): string[] {
	const paths: string[] = [];
	const stride = Math.max(1, Math.ceil(times.length / 600));
	const logRange = Math.log(maxValue / minValue);
	let current: string[] = [];
	let lastIndex = -1;

	const flush = () => {
		if (current.length > 1) paths.push(current.join(' '));
		current = [];
	};

	for (let index = 0; index < times.length; index += stride) {
		const value = values[index];
		if (value === null || !Number.isFinite(value) || value <= 0) {
			flush();
			lastIndex = index;
			continue;
		}

		const x = ((times[index] - times[0]) / (times.at(-1)! - times[0])) * CURVE_WIDTH;
		const clamped = Math.max(minValue, Math.min(maxValue, value));
		const level = Math.log(clamped / minValue) / logRange;
		const y = CURVE_HEIGHT - 6 - level * (CURVE_HEIGHT - 12);
		if (lastIndex >= 0 && lastIndex !== index - stride) flush();
		current.push(`${x.toFixed(2)},${y.toFixed(2)}`);
		lastIndex = index;
	}
	flush();
	return paths;
}

function CurvePanel({
	title,
	times,
	values,
	currentTime,
	minValue,
	maxValue,
	unit,
}: {
	title: string;
	times: number[];
	values: (number | null)[];
	currentTime: number;
	minValue: number;
	maxValue: number;
	unit: string;
}) {
	const paths = useMemo(
		() => buildCurvePaths(times, values, minValue, maxValue),
		[times, values, minValue, maxValue],
	);
	const current = interpolateCurve(times, values, currentTime);
	const curveEnd = times.at(-1) ?? 0;
	const x = curveEnd > 0 ? (currentTime / curveEnd) * CURVE_WIDTH : 0;
	const clamped = current !== null && current > 0
		? Math.max(minValue, Math.min(maxValue, current))
		: minValue;
	const logLevel = Math.log(clamped / minValue) / Math.log(maxValue / minValue);
	const y = CURVE_HEIGHT - 6 - logLevel * (CURVE_HEIGHT - 12);

	return (
		<section className="panel curve-panel">
			<div className="curve-heading">
				<h2>{title}</h2>
				<strong>{current === null ? 'Unavailable' : `${displayNumber(current)} ${unit}`}</strong>
			</div>
			<svg viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`} role="img" aria-label={`${title} using the export curve time coordinates`}>
				<line x1="0" y1="6" x2={CURVE_WIDTH} y2="6" className="chart-grid" />
				<line x1="0" y1={CURVE_HEIGHT - 6} x2={CURVE_WIDTH} y2={CURVE_HEIGHT - 6} className="chart-axis" />
				{paths.map((points, index) => <polyline key={index} points={points} className="pde-chart-line" />)}
				{current !== null && current > 0 && <circle cx={x} cy={y} r="4" className="chart-current" />}
			</svg>
			<div className="chart-axis-labels"><span>{times[0]} d</span><span>{curveEnd} d</span></div>
			<small>Curve uses its own exported time coordinates; log display scale {minValue}–{maxValue} {unit}.</small>
		</section>
	);
}

function Metric({ label, value, unit = '' }: { label: string; value: string; unit?: string }) {
	return (
		<div className="metric-row">
			<span>{label}</span>
			<strong>{value}{value !== 'Unavailable' && unit ? ` ${unit}` : ''}</strong>
		</div>
	);
}

function RunMetrics({ run, time }: { run: PdeRun; time: number }) {
	const { metrics } = run.manifest;
	const target = interpolateCurve(run.curves.time_days, run.curves.target_proxy_ug_per_mL, time);
	const mass = interpolateCurve(run.curves.time_days, run.curves.mass_ug, time);
	const status = typeof metrics.status === 'string' ? metrics.status : 'Unavailable';
	const exposure = status === 'censored'
		? `Censored at ${displayNumber(typeof metrics.horizon === 'number' ? metrics.horizon : null)} d`
		: typeof metrics.T === 'number' ? displayNumber(metrics.T) : 'Unavailable';

	return (
		<section className="panel metrics-panel">
			<h2>Selected run results</h2>
			<Metric label="Current time" value={time.toFixed(3)} unit="days" />
			<Metric label="Current target-proxy concentration" value={displayNumber(target)} unit="µg/mL" />
			<Metric label="Current total drug mass" value={displayNumber(mass)} unit="µg" />
			<Metric label="Exposure duration T" value={exposure} unit={status === 'resolved' && typeof metrics.T === 'number' ? 'days' : ''} />
			<Metric label="Mass half-life" value={displayNumber(typeof metrics.t_half === 'number' ? metrics.t_half : null)} unit="days" />
			<Metric label="Run status" value={status} />
			<Metric
				label="Mass-balance diagnostic"
				value={typeof metrics.E_mass_max === 'number'
					? `${displayNumber(metrics.E_mass_max)} relative error${metrics.E_mass_max < 0.001 ? ' · pass' : ' · above tolerance'}`
					: 'Unavailable'}
			/>
			{typeof metrics.t_entry === 'number' && <Metric label="Target entry time" value={displayNumber(metrics.t_entry)} unit="days" />}
			{typeof metrics.t_exit === 'number' && <Metric label="Target exit time" value={displayNumber(metrics.t_exit)} unit="days" />}
		</section>
	);
}

export default function App() {
	const [selectedRun, setSelectedRun] = useState<string>('baseline');
	const [run, setRun] = useState<PdeRun | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [draftInputs, setDraftInputs] = useState<RunInputs>(INITIAL_INPUTS);
	const [pendingJob, setPendingJob] = useState<{
		jobId: string | null;
		inputs: RunInputs;
		status: 'submitting' | 'queued' | 'running' | 'completed' | 'failed';
		requestId: number;
	} | null>(null);
	const [jobError, setJobError] = useState<string | null>(null);
	const [eyeMode, setEyeMode] = useState<'half' | 'full'>('half');
	const [time, setTime] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [speed, setSpeed] = useState(0.25);
	const [viewMode, setViewMode] = useState<ViewMode>('slice');
	const [slicePositionMm, setSlicePositionMm] = useState(-1.5);
	const [cloudOpacity, setCloudOpacity] = useState(0.62);
	const [anatomyOpacity, setAnatomyOpacity] = useState(0.78);
	const [contours, setContours] = useState(false);
	const [showDomain, setShowDomain] = useState(true);
	const [quality, setQuality] = useState<'Low' | 'Medium' | 'High'>('Medium');
	const [anatomy, setAnatomy] = useState<AnatomyState>(initialAnatomy);
	const [anatomyOpen, setAnatomyOpen] = useState(true);
	const [resetViewKey, setResetViewKey] = useState(0);
	const [retryToken, setRetryToken] = useState(0);
	const timeRef = useRef(time);
	const resultRequestRef = useRef(0);
	const finalTime = run?.manifest.snapshot_times_days.at(-1) ?? 0;
	const includesSlice = viewMode !== 'cloud';
	const includesCloud = viewMode !== 'slice';

	useEffect(() => {
		if (selectedRun === 'custom' || selectedRun === 'pending') return;
		const controller = new AbortController();
		const requestId = ++resultRequestRef.current;
		setLoading(true);
		setLoadError(null);
		loadPdeRun(selectedRun as RunId, controller.signal).then((loadedRun) => {
			if (controller.signal.aborted || requestId !== resultRequestRef.current) return;
			setRun(loadedRun);
			setDraftInputs(loadedRun.manifest.inputs);
			setTime(0);
			timeRef.current = 0;
			setPlaying(false);
			setSlicePositionMm(Math.max(loadedRun.manifest.display_grid.z_mm[0], -1.5));
			setLoading(false);
		}).catch((error: unknown) => {
			if (controller.signal.aborted || requestId !== resultRequestRef.current) return;
			setLoading(false);
			setLoadError(error instanceof Error ? error.message : String(error));
		});
		return () => controller.abort();
	}, [selectedRun, retryToken]);

	useEffect(() => {
		timeRef.current = time;
	}, [time]);

	useEffect(() => {
		if (!playing || !run) return;
		let frame = 0;
		let previous = performance.now();
		const tick = (now: number) => {
			const deltaSeconds = Math.min((now - previous) / 1000, 0.1);
			previous = now;
			const nextTime = Math.min(finalTime, timeRef.current + deltaSeconds * speed);
			timeRef.current = nextTime;
			setTime(nextTime);
			if (nextTime >= finalTime) {
				setPlaying(false);
				return;
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [playing, run, speed, finalTime]);

	const changeTime = (nextTime: number) => {
		const bounded = Math.max(0, Math.min(finalTime, nextTime));
		timeRef.current = bounded;
		setTime(bounded);
	};
	const updateAnatomy = (name: string, patch: Partial<{ visible: boolean; opacity: number }>) => {
		setAnatomy((current) => ({ ...current, [name]: { ...current[name], ...patch } }));
	};
	const restoreAnatomy = () => setAnatomy(initialAnatomy());
	const hideAnatomy = () => setAnatomy(Object.fromEntries(
		anatomyNames.map((name) => [name, { visible: false, opacity: 1 }]),
	) as AnatomyState);
	const restart = () => {
		setPlaying(false);
		changeTime(0);
	};
	const resetAll = () => {
		setPlaying(false);
		changeTime(0);
		setViewMode('slice');
		setSlicePositionMm(-1.5);
		setCloudOpacity(0.62);
		setAnatomyOpacity(0.78);
		setContours(false);
		setShowDomain(true);
		setSpeed(0.25);
		restoreAnatomy();
	};
	const selectRun = (next: string) => {
		if (next === selectedRun) return;
		resultRequestRef.current += 1;
		setSelectedRun(next);
	};
	const updateDraftInput = (key: keyof RunInputs, value: number) => {
		if (!Number.isFinite(value)) return;
		const range = run?.manifest.study_input_ranges[key] ?? INPUT_RANGES[key];
		setDraftInputs((current) => ({
			...current,
			[key]: Math.max(range.lo, Math.min(range.hi, value)),
		}));
	};
	const runSimulation = async () => {
		const requestId = ++resultRequestRef.current;
		const submittedInputs = { ...draftInputs };
		const previousSelection = selectedRun === 'pending'
			? (run?.id === 'baseline' || run?.id === 'case_0' ? run.id : 'custom')
			: selectedRun;
		setJobError(null);
		setPendingJob({ jobId: null, inputs: submittedInputs, status: 'submitting', requestId });
		setSelectedRun('pending');

		try {
			const submission = await fetch('/api/simulations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(submittedInputs),
			});
			const submitted = await submission.json() as { job_id?: string; detail?: string };
			if (!submission.ok || !submitted.job_id) throw new Error(submitted.detail ?? `Submission failed (${submission.status})`);
			const jobId = submitted.job_id;
			setPendingJob((current) => current?.requestId === requestId
				? { ...current, jobId, status: 'queued' }
				: current);

			while (true) {
				await new Promise((resolve) => window.setTimeout(resolve, 900));
				const response = await fetch(`/api/simulations/${encodeURIComponent(jobId)}`);
				const status = await response.json() as {
					status?: 'queued' | 'running' | 'completed' | 'failed';
					manifest_url?: string;
					error?: string;
					detail?: string;
				};
				if (!response.ok) throw new Error(status.detail ?? `Job status failed (${response.status})`);
				if (status.status === 'failed') throw new Error(status.error ?? 'Solver job failed');
				if (status.status === 'completed') {
					if (!status.manifest_url) throw new Error('Completed job did not provide a manifest URL');
					if (requestId === resultRequestRef.current) {
						const loadedRun = await loadPdeManifest(status.manifest_url, `api:${jobId}`, new AbortController().signal);
						if (requestId === resultRequestRef.current) {
							setRun(loadedRun);
							setSelectedRun('custom');
							setTime(0);
							timeRef.current = 0;
							setPlaying(false);
							setLoading(false);
							setLoadError(null);
							setSlicePositionMm((position) => Math.max(
								loadedRun.manifest.display_grid.z_mm[0],
								Math.min(loadedRun.manifest.display_grid.z_mm.at(-1)!, position),
							));
						}
					}
					setPendingJob((current) => current?.requestId === requestId
						? { ...current, jobId, status: 'completed' }
						: current);
					return;
				}
				if (status.status !== 'queued' && status.status !== 'running') throw new Error('Solver returned an unknown job status');
				setPendingJob((current) => current?.requestId === requestId
					? { ...current, jobId, status: status.status! }
					: current);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			setPendingJob((current) => current?.requestId === requestId
				? { ...current, status: 'failed' }
				: current);
			if (requestId === resultRequestRef.current) {
				setSelectedRun(previousSelection);
				setJobError(message);
			}
		}
	};
	const inputs = run?.manifest.inputs;
	const units = run?.manifest.parameter_units;
	const curveEnd = run?.curves.time_days.at(-1) ?? 0;
	const timelineMarkX = run && curveEnd > 0 ? (time / curveEnd) * CURVE_WIDTH : 0;

	return (
		<main>
			<header>
				<div className="brand">
					<b>Eye Drug Diffusion Lab</b>
					<span className="preview">Finite-element diffusion · axisymmetric spatial field</span>
				</div>
				<div className="mode-toggle" aria-label="Anatomy view">
					<button className={eyeMode === 'half' ? 'active' : ''} onClick={() => setEyeMode('half')}>Half eye</button>
					<button className={eyeMode === 'full' ? 'active' : ''} onClick={() => setEyeMode('full')}>Full eye</button>
				</div>
			</header>

			<section className="layout">
				<aside className="left">
					<section className="panel">
						<h2>PDE result</h2>
						<label className="field-label" htmlFor="run-select">Loaded result</label>
						<select id="run-select" value={selectedRun} onChange={(event) => selectRun(event.target.value)}>
							<option value="baseline">Baseline export</option>
							<option value="case_0">Dataset case 0</option>
							{selectedRun === 'custom' && <option value="custom">New simulation result</option>}
							{selectedRun === 'pending' && <option value="pending">New simulation pending</option>}
						</select>
						<div className={`run-state ${loading && !run ? 'is-loading' : loadError || jobError ? 'is-error' : ''}`}>
							{loading && !run ? 'Loading manifest and binary arrays…' : loadError ? 'Selected export failed; previous result remains displayed' : `Displayed run: ${run?.id ?? 'none'} · ${run?.manifest.metrics.status ?? 'loading'}`}
						</div>
						{loading && run && <small>Loading selected export; the current result remains visible.</small>}
						{loadError && <><small>{loadError}</small><button className="retry-button" onClick={() => setRetryToken((value) => value + 1)}>Retry load</button></>}
						{pendingJob && <div className={`job-state ${pendingJob.status === 'failed' ? 'is-error' : ''}`}>
							<strong>New simulation: {pendingJob.status}</strong>
							{pendingJob.jobId && <small>Job {pendingJob.jobId}</small>}
							{(pendingJob.status === 'submitting' || pendingJob.status === 'queued' || pendingJob.status === 'running') && run && <small>Showing previous run — new simulation pending.</small>}
							{jobError && <small>{jobError}</small>}
						</div>}
					</section>


					{run && inputs && units && <details className="panel">
						<summary>Inputs belonging to displayed result</summary>
						{Object.entries(INPUT_INFO).map(([key, info]) => <div className="input-readonly" key={key}>
							<span>{info.label}</span>
							<strong>{displayNumber(inputs[key as keyof RunInputs], 7)} {units[info.unitKey]}</strong>
						</div>)}
					</details>}
					<details open className="panel">
						<summary>Simulation inputs</summary>
						{Object.entries(INPUT_INFO).map(([rawKey, info]) => {
							const key = rawKey as keyof RunInputs;
							const range = run?.manifest.study_input_ranges[key] ?? INPUT_RANGES[key];
							return <ParamControl
								key={key}
								label={`${info.label} (${run?.manifest.parameter_units[key] ?? ''})`}
								value={draftInputs[key]}
								min={range.lo}
								max={range.hi}
								step={INPUT_STEPS[key]}
								onChange={(value) => updateDraftInput(key, value)}
								display={`${displayNumber(draftInputs[key], 7)} ${run?.manifest.parameter_units[key] ?? ''}`}
							/>;
						})}
						<button className="run-button" onClick={() => void runSimulation()}>Run simulation</button>
						{pendingJob && <details className="submitted-inputs">
							<summary>Inputs submitted with latest job</summary>
							{Object.entries(pendingJob.inputs).map(([key, value]) => <div className="input-readonly" key={key}>
								<span>{INPUT_INFO[key].label}</span><strong>{displayNumber(value, 7)} {run?.manifest.parameter_units[key]}</strong>
							</div>)}
						</details>}
					</details>

					{run && (
						<details className="panel">
							<summary>Solver geometry</summary>
							<div className="input-readonly"><span>Full spheroid</span><strong>a={run.manifest.geometry.a_mm} mm, b={run.manifest.geometry.b_mm} mm</strong></div>
							<div className="input-readonly"><span>Outer reflecting lens proxy</span><strong>Included by solver</strong></div>
							<small>The computational domain does not subtract the anatomical lens. The GLB is illustrative and may not exactly match the solver spheroid. Half-eye mode clips display only.</small>
							<small>The on-axis target proxy is distinct from the off-axis anatomical macula.</small>
						</details>
					)}
				</aside>

				<section className="viewport">
					{run && (
						<Viewer
							mode={eyeMode}
							run={run}
							time={time}
							anatomy={anatomy}
							viewMode={viewMode}
							slicePositionMm={slicePositionMm}
							cloudOpacity={cloudOpacity}
							anatomyOpacity={anatomyOpacity}
							contours={contours}
							showDomain={showDomain}
							resetViewKey={resetViewKey}
						/>
					)}
					{!run && (loading || loadError) && (
						<div className={`load-overlay ${loadError ? 'is-error' : ''}`}>
							<strong>{loading ? 'Loading PDE spatial export' : 'PDE export unavailable'}</strong>
							<span>{loading ? 'Validating manifest, dimensions, hashes, curves, and geometry…' : 'No procedural field is shown as a fallback.'}</span>
						</div>
					)}
					{run && <>
						{pendingJob && (pendingJob.status === 'submitting' || pendingJob.status === 'queued' || pendingJob.status === 'running') && (
							<div className="pending-run-banner">Showing previous run — new simulation pending.</div>
						)}
						<button className="reset-view" onClick={() => setResetViewKey((key) => key + 1)}>Reset view</button>
						<div className="legend">
							<span className="gradient" />
							<div className="legend-content">
								<strong>Log concentration (µg/mL)</strong>
								<div className="legend-ticks"><span>25k</span><span>100</span><span>1</span><span>0.01</span><span>10⁻⁴</span><span>10⁻⁵</span></div>
								<div className="legend-keys"><span><i className="negative-swatch" />Negative values display-clamped to zero; source data unchanged.</span></div>
							</div>
						</div>
					</>}
				</section>

				<aside className="right">
					{run && (
						<>
							<details open className="panel">
								<summary>Appearance</summary>
								<span className="field-label">Display</span>
								<div className="seg display-modes">
									{(['slice', 'cloud', 'both'] as const).map((view) => (
										<button key={view} className={viewMode === view ? 'active' : ''} onClick={() => setViewMode(view)}>
											{view === 'slice' ? 'Slice' : view === 'cloud' ? 'Cloud' : 'Both'}
										</button>
									))}
								</div>
								{includesSlice && <ParamControl label="Slice position z" value={slicePositionMm} min={run.manifest.display_grid.z_mm[0]} max={eyeMode === 'half' ? 0 : run.manifest.display_grid.z_mm.at(-1)!} step={0.05} onChange={setSlicePositionMm} display={`${slicePositionMm.toFixed(2)} mm`} />}
								{includesSlice && <label className="toggle"><input type="checkbox" checked={contours} onChange={(event) => setContours(event.target.checked)} />Concentration contours</label>}
								{includesCloud && <ParamControl label="Cloud opacity" value={cloudOpacity} min={0.05} max={1} step={0.01} onChange={setCloudOpacity} display={`${Math.round(cloudOpacity * 100)}%`} />}
								<ParamControl label="Anatomy opacity" value={anatomyOpacity} min={0.1} max={1} step={0.01} onChange={setAnatomyOpacity} display={`${Math.round(anatomyOpacity * 100)}%`} />
								<label className="toggle"><input type="checkbox" checked={showDomain} onChange={(event) => setShowDomain(event.target.checked)} />Solver spheroid outline</label>
								<span className="field-label">Rendering quality</span>
								<div className="seg display-modes">{(['Low', 'Medium', 'High'] as const).map((level) => <button key={level} className={quality === level ? 'active' : ''} onClick={() => setQuality(level)}>{level}</button>)}</div>
								<small>Half-eye clipping affects visualization only; concentration and mass use the full solver domain.</small>
							</details>

							<RunMetrics run={run} time={time} />
							<CurvePanel title="Target-proxy concentration" times={run.curves.time_days} values={run.curves.target_proxy_ug_per_mL} currentTime={time} minValue={1e-8} maxValue={1e5} unit="µg/mL" />
							<CurvePanel title="Total drug mass" times={run.curves.time_days} values={run.curves.mass_ug} currentTime={time} minValue={1e-4} maxValue={500} unit="µg" />

							<details open={anatomyOpen} onToggle={(event) => setAnatomyOpen(event.currentTarget.open)} className="panel">
								<summary>Anatomy & overlays</summary>
								<div className="anatomy-actions"><button onClick={restoreAnatomy}>Restore</button><button onClick={hideAnatomy}>Hide all</button></div>
								{anatomyNames.map((name) => <div className="anatomy-row" key={name}>
									<label><input type="checkbox" checked={anatomy[name].visible} onChange={(event) => updateAnatomy(name, { visible: event.target.checked })} />{name}</label>
									<input aria-label={`${name} opacity`} type="range" min="0" max="1" step="0.05" value={anatomy[name].opacity} onChange={(event) => updateAnatomy(name, { opacity: Number(event.target.value) })} />
								</div>)}
								<small>The ring is the angularly averaged source of this axisymmetric run. The on-axis target proxy is not the anatomical macula.</small>
							</details>
						</>
					)}
				</aside>
			</section>

			<footer>
				<button className="play" disabled={!run} onClick={() => setPlaying((current) => !current)}>{playing ? 'Pause' : 'Play'}</button>
				<button disabled={!run} onClick={restart}>Restart</button>
				<input aria-label="PDE time" className="timeline" type="range" min={0} max={finalTime} step={0.001} value={time} disabled={!run} onChange={(event) => changeTime(Number(event.target.value))} />
				<strong>{time.toFixed(2)} days / {finalTime.toFixed(2)} days</strong>
				<label className="speed-control">Speed<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value={0.1}>0.1×</option><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={1}>1×</option></select></label>
				<button disabled={!run} onClick={resetAll}>Reset view controls</button>
			</footer>
		</main>
	);
}