import type { DailyActivityRow, WorkoutRow } from './server/db/types';

export type Unit = 'km' | 'mi';
export type RangeKey = '90d' | 'ytd' | 'all';
export type HeatmapMetric = 'distance' | 'steps';

const METERS_PER_KM = 1000;
const METERS_PER_MI = 1609.344;
const HEAT_GLYPHS = ['·', '░', '▒', '▓', '█'] as const;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export interface MonthlyRow {
	ym: string;
	month: string;
	distanceM: number;
	avgPaceSecPerKm: number | null;
	avgDailySteps: number;
	workouts: number;
}

export interface HeatmapCell {
	date: string;
	inRange: boolean;
	level: 0 | 1 | 2 | 3 | 4;
}

export interface StatsViewModel {
	siteTitle: string;
	demoMode: boolean;
	range: RangeKey;
	rangeLabel: string;
	unit: Unit;
	metric: HeatmapMetric;
	today: string;
	lastActivityDate: string | null;
	totals: {
		runs: number;
		workouts: number;
		distanceM: number;
		steps: number;
		avgDailySteps: number;
		activeWeeks: number;
	};
	consistency: {
		streak: number;
		best: number;
		gap: number;
	};
	heatmap: {
		weeks: HeatmapCell[][];
		monthLabels: Array<{ label: string; weekIndex: number }>;
	};
	monthly: MonthlyRow[];
	recentWorkouts: WorkoutRow[];
	recentDays: DailyActivityRow[];
}

