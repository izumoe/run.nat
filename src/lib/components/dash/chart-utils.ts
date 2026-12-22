export interface NiceScale {
	min: number;
	max: number;
	step: number;
	ticks: number[];
}

function niceStep(rawStep: number): number {
	if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
	const exp = Math.floor(Math.log10(rawStep));
	const mag = 10 ** exp;
	const frac = rawStep / mag;
	let nice: number;
	if (frac <= 1.2) nice = 1;
	else if (frac <= 2.2) nice = 2;
	else if (frac <= 3.2) nice = 2.5;
	else if (frac <= 7) nice = 5;
	else nice = 10;
	return nice * mag;
}

/**
 * Computes rounded 1 / 2 / 2.5 / 5 × 10^n axis bounds and tick values.
 * Anchors `min` at 0 when `minVal === 0` (useful for bar charts).
 */
export function niceScale(minVal: number, maxVal: number, targetTicks = 4): NiceScale {
	const count = Math.max(2, Math.round(targetTicks));
	let lo = Number.isFinite(minVal) ? minVal : 0;
	let hi = Number.isFinite(maxVal) ? maxVal : 1;
	if (lo > hi) [lo, hi] = [hi, lo];

	const anchorZero = lo === 0;
	if (lo === hi) {
		const pad = Math.max(1, Math.abs(lo) * 0.1);
		lo = anchorZero ? 0 : lo - pad;
		hi = hi + pad;
	}

	const rawStep = (hi - lo) / count;
	const step = niceStep(rawStep);
	const niceMin = anchorZero ? 0 : Math.floor(lo / step) * step;
	const niceMax = Math.ceil(hi / step) * step;

	const decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(step)) + 2));
	const round = (n: number) => {
		const v = Number(n.toFixed(decimals));
		return Object.is(v, -0) ? 0 : v;
	};

	const ticks: number[] = [];
	const maxSteps = Math.max(2, Math.round((niceMax - niceMin) / step));
	for (let i = 0; i <= maxSteps; i++) {
		ticks.push(round(niceMin + i * step));
	}

	return {
		min: round(niceMin),
		max: ticks[ticks.length - 1] ?? round(niceMax),
		step: round(step),
		ticks
	};
}

/**
 * Fritsch–Carlson monotone cubic Hermite interpolation emitting SVG path commands.
 * Preserves monotonicity so trend curves never overshoot local extrema.
 */
