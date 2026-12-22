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