function addDaysUtc(dateIso: string, delta: number): string {
	const [y, m, d] = dateIso.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function diffDaysUtc(fromIso: string, toIso: string): number {
	const [fy, fm, fd] = fromIso.split('-').map(Number);
	const [ty, tm, td] = toIso.split('-').map(Number);
	return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

function mondayOfWeek(dateIso: string): string {
	const [y, m, d] = dateIso.split('-').map(Number);
	const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
	return addDaysUtc(dateIso, -dow);
}

export function fmtDist(meters: number, unit: Unit, decimals = 1): string {
	const val = meters / (unit === 'mi' ? METERS_PER_MI : METERS_PER_KM);
	return val.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function fmtPace(secPerKm: number | null | undefined, unit: Unit): string {
	if (!secPerKm || !Number.isFinite(secPerKm) || secPerKm <= 0) return '—';
	const sec = Math.round(unit === 'mi' ? secPerKm * (METERS_PER_MI / METERS_PER_KM) : secPerKm);
	return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function fmtClock(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
	const total = Math.round(seconds);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	return h > 0
		? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
		: `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtStepsCompact(steps: number): string {
	if (steps >= 1_000_000) return `${(steps / 1_000_000).toFixed(2)}M`;
	if (steps >= 1_000) return `${(steps / 1000).toFixed(1)}k`;
	return String(Math.round(steps));
}

function padL(s: string, w: number): string {
	return s.length >= w ? s : ' '.repeat(w - s.length) + s;
}

function padR(s: string, w: number): string {
	return s.length >= w ? s : s + ' '.repeat(w - s.length);
}

function quantiles(values: number[]): [number, number, number, number] {
	const pos = values.filter((v) => v > 0).sort((a, b) => a - b);
	if (pos.length === 0) return [1, 2, 3, 4];
	const pick = (q: number) => pos[Math.min(pos.length - 1, Math.floor(q * (pos.length - 1)))];
	return [pick(0.25), pick(0.5), pick(0.75), pick(0.92)];
}

function toLevel(value: number, t: [number, number, number, number]): 0 | 1 | 2 | 3 | 4 {
	if (value <= 0) return 0;
	if (value <= t[0]) return 1;
	if (value <= t[1]) return 2;
	if (value <= t[2]) return 3;
	return 4;
}

export function parseQuery(url: URL, defaultUnit: Unit): { range: RangeKey; unit: Unit; metric: HeatmapMetric } {
	const r = url.searchParams.get('range');
	const u = url.searchParams.get('unit');
	const m = url.searchParams.get('metric');
	return {
		range: r === '90d' || r === 'all' || r === 'ytd' ? r : 'ytd',
		unit: u === 'mi' ? 'mi' : u === 'km' ? 'km' : defaultUnit,
		metric: m === 'steps' ? 'steps' : 'distance'
	};
}

export function queryHref(params: { range: RangeKey; unit: Unit; metric: HeatmapMetric; defaultUnit: Unit }): string {
	const sp = new URLSearchParams();
	if (params.range !== 'ytd') sp.set('range', params.range);
	if (params.unit !== params.defaultUnit) sp.set('unit', params.unit);
	if (params.metric !== 'distance') sp.set('metric', params.metric);
	const qs = sp.toString();
	return qs ? `?${qs}` : '';
}

export function buildStatsViewModel(
	dailyRows: DailyActivityRow[],
	workoutRows: WorkoutRow[],
	opts: { siteTitle: string; demoMode?: boolean; range: RangeKey; unit: Unit; metric: HeatmapMetric; today?: string }
): StatsViewModel {
	const sortedDaily = [...dailyRows].sort((a, b) => a.date.localeCompare(b.date));
	const sortedWorkouts = [...workoutRows].sort((a, b) =>
		b.date.localeCompare(a.date) || b.start_time.localeCompare(a.start_time)
	);

	const today =
		opts.today ?? sortedDaily.at(-1)?.date ?? sortedWorkouts[0]?.date ?? new Date().toISOString().slice(0, 10);
	const earliest = sortedDaily[0]?.date ?? sortedWorkouts.at(-1)?.date ?? today;
	const periodStart = opts.range === '90d' ? addDaysUtc(today, -89) : opts.range === 'all' ? earliest : `${today.slice(0, 4)}-01-01`;
	const rangeLabel = opts.range === '90d' ? '90d' : opts.range === 'all' ? 'all' : today.slice(0, 4);

	const dailyByDate = new Map(sortedDaily.map((d) => [d.date, d]));
	const workoutsByDate = new Map<string, WorkoutRow[]>();
	for (const w of sortedWorkouts) {
		const arr = workoutsByDate.get(w.date) ?? [];
		arr.push(w);
		workoutsByDate.set(w.date, arr);
	}

	const rangeDaily = sortedDaily.filter((d) => d.date >= periodStart && d.date <= today);
	const rangeWorkouts = sortedWorkouts.filter((w) => w.date >= periodStart && w.date <= today);

	let steps = 0;
	let distanceM = 0;
	let wornDays = 0;
	for (const d of rangeDaily) {
		steps += d.steps;
		distanceM += d.distance_m;
		if (d.worn === 1 || d.steps > 0) wornDays++;
	}

	const activeWeekSet = new Set<string>();
	let runs = 0;
	for (const w of rangeWorkouts) {
		if (w.type === 'run') runs++;
		activeWeekSet.add(mondayOfWeek(w.date));
	}

	// Consistency: active day = workout OR >= 5,000 steps
	const activeSet = new Set<string>();
	for (const d of sortedDaily) if (d.steps >= 5000) activeSet.add(d.date);
	for (const w of sortedWorkouts) activeSet.add(w.date);

	const span = Math.max(1, diffDaysUtc(periodStart, today) + 1);
	let best = 0;
	let run = 0;
	let gap = 0;
	let prevActive: string | null = null;
	for (let i = 0; i < span; i++) {
		const date = addDaysUtc(periodStart, i);
		if (activeSet.has(date)) {
			run++;
			if (run > best) best = run;
			if (prevActive) {
				const g = diffDaysUtc(prevActive, date) - 1;
				if (g > gap) gap = g;
			}
			prevActive = date;
		} else {
			run = 0;
		}
	}

	let streak = 0;
	let cursor = activeSet.has(today) ? today : addDaysUtc(today, -1);
	while (activeSet.has(cursor)) {
		streak++;
		cursor = addDaysUtc(cursor, -1);
	}

	const lastActivityDate =
		sortedWorkouts[0]?.date ?? [...sortedDaily].reverse().find((d) => d.steps >= 5000)?.date ?? null;

	// Compact 26-week Mon..Sun heatmap
	const weekCount = 26;
	const heatStart = mondayOfWeek(addDaysUtc(today, -(weekCount * 7 - 7)));
	const scaleVals: number[] = [];
	for (let w = 0; w < weekCount; w++) {
		for (let d = 0; d < 7; d++) {
			const date = addDaysUtc(heatStart, w * 7 + d);
			if (date > today) continue;
			const day = dailyByDate.get(date);
			const wDist = (workoutsByDate.get(date) ?? []).reduce((a, x) => a + x.distance_m, 0);
			const val = opts.metric === 'steps' ? (day?.steps ?? 0) : wDist > 0 ? wDist : (day?.worn ? day.distance_m * 0.25 : 0);
			if (val > 0) scaleVals.push(val);
		}
	}
	const thresholds =
		opts.metric === 'steps'
			? ([4500, 7500, 10000, 13500] as [number, number, number, number])
			: quantiles(scaleVals);

	const weeks: HeatmapCell[][] = [];
	const monthLabels: Array<{ label: string; weekIndex: number }> = [];
	let lastMonthKey = '';
	let lastLabelIdx = -99;
	for (let w = 0; w < weekCount; w++) {
		const monday = addDaysUtc(heatStart, w * 7);
		const mk = monday.slice(0, 7);
		if (mk !== lastMonthKey && w - lastLabelIdx >= 3) {
			monthLabels.push({ label: MONTH_NAMES[Number(monday.slice(5, 7)) - 1] ?? '', weekIndex: w });
			lastMonthKey = mk;
			lastLabelIdx = w;
		}
		const col: HeatmapCell[] = [];
		for (let d = 0; d < 7; d++) {
			const date = addDaysUtc(heatStart, w * 7 + d);
			const inRange = date <= today;
			const day = dailyByDate.get(date);
			const wDist = (workoutsByDate.get(date) ?? []).reduce((a, x) => a + x.distance_m, 0);
			const val = opts.metric === 'steps' ? (day?.steps ?? 0) : wDist > 0 ? wDist : (day?.worn ? day.distance_m * 0.25 : 0);
			col.push({ date, inRange, level: inRange ? toLevel(val, thresholds) : 0 });
		}
		weeks.push(col);
	}

	// Monthly rollups
	const mMap = new Map<string, { dist: number; steps: number; days: number; runDist: number; runDur: number; workouts: number }>();
	for (const d of rangeDaily) {
		const ym = d.date.slice(0, 7);
		const e = mMap.get(ym) ?? { dist: 0, steps: 0, days: 0, runDist: 0, runDur: 0, workouts: 0 };
		e.dist += d.distance_m;
		e.steps += d.steps;
		if (d.worn === 1 || d.steps > 0) e.days++;
		mMap.set(ym, e);
	}
	for (const w of rangeWorkouts) {
		const ym = w.date.slice(0, 7);
		const e = mMap.get(ym) ?? { dist: 0, steps: 0, days: 0, runDist: 0, runDur: 0, workouts: 0 };
		e.workouts++;
		if (w.type === 'run') {
			e.runDist += w.distance_m;
			e.runDur += w.duration_sec;
		}
		mMap.set(ym, e);
	}

	const maxMonths = opts.range === 'all' ? 12 : 6;
	const monthly: MonthlyRow[] = [...mMap.entries()]
		.sort((a, b) => a[0].localeCompare(b[0]))
		.slice(-maxMonths)
		.map(([ym, e]) => ({
			ym,
			month: MONTH_NAMES[Number(ym.slice(5, 7)) - 1] ?? ym,
			distanceM: e.dist,
			avgPaceSecPerKm: e.runDist > 0 ? e.runDur / (e.runDist / 1000) : null,
			avgDailySteps: e.days > 0 ? Math.round(e.steps / e.days) : 0,
			workouts: e.workouts
		}));

	return {
		siteTitle: opts.siteTitle,
		demoMode: Boolean(opts.demoMode),
		range: opts.range,
		rangeLabel,
		unit: opts.unit,
		metric: opts.metric,
		today,
		lastActivityDate,
		totals: {
			runs,
			workouts: rangeWorkouts.length,
			distanceM,
			steps,
			avgDailySteps: wornDays > 0 ? Math.round(steps / wornDays) : 0,
			activeWeeks: activeWeekSet.size
		},
		consistency: { streak, best, gap },
		heatmap: { weeks, monthLabels },
		monthly,
		recentWorkouts: rangeWorkouts.slice(0, 15),
		recentDays: [...rangeDaily].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10)
	};
}

export function renderPreText(vm: StatsViewModel): string {
	const u = vm.unit;
	const summary = [
		[
			vm.rangeLabel,
			`${vm.totals.runs} runs`,
			`${fmtDist(vm.totals.distanceM, u, 1)} ${u}`,
			`${fmtStepsCompact(vm.totals.steps)} steps (${fmtStepsCompact(vm.totals.avgDailySteps)}/d)`
		].join('  '),
		[
			`wk ${vm.totals.activeWeeks}`,
			`streak ${vm.consistency.streak}`,
			`best ${vm.consistency.best}`,
			`gap ${vm.consistency.gap}`,
			`last ${vm.lastActivityDate ?? '—'}`
		].join('  ')
	].join('\n');

	// Heatmap (26 weeks)
	const monthChars = new Array(vm.heatmap.weeks.length * 2).fill(' ');
	for (const ml of vm.heatmap.monthLabels) {
		const pos = ml.weekIndex * 2;
		for (let i = 0; i < ml.label.length && pos + i < monthChars.length; i++) {
			monthChars[pos + i] = ml.label[i];
		}
	}
	const heatLines = [`    ${monthChars.join('').trimEnd()}`];
	for (let row = 0; row < 7; row++) {
		const cells = vm.heatmap.weeks.map((week) => (week[row]?.inRange ? HEAT_GLYPHS[week[row].level] : ' '));
		heatLines.push(`${WEEKDAYS[row]} ${cells.join(' ')}`);
	}

	// Compact horizontal monthly lines (3 months per row)
	const monthLines: string[] = [];
	const monthItems = vm.monthly.map(
		(m) => `${m.month} ${fmtDist(m.distanceM, u, 1)} ${fmtPace(m.avgPaceSecPerKm, u)} ${fmtStepsCompact(m.avgDailySteps)}`
	);
	for (let i = 0; i < monthItems.length; i += 3) {
		monthLines.push(monthItems.slice(i, i + 3).join('   '));
	}

	// Workouts (bare, no fake names)
	const workoutLines = vm.recentWorkouts.map((w) => {
		const dist = w.distance_m > 0 ? padL(fmtDist(w.distance_m, u, 1), 5) : '    —';
		const time = padL(fmtClock(w.duration_sec), 7);
		const pace = w.distance_m >= 500 ? padL(fmtPace(w.avg_pace_sec_per_km, u), 5) : '    —';
		const hr = w.avg_hr ? `${padL(String(w.avg_hr), 3)}bpm` : '   —  ';
		const azm = `${padL(String(w.active_zone_minutes), 3)}azm`;
		return `${w.date}  ${padR(w.type, 4)}  ${dist}  ${time}  ${pace}  ${hr}  ${azm}`;
	});

	// Recent daily Fitbit activity
	const dayLines = vm.recentDays.map((d) => {
		if (!d.worn && d.steps === 0) return `${d.date}       —      —    —      —`;
		const steps = padL(d.steps.toLocaleString('en-US'), 6);
		const dist = padL(fmtDist(d.distance_m, u, 1), 5);
		const flr = `${padL(String(Math.round(d.floors)), 2)}f`;
		const azm = `${padL(String(d.active_zone_minutes), 3)}azm`;
		return `${d.date}  ${steps}  ${dist}  ${flr}  ${azm}`;
	});

	const parts: string[] = [
		`${vm.siteTitle}${vm.demoMode ? ' [demo]' : ''}`,
		summary,
		heatLines.join('\n')
	];
	if (monthLines.length > 0) parts.push(monthLines.join('\n'));
	parts.push(workoutLines.length > 0 ? `workouts\n${workoutLines.join('\n')}` : 'workouts\n—');
	parts.push(dayLines.length > 0 ? `days\n${dayLines.join('\n')}` : 'days\n—');

	return parts.join('\n\n') + '\n';
}