export function monotonePath(pts: Array<[number, number]>): string {
	const n = pts.length;
	if (n === 0) return '';
	if (n === 1) return `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
	if (n === 2) {
		return `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)} L${pts[1][0].toFixed(1)},${pts[1][1].toFixed(1)}`;
	}

	const dx: number[] = [];
	const dy: number[] = [];
	const secant: number[] = [];
	for (let i = 0; i < n - 1; i++) {
		const h = pts[i + 1][0] - pts[i][0];
		const d = pts[i + 1][1] - pts[i][1];
		dx.push(h);
		dy.push(d);
		secant.push(h === 0 ? 0 : d / h);
	}

	const tangents: number[] = new Array(n).fill(0);
	tangents[0] = secant[0];
	tangents[n - 1] = secant[n - 2];
	for (let i = 1; i < n - 1; i++) {
		if (secant[i - 1] * secant[i] <= 0) {
			tangents[i] = 0;
		} else {
			tangents[i] = (secant[i - 1] + secant[i]) / 2;
		}
	}

	for (let i = 0; i < n - 1; i++) {
		if (secant[i] === 0) {
			tangents[i] = 0;
			tangents[i + 1] = 0;
			continue;
		}
		const a = tangents[i] / secant[i];
		const b = tangents[i + 1] / secant[i];
		const sumSq = a * a + b * b;
		if (sumSq > 9) {
			const t = 3 / Math.sqrt(sumSq);
			tangents[i] = t * a * secant[i];
			tangents[i + 1] = t * b * secant[i];
		}
	}

	let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
	for (let i = 0; i < n - 1; i++) {
		const h = dx[i];
		const cp1x = pts[i][0] + h / 3;
		const cp1y = pts[i][1] + (tangents[i] * h) / 3;
		const cp2x = pts[i + 1][0] - h / 3;
		const cp2y = pts[i + 1][1] - (tangents[i + 1] * h) / 3;
		d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
	}
	return d;
}

/**
 * Closes a monotone cubic curve down to `baseY` for gradient area fills.
 */
export function monotoneAreaPath(pts: Array<[number, number]>, baseY: number): string {
	if (pts.length < 2) return '';
	const curve = monotonePath(pts);
	const lastX = pts[pts.length - 1][0].toFixed(1);
	const firstX = pts[0][0].toFixed(1);
	const by = baseY.toFixed(1);
	return `${curve} L${lastX},${by} L${firstX},${by} Z`;
}

/**
 * SVG path for a vertical bar with rounded top corners and a flat bottom edge flush on the baseline.
 */
export function topRoundedBarPath(x: number, y: number, w: number, h: number, radius = 3): string {
	if (w <= 0 || h <= 0) return '';
	const r = Math.max(0, Math.min(radius, w / 2, h));
	const x1 = x.toFixed(1);
	const x2 = (x + w).toFixed(1);
	const yTop = y.toFixed(1);
	const yBot = (y + h).toFixed(1);
	if (r === 0) {
		return `M${x1},${yBot} L${x1},${yTop} L${x2},${yTop} L${x2},${yBot} Z`;
	}
	const lx = (x + r).toFixed(1);
	const rx = (x + w - r).toFixed(1);
	const ty = (y + r).toFixed(1);
	return `M${x1},${yBot} L${x1},${ty} Q${x1},${yTop} ${lx},${yTop} L${rx},${yTop} Q${x2},${yTop} ${x2},${ty} L${x2},${yBot} Z`;
}

const FALLBACK_SOURCE_COLORS = [
	'var(--chart-3)',
	'var(--chart-4)',
	'var(--chart-1)',
	'var(--chart-5)',
	'var(--chart-2)'
];

export function sourceChartColor(source: string, fallbackIndex = 0): string {
	const key = source.trim().toLowerCase();
	if (key === 'apple') return 'var(--chart-5)';
	if (key === 'fitbit') return 'var(--chart-2)';
	const idx = ((Math.floor(fallbackIndex) % FALLBACK_SOURCE_COLORS.length) + FALLBACK_SOURCE_COLORS.length) % FALLBACK_SOURCE_COLORS.length;
	return FALLBACK_SOURCE_COLORS[idx];
}

export function evenTickIndices(length: number, maxTicks = 6): number[] {
	if (length <= 0) return [];
	const limit = Math.max(2, Math.floor(maxTicks));
	if (length <= limit) {
		return Array.from({ length }, (_, i) => i);
	}
	const indices = new Set<number>();
	for (let k = 0; k < limit; k++) {
		indices.add(Math.round((k * (length - 1)) / (limit - 1)));
	}
	return [...indices].sort((a, b) => a - b);
}

export interface TelemetrySampleInput {
	t: number;
	hr: number | null;
	pace_sec_per_km: number | null;
}

export interface TelemetryTrackInput {
	source: string;
	startTime: string;
	durationSec: number;
	samples: TelemetrySampleInput[];
}

export interface AlignedWorkoutTelemetry {
	timesSec: number[];
	tracks: Array<{
		source: string;
		hr: Array<number | null>;
		pace_sec_per_km: Array<number | null>;
	}>;
}

function interpolateSampleSeries(
	pts: Array<{ t: number; v: number }>,
	targetT: number,
	edgeSnapSec: number,
	maxGapSec: number
): number | null {
	if (pts.length === 0) return null;
	const first = pts[0];
	if (targetT < first.t) {
		return first.t - targetT <= edgeSnapSec ? first.v : null;
	}
	const last = pts[pts.length - 1];
	if (targetT > last.t) {
		return targetT - last.t <= edgeSnapSec ? last.v : null;
	}
	for (let i = 0; i < pts.length; i++) {
		const p0 = pts[i];
		if (targetT === p0.t) return p0.v;
		const p1 = pts[i + 1];
		if (!p1) break;
		if (targetT === p1.t) return p1.v;
		if (targetT > p0.t && targetT < p1.t) {
			const span = p1.t - p0.t;
			if (span > maxGapSec) return null;
			return Math.round((p0.v + ((targetT - p0.t) / span) * (p1.v - p0.v)) * 10) / 10;
		}
	}
	return null;
}

export function alignWorkoutTelemetry(
	tracks: TelemetryTrackInput[],
	maxPoints = 60
): AlignedWorkoutTelemetry {
	const active = tracks
		.filter((tr) => tr.samples.length > 0)
		.sort((a, b) => a.source.localeCompare(b.source));

	if (active.length === 0) {
		return { timesSec: [], tracks: [] };
	}

	if (active.length === 1) {
		const only = active[0];
		return {
			timesSec: only.samples.map((s) => s.t),
			tracks: [
				{
					source: only.source,
					hr: only.samples.map((s) => s.hr),
					pace_sec_per_km: only.samples.map((s) => s.pace_sec_per_km)
				}
			]
		};
	}

	const startTimes = active.map((tr) => Date.parse(tr.startTime));
	const finiteStarts = startTimes.filter((ms) => Number.isFinite(ms));
	const minStartMs = finiteStarts.length > 0 ? Math.min(...finiteStarts) : 0;

	const shifted = active.map((tr, idx) => {
		const startMs = startTimes[idx];
		const offsetSec = Number.isFinite(startMs) && finiteStarts.length > 0
			? Math.max(0, Math.round((startMs - minStartMs) / 1000))
			: 0;
		const sorted = [...tr.samples]
			.map((s) => ({
				t: s.t + offsetSec,
				hr: s.hr,
				pace_sec_per_km: s.pace_sec_per_km
			}))
			.sort((a, b) => a.t - b.t);
		return { source: tr.source, samples: sorted };
	});

	const maxT = Math.max(
		0,
		...shifted.flatMap((tr) => tr.samples.map((s) => s.t))
	);
	const maxSampleCount = Math.max(...shifted.map((tr) => tr.samples.length));
	const gridCount = Math.max(2, Math.min(maxPoints, Math.max(24, maxSampleCount)));
	const gridStep = maxT > 0 ? maxT / (gridCount - 1) : 0;
	const edgeSnapSec = gridStep * 0.4;
	const maxGapSec = Math.max(300, maxT * 0.3);
	const timesSec = Array.from({ length: gridCount }, (_, i) =>
		maxT > 0 ? Math.round((i * maxT) / (gridCount - 1)) : 0
	);

	return {
		timesSec,
		tracks: shifted.map((tr) => {
			const hrPts = tr.samples
				.filter((s): s is { t: number; hr: number; pace_sec_per_km: number | null } =>
					typeof s.hr === 'number' && Number.isFinite(s.hr)
				)
				.map((s) => ({ t: s.t, v: s.hr }));
			const pacePts = tr.samples
				.filter((s): s is { t: number; hr: number | null; pace_sec_per_km: number } =>
					typeof s.pace_sec_per_km === 'number' && Number.isFinite(s.pace_sec_per_km)
				)
				.map((s) => ({ t: s.t, v: s.pace_sec_per_km }));
			return {
				source: tr.source,
				hr: timesSec.map((t) => interpolateSampleSeries(hrPts, t, edgeSnapSec, maxGapSec)),
				pace_sec_per_km: timesSec.map((t) => interpolateSampleSeries(pacePts, t, edgeSnapSec, maxGapSec))
			};
		})
	};
}

