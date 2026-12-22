import {
	buildStatsViewModel,
	dedupeWorkoutsAcrossSources,
	mergeDailyByDate,
	workoutsOverlap,
	type Unit
} from '#lib/stats';
import { sourcePriority } from '#lib/sources';
import type {
	DailyActivityRow,
	DailyVitalsRow,
	DbClient,
	HrZones,
	SleepSessionRow,
	SleepStageInterval,
	WorkoutDetailRow,
	WorkoutRow,
	WorkoutSample,
	WorkoutSplit
} from './db/types';

export type AnalyticsRangeKey = '7d' | '30d' | '90d' | 'ytd' | 'all';

export interface AnalyticsQueryOpts {
	range: AnalyticsRangeKey;
	from?: string;
	to?: string;
	source: string;
	unit: Unit;
	type?: string;
	limit?: number;
	offset?: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDaysUtc(dateIso: string, delta: number): string {
	const [y, m, d] = dateIso.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function mondayOfWeek(dateIso: string): string {
	const [y, m, d] = dateIso.split('-').map(Number);
	const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
	return addDaysUtc(dateIso, -dow);
}

function avg(nums: Array<number | null | undefined>, decimals = 1): number | null {
	const valid = nums.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
	if (valid.length === 0) return null;
	const factor = 10 ** decimals;
	return Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * factor) / factor;
}

function safeJsonParse<T>(raw: string | null | undefined): T | null {
	if (!raw) return null;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

export function parseAnalyticsQuery(url: URL, defaultUnit: Unit = 'km'): AnalyticsQueryOpts {
	const rawRange = url.searchParams.get('range');
	const range: AnalyticsRangeKey =
		rawRange === '7d' || rawRange === '30d' || rawRange === '90d' || rawRange === 'ytd' || rawRange === 'all'
			? rawRange
			: '90d';
	const rawFrom = url.searchParams.get('from')?.trim();
	const rawTo = url.searchParams.get('to')?.trim();
	const source = (url.searchParams.get('source')?.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '') || 'all');
	const unit: Unit = url.searchParams.get('unit') === 'mi' ? 'mi' : url.searchParams.get('unit') === 'km' ? 'km' : defaultUnit;
	const rawType = url.searchParams.get('type')?.trim().toLowerCase();
	const type = rawType && rawType !== 'all' ? rawType : undefined;
	const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
	const offsetRaw = Number.parseInt(url.searchParams.get('offset') ?? '', 10);

	return {
		range,
		from: rawFrom && ISO_DATE_RE.test(rawFrom) ? rawFrom : undefined,
		to: rawTo && ISO_DATE_RE.test(rawTo) ? rawTo : undefined,
		source,
		unit,
		type,
		limit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : undefined,
		offset: Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : undefined
	};
}

function resolveDateBounds(allDates: string[], opts: AnalyticsQueryOpts): { from: string; to: string; today: string } {
	const sorted = [...allDates].sort();
	const latest = sorted.at(-1) ?? new Date().toISOString().slice(0, 10);
	const earliest = sorted[0] ?? latest;
	const to = opts.to ?? latest;
	let from = opts.from;
	if (!from) {
		switch (opts.range) {
			case '7d':
				from = addDaysUtc(to, -6);
				break;
			case '30d':
				from = addDaysUtc(to, -29);
				break;
			case '90d':
				from = addDaysUtc(to, -89);
				break;
			case 'ytd':
				from = `${to.slice(0, 4)}-01-01`;
				break;
			case 'all':
				from = earliest;
				break;
		}
	}
	return { from, to, today: to };
}

function collectSources(
	daily: Array<{ source: string }>,
	workouts: Array<{ source: string }>,
	vitals: Array<{ source: string }>,
	sleep: Array<{ source: string }>
): string[] {
	const s = new Set<string>();
	for (const r of daily) if (r.source) s.add(r.source);
	for (const r of workouts) if (r.source) s.add(r.source);
	for (const r of vitals) if (r.source) s.add(r.source);
	for (const r of sleep) if (r.source) s.add(r.source);
	return [...s].sort();
}

export interface MergedVitalPoint {
	date: string;
	sources: string[];
	resting_hr: number | null;
	hrv_ms: number | null;
	spo2_pct: number | null;
	vo2_max: number | null;
	respiratory_rate: number | null;
	active_kcal: number | null;
	total_kcal: number | null;
	weight_kg: number | null;
}

function mergeVitalsByDate(rows: DailyVitalsRow[], sourceFilter: string): MergedVitalPoint[] {
	const filtered = sourceFilter === 'all' ? rows : rows.filter((r) => r.source === sourceFilter);
	const byDate = new Map<string, DailyVitalsRow[]>();
	for (const r of filtered) {
		const arr = byDate.get(r.date) ?? [];
		arr.push(r);
		byDate.set(r.date, arr);
	}
	return [...byDate.entries()]
		.sort((a, b) => a[0].localeCompare(b[0]))
		.map(([date, list]) => {
			// Prefer higher-priority wearable device for single measurements when multiple exist
			const ranked = [...list].sort(
				(a, b) => sourcePriority(b.source) - sourcePriority(a.source) || a.source.localeCompare(b.source)
			);
			const firstNonNull = <K extends keyof DailyVitalsRow>(key: K): DailyVitalsRow[K] => {
				for (const item of ranked) {
					if (item[key] !== null && item[key] !== undefined) return item[key];
				}
				return null as DailyVitalsRow[K];
			};
			const maxOrNull = (vals: Array<number | null>): number | null => {
				const valid = vals.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
				return valid.length > 0 ? Math.max(...valid) : null;
			};
			return {
				date,
				sources: [...new Set(list.map((x) => x.source))].sort(),
				resting_hr: avg(list.map((x) => x.resting_hr), 0),
				// Prefer one primary device so incompatible HRV scales (SDNN vs RMSSD) never blend
				hrv_ms: firstNonNull('hrv_ms'),
				spo2_pct: avg(list.map((x) => x.spo2_pct), 1),
				vo2_max: firstNonNull('vo2_max'),
				respiratory_rate: avg(list.map((x) => x.respiratory_rate), 1),
				active_kcal: maxOrNull(list.map((x) => x.active_kcal)),
				total_kcal: maxOrNull(list.map((x) => x.total_kcal)),
				weight_kg: firstNonNull('weight_kg')
			};
		});
}

export interface SleepSessionSibling {
	id: string;
	source: string;
	start_time: string;
	end_time: string;
	duration_sec: number;
	in_bed_sec: number;
	deep_sec: number;
	rem_sec: number;
	light_sec: number;
	awake_sec: number;
	efficiency_pct: number | null;
	stages: SleepStageInterval[];
}

export interface ParsedSleepSession extends SleepSessionSibling {
	date: string;
	sources: string[];
	siblings: SleepSessionSibling[];
}

function toSleepSibling(row: SleepSessionRow): SleepSessionSibling {
	return {
		id: row.id,
		source: row.source,
		start_time: row.start_time,
		end_time: row.end_time,
		duration_sec: row.duration_sec,
		in_bed_sec: row.in_bed_sec,
		deep_sec: row.deep_sec,
		rem_sec: row.rem_sec,
		light_sec: row.light_sec,
		awake_sec: row.awake_sec,
		efficiency_pct: row.efficiency_pct,
		stages: safeJsonParse<SleepStageInterval[]>(row.stages_json) ?? []
	};
}

function pickPrimarySleepPerDate(rows: SleepSessionRow[], sourceFilter: string): ParsedSleepSession[] {
	const filtered = sourceFilter === 'all' ? rows : rows.filter((r) => r.source === sourceFilter);
	const byDate = new Map<string, SleepSessionRow[]>();
	for (const r of filtered) {
		const arr = byDate.get(r.date) ?? [];
		arr.push(r);
		byDate.set(r.date, arr);
	}
	const rankSleep = (a: SleepSessionRow, b: SleepSessionRow) => {
		const aHasStages = a.stages_json ? 1 : 0;
		const bHasStages = b.stages_json ? 1 : 0;
		return b.duration_sec - a.duration_sec || bHasStages - aHasStages;
	};
	return [...byDate.entries()]
		.sort((a, b) => a[0].localeCompare(b[0]))
		.map(([, list]) => {
			// Pick longest main sleep session per wake date, preferring sessions with stage detail
			const best = [...list].sort(rankSleep)[0];
			const sources = [...new Set(list.map((x) => x.source))].sort();
			const bestByOtherSource = new Map<string, SleepSessionRow>();
			for (const r of list) {
				if (r.source === best.source) continue;
				const prev = bestByOtherSource.get(r.source);
				if (!prev || rankSleep(r, prev) < 0) bestByOtherSource.set(r.source, r);
			}
			const siblings = [...bestByOtherSource.values()]
				.sort((a, b) => a.source.localeCompare(b.source))
				.map(toSleepSibling);
			return {
				...toSleepSibling(best),
				date: best.date,
				sources,
				siblings
			};
		});
}

function minuteOfDayFromIso(iso: string): number | null {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return null;
	const d = new Date(ms);
	return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function circularBedtimeAvg(isos: string[]): number | null {
	if (isos.length === 0) return null;
	const shifted = isos
		.map((s) => minuteOfDayFromIso(s))
		.filter((m): m is number => m !== null)
		.map((m) => (m < 12 * 60 ? m + 24 * 60 : m));
	if (shifted.length === 0) return null;
	return Math.round(shifted.reduce((a, b) => a + b, 0) / shifted.length) % (24 * 60);
}

export interface DailyAnalyticsPoint {
	date: string;
	steps: number;
	distance_m: number;
	floors: number;
	active_zone_minutes: number;
	worn: number;
	activity_sources: string[];
	resting_hr: number | null;
	hrv_ms: number | null;
	spo2_pct: number | null;
	vo2_max: number | null;
	respiratory_rate: number | null;
	active_kcal: number | null;
	total_kcal: number | null;
	weight_kg: number | null;
	sleep_duration_sec: number | null;
	sleep_deep_sec: number | null;
	sleep_rem_sec: number | null;
	sleep_light_sec: number | null;
	sleep_awake_sec: number | null;
	sleep_efficiency_pct: number | null;
}

async function loadAllTables(db: DbClient) {
	const [daily, workouts, vitals, sleep, details] = await Promise.all([
		db.query<DailyActivityRow>(
			'SELECT source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at FROM daily_activity ORDER BY date ASC, source ASC'
		),
		db.query<WorkoutRow>(
			'SELECT id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at FROM workouts ORDER BY date DESC, start_time DESC'
		),
		db.query<DailyVitalsRow>(
			'SELECT source, date, resting_hr, hrv_ms, spo2_pct, vo2_max, respiratory_rate, active_kcal, total_kcal, weight_kg, synced_at FROM daily_vitals ORDER BY date ASC, source ASC'
		),
		db.query<SleepSessionRow>(
			'SELECT id, source, date, start_time, end_time, duration_sec, in_bed_sec, deep_sec, rem_sec, light_sec, awake_sec, efficiency_pct, stages_json, synced_at FROM sleep_sessions ORDER BY date ASC, start_time ASC'
		),
		db.query<WorkoutDetailRow>(
			'SELECT workout_id, calories_kcal, elevation_m, avg_cadence, avg_stride_m, max_hr, hr_zones_json, splits_json, samples_json, synced_at FROM workout_details'
		)
	]);
	return { daily, workouts, vitals, sleep, details };
}

export async function getDailyAnalyticsSeries(db: DbClient, opts: AnalyticsQueryOpts) {
	const { daily, workouts, vitals, sleep } = await loadAllTables(db);
	const availableSources = collectSources(daily, workouts, vitals, sleep);
	const allDates = [
		...daily.map((d) => d.date),
		...vitals.map((v) => v.date),
		...sleep.map((s) => s.date)
	];
	const { from, to } = resolveDateBounds(allDates, opts);

	const filteredDaily = opts.source === 'all' ? daily : daily.filter((d) => d.source === opts.source);
	const mergedDaily =
		opts.source === 'all'
			? mergeDailyByDate(filteredDaily)
			: filteredDaily.map((d) => ({ ...d, sources: [d.source] }));
	const mergedVitals = mergeVitalsByDate(vitals, opts.source);
	const primarySleep = pickPrimarySleepPerDate(sleep, opts.source);

	const dMap = new Map(mergedDaily.map((d) => [d.date, d]));
	const vMap = new Map(mergedVitals.map((v) => [v.date, v]));
	const sMap = new Map(primarySleep.map((s) => [s.date, s]));

	const dateSet = new Set<string>();
	for (const d of mergedDaily) if (d.date >= from && d.date <= to) dateSet.add(d.date);
	for (const v of mergedVitals) if (v.date >= from && v.date <= to) dateSet.add(v.date);
	for (const s of primarySleep) if (s.date >= from && s.date <= to) dateSet.add(s.date);

	const dates = [...dateSet].sort();
	const points: DailyAnalyticsPoint[] = dates.map((date) => {
		const d = dMap.get(date);
		const v = vMap.get(date);
		const s = sMap.get(date);
		return {
			date,
			steps: d?.steps ?? 0,
			distance_m: d?.distance_m ?? 0,
			floors: d?.floors ?? 0,
			active_zone_minutes: d?.active_zone_minutes ?? 0,
			worn: d?.worn ?? 0,
			activity_sources: d?.sources ?? [],
			resting_hr: v?.resting_hr ?? null,
			hrv_ms: v?.hrv_ms ?? null,
			spo2_pct: v?.spo2_pct ?? null,
			vo2_max: v?.vo2_max ?? null,
			respiratory_rate: v?.respiratory_rate ?? null,
			active_kcal: v?.active_kcal ?? null,
			total_kcal: v?.total_kcal ?? null,
			weight_kg: v?.weight_kg ?? null,
			sleep_duration_sec: s?.duration_sec ?? null,
			sleep_deep_sec: s?.deep_sec ?? null,
			sleep_rem_sec: s?.rem_sec ?? null,
			sleep_light_sec: s?.light_sec ?? null,
			sleep_awake_sec: s?.awake_sec ?? null,
			sleep_efficiency_pct: s?.efficiency_pct ?? null
		};
	});

	const rawVitalsBySource = new Map<string, Map<string, DailyVitalsRow>>();
	const sourceVitals = opts.source === 'all' ? vitals : vitals.filter((v) => v.source === opts.source);
	for (const v of sourceVitals) {
		if (v.date < from || v.date > to) continue;
		if (v.resting_hr === null && v.hrv_ms === null && v.vo2_max === null) continue;
		let byDate = rawVitalsBySource.get(v.source);
		if (!byDate) {
			byDate = new Map();
			rawVitalsBySource.set(v.source, byDate);
		}
		byDate.set(v.date, v);
	}

	const vitalsBySource: Record<
		string,
		{ resting_hr: Array<number | null>; hrv_ms: Array<number | null>; vo2_max: Array<number | null> }
	> = {};
	for (const src of [...rawVitalsBySource.keys()].sort()) {
		const byDate = rawVitalsBySource.get(src)!;
		vitalsBySource[src] = {
			resting_hr: dates.map((date) => byDate.get(date)?.resting_hr ?? null),
			hrv_ms: dates.map((date) => byDate.get(date)?.hrv_ms ?? null),
			vo2_max: dates.map((date) => byDate.get(date)?.vo2_max ?? null)
		};
	}

	return { from, to, source: opts.source, availableSources, points, vitalsBySource };
}

export async function getSleepAnalytics(db: DbClient, opts: AnalyticsQueryOpts) {
	const { daily, workouts, vitals, sleep } = await loadAllTables(db);
	const availableSources = collectSources(daily, workouts, vitals, sleep);
	const { from, to } = resolveDateBounds(sleep.map((s) => s.date), opts);
	const sessions = pickPrimarySleepPerDate(sleep, opts.source).filter((s) => s.date >= from && s.date <= to);

	const totalAsleep = sessions.map((s) => s.duration_sec);
	const totalDeep = sessions.map((s) => s.deep_sec);
	const totalRem = sessions.map((s) => s.rem_sec);
	const totalLight = sessions.map((s) => s.light_sec);
	const totalAwake = sessions.map((s) => s.awake_sec);
	const efficiencies = sessions.map((s) => s.efficiency_pct);
	const wakeMins = sessions.map((s) => minuteOfDayFromIso(s.end_time));

	return {
		from,
		to,
		source: opts.source,
		availableSources,
		summary: {
			nights: sessions.length,
			avg_duration_sec: avg(totalAsleep, 0),
			avg_deep_sec: avg(totalDeep, 0),
			avg_rem_sec: avg(totalRem, 0),
			avg_light_sec: avg(totalLight, 0),
			avg_awake_sec: avg(totalAwake, 0),
			avg_efficiency_pct: avg(efficiencies, 0),
			avg_bedtime_min_utc: circularBedtimeAvg(sessions.map((s) => s.start_time)),
			avg_wake_min_utc: avg(wakeMins, 0)
		},
		sessions: [...sessions].reverse()
	};
}

export interface WorkoutListItem {
	id: string;
	source: string;
	sources: string[];
	type: string;
	date: string;
	start_time: string;
	duration_sec: number;
	distance_m: number;
	avg_hr: number | null;
	active_zone_minutes: number;
	avg_pace_sec_per_km: number | null;
	calories_kcal: number | null;
	elevation_m: number | null;
	avg_cadence: number | null;
	avg_stride_m: number | null;
	max_hr: number | null;
	has_details: boolean;
}

export async function getWorkoutsAnalytics(db: DbClient, opts: AnalyticsQueryOpts) {
	const { daily, workouts, vitals, sleep, details } = await loadAllTables(db);
	const availableSources = collectSources(daily, workouts, vitals, sleep);
	const { from, to } = resolveDateBounds(
		[...workouts.map((w) => w.date), ...daily.map((d) => d.date)],
		opts
	);
	const detailMap = new Map(details.map((d) => [d.workout_id, d]));

	const filteredRaw = opts.source === 'all' ? workouts : workouts.filter((w) => w.source === opts.source);
	const display =
		opts.source === 'all'
			? dedupeWorkoutsAcrossSources(filteredRaw)
			: [...filteredRaw]
					.sort((a, b) => b.date.localeCompare(a.date) || b.start_time.localeCompare(a.start_time))
					.map((w) => ({ ...w, sources: [w.source] }));

	const ranged = display.filter((w) => {
		if (w.date < from || w.date > to) return false;
		if (opts.type && w.type !== opts.type) return false;
		return true;
	});

	const offset = opts.offset ?? 0;
	const limit = opts.limit ?? 100;
	const slice = ranged.slice(offset, offset + limit);

	const items: WorkoutListItem[] = slice.map((w) => {
		const det = detailMap.get(w.id);
		return {
			id: w.id,
			source: w.source,
			sources: w.sources,
			type: w.type,
			date: w.date,
			start_time: w.start_time,
			duration_sec: w.duration_sec,
			distance_m: w.distance_m,
			avg_hr: w.avg_hr,
			active_zone_minutes: w.active_zone_minutes,
			avg_pace_sec_per_km: w.avg_pace_sec_per_km,
			calories_kcal: det?.calories_kcal ?? null,
			elevation_m: det?.elevation_m ?? null,
			avg_cadence: det?.avg_cadence ?? null,
			avg_stride_m: det?.avg_stride_m ?? null,
			max_hr: det?.max_hr ?? null,
			has_details: Boolean(det?.splits_json || det?.samples_json || det?.hr_zones_json)
		};
	});

	return {
		from,
		to,
		source: opts.source,
		availableSources,
		total: ranged.length,
		offset,
		limit,
		workouts: items
	};
}

export interface WorkoutDetailResponse {
	workout: WorkoutListItem;
	details: {
		calories_kcal: number | null;
		elevation_m: number | null;
		avg_cadence: number | null;
		avg_stride_m: number | null;
		max_hr: number | null;
		hr_zones: HrZones | null;
		splits: WorkoutSplit[];
		samples: WorkoutSample[];
	};
	siblings: Array<{
		id: string;
		source: string;
		type: string;
		start_time: string;
		duration_sec: number;
		distance_m: number;
		avg_hr: number | null;
		active_zone_minutes: number;
		avg_pace_sec_per_km: number | null;
		calories_kcal: number | null;
		elevation_m: number | null;
		avg_cadence: number | null;
		max_hr: number | null;
		samples: WorkoutSample[];
	}>;
}

export async function getWorkoutByIdAnalytics(db: DbClient, id: string): Promise<WorkoutDetailResponse | null> {
	const [rows, details] = await Promise.all([
		db.query<WorkoutRow>(
			'SELECT id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at FROM workouts WHERE id = ? LIMIT 1',
			[id]
		),
		db.query<WorkoutDetailRow>(
			'SELECT workout_id, calories_kcal, elevation_m, avg_cadence, avg_stride_m, max_hr, hr_zones_json, splits_json, samples_json, synced_at FROM workout_details'
		)
	]);
	const target = rows[0];
	if (!target) return null;

	const detailMap = new Map(details.map((d) => [d.workout_id, d]));
	const det = detailMap.get(target.id);

	// Check overlapping raw workouts from other sources for side-by-side comparison
	const sameDay = await db.query<WorkoutRow>(
		'SELECT id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at FROM workouts WHERE date = ? AND id != ? AND source != ?',
		[target.date, target.id, target.source]
	);
	const overlapping = sameDay
		.filter((w) => workoutsOverlap(target, w))
		.sort((a, b) => a.source.localeCompare(b.source));
	const sources = [...new Set([target.source, ...overlapping.map((x) => x.source)])].sort();

	return {
		workout: {
			id: target.id,
			source: target.source,
			sources,
			type: target.type,
			date: target.date,
			start_time: target.start_time,
			duration_sec: target.duration_sec,
			distance_m: target.distance_m,
			avg_hr: target.avg_hr,
			active_zone_minutes: target.active_zone_minutes,
			avg_pace_sec_per_km: target.avg_pace_sec_per_km,
			calories_kcal: det?.calories_kcal ?? null,
			elevation_m: det?.elevation_m ?? null,
			avg_cadence: det?.avg_cadence ?? null,
			avg_stride_m: det?.avg_stride_m ?? null,
			max_hr: det?.max_hr ?? null,
			has_details: Boolean(det?.splits_json || det?.samples_json || det?.hr_zones_json)
		},
		details: {
			calories_kcal: det?.calories_kcal ?? null,
			elevation_m: det?.elevation_m ?? null,
			avg_cadence: det?.avg_cadence ?? null,
			avg_stride_m: det?.avg_stride_m ?? null,
			max_hr: det?.max_hr ?? null,
			hr_zones: safeJsonParse<HrZones>(det?.hr_zones_json),
			splits: safeJsonParse<WorkoutSplit[]>(det?.splits_json) ?? [],
			samples: safeJsonParse<WorkoutSample[]>(det?.samples_json) ?? []
		},
		siblings: overlapping.map((w) => {
			const sd = detailMap.get(w.id);
			return {
				id: w.id,
				source: w.source,
				type: w.type,
				start_time: w.start_time,
				duration_sec: w.duration_sec,
				distance_m: w.distance_m,
				avg_hr: w.avg_hr,
				active_zone_minutes: w.active_zone_minutes,
				avg_pace_sec_per_km: w.avg_pace_sec_per_km,
				calories_kcal: sd?.calories_kcal ?? null,
				elevation_m: sd?.elevation_m ?? null,
				avg_cadence: sd?.avg_cadence ?? null,
				max_hr: sd?.max_hr ?? null,
				samples: safeJsonParse<WorkoutSample[]>(sd?.samples_json) ?? []
			};
		})
	};
}

export async function getAnalyticsSummary(db: DbClient, opts: AnalyticsQueryOpts) {
	const { daily, workouts, vitals, sleep } = await loadAllTables(db);
	const availableSources = collectSources(daily, workouts, vitals, sleep);
	const { from, to, today } = resolveDateBounds(
		[...daily.map((d) => d.date), ...workouts.map((w) => w.date), ...vitals.map((v) => v.date), ...sleep.map((s) => s.date)],
		opts
	);

	const vmRange = opts.range === 'all' ? 'all' : opts.range === 'ytd' ? 'ytd' : '90d';
	const baseVm = buildStatsViewModel(daily, workouts, {
		siteTitle: 'run.nat',
		source: opts.source,
		range: vmRange,
		unit: opts.unit,
		metric: 'distance',
		today
	});

	const filteredDaily = opts.source === 'all' ? daily : daily.filter((d) => d.source === opts.source);
	const mergedDaily = (opts.source === 'all' ? mergeDailyByDate(filteredDaily) : filteredDaily).filter(
		(d) => d.date >= from && d.date <= to
	);
	const filteredWorkouts = opts.source === 'all' ? workouts : workouts.filter((w) => w.source === opts.source);
	const dedupedWorkouts = (opts.source === 'all' ? dedupeWorkoutsAcrossSources(filteredWorkouts) : filteredWorkouts).filter(
		(w) => w.date >= from && w.date <= to
	);
	const mergedVitals = mergeVitalsByDate(vitals, opts.source);
	const primarySleep = pickPrimarySleepPerDate(sleep, opts.source);

	const rangeVitals = mergedVitals.filter((v) => v.date >= from && v.date <= to);
	const rangeSleep = primarySleep.filter((s) => s.date >= from && s.date <= to);

	const d7Start = addDaysUtc(to, -6);
	const d30Start = addDaysUtc(to, -29);
	const v7 = mergedVitals.filter((v) => v.date >= d7Start && v.date <= to);
	const v30 = mergedVitals.filter((v) => v.date >= d30Start && v.date <= to);
	const s7 = primarySleep.filter((s) => s.date >= d7Start && s.date <= to);
	const s30 = primarySleep.filter((s) => s.date >= d30Start && s.date <= to);

	const delta = (a: number | null, b: number | null, dec = 1) => {
		if (a === null || b === null) return null;
		const f = 10 ** dec;
		return Math.round((a - b) * f) / f;
	};

	const rhr7 = avg(v7.map((x) => x.resting_hr), 1);
	const rhr30 = avg(v30.map((x) => x.resting_hr), 1);
	const hrv7 = avg(v7.map((x) => x.hrv_ms), 1);
	const hrv30 = avg(v30.map((x) => x.hrv_ms), 1);
	const vo27 = avg(v7.map((x) => x.vo2_max), 1);
	const vo230 = avg(v30.map((x) => x.vo2_max), 1);
	const sleep7 = avg(s7.map((x) => x.duration_sec), 0);
	const sleep30 = avg(s30.map((x) => x.duration_sec), 0);
	const eff7 = avg(s7.map((x) => x.efficiency_pct), 0);
	const eff30 = avg(s30.map((x) => x.efficiency_pct), 0);

	// Weekly volume rollup
	const weeklyMap = new Map<string, { week: string; distance_m: number; run_distance_m: number; workouts: number; steps: number; azm: number }>();
	for (const d of mergedDaily) {
		const wk = mondayOfWeek(d.date);
		const entry = weeklyMap.get(wk) ?? { week: wk, distance_m: 0, run_distance_m: 0, workouts: 0, steps: 0, azm: 0 };
		entry.distance_m += d.distance_m;
		entry.steps += d.steps;
		entry.azm += d.active_zone_minutes;
		weeklyMap.set(wk, entry);
	}
	for (const w of dedupedWorkouts) {
		const wk = mondayOfWeek(w.date);
		const entry = weeklyMap.get(wk) ?? { week: wk, distance_m: 0, run_distance_m: 0, workouts: 0, steps: 0, azm: 0 };
		entry.workouts += 1;
		if (w.type === 'run') entry.run_distance_m += w.distance_m;
		weeklyMap.set(wk, entry);
	}

	// Monthly pace & aerobic efficiency (meters per minute per bpm, higher = fitter)
	const monthlyMap = new Map<
		string,
		{ ym: string; distance_m: number; run_dist: number; run_dur: number; hr_sum: number; hr_count: number; eff_sum: number; eff_count: number }
	>();
	for (const w of dedupedWorkouts) {
		const ym = w.date.slice(0, 7);
		const entry = monthlyMap.get(ym) ?? { ym, distance_m: 0, run_dist: 0, run_dur: 0, hr_sum: 0, hr_count: 0, eff_sum: 0, eff_count: 0 };
		entry.distance_m += w.distance_m;
		if (w.type === 'run' && w.distance_m >= 1000 && w.duration_sec > 0) {
			entry.run_dist += w.distance_m;
			entry.run_dur += w.duration_sec;
			if (w.avg_hr && w.avg_hr > 0) {
				entry.hr_sum += w.avg_hr;
				entry.hr_count++;
				const mpm = w.distance_m / (w.duration_sec / 60);
				entry.eff_sum += mpm / w.avg_hr;
				entry.eff_count++;
			}
		}
		monthlyMap.set(ym, entry);
	}

	const wornDays = mergedDaily.filter((d) => d.worn === 1 || d.steps > 0).length;
	const totalSteps = mergedDaily.reduce((a, d) => a + d.steps, 0);
	const totalDistanceM = mergedDaily.reduce((a, d) => a + d.distance_m, 0);
	const totalAzm = mergedDaily.reduce((a, d) => a + d.active_zone_minutes, 0);
	const totalRunDistM = dedupedWorkouts.filter((w) => w.type === 'run').reduce((a, w) => a + w.distance_m, 0);

	return {
		from,
		to,
		range: opts.range,
		source: opts.source,
		unit: opts.unit,
		availableSources,
		totals: {
			days: mergedDaily.length,
			worn_days: wornDays,
			runs: dedupedWorkouts.filter((w) => w.type === 'run').length,
			workouts: dedupedWorkouts.length,
			distance_m: Math.round(totalDistanceM),
			run_distance_m: Math.round(totalRunDistM),
			steps: totalSteps,
			avg_daily_steps: wornDays > 0 ? Math.round(totalSteps / wornDays) : 0,
			active_zone_minutes: totalAzm,
			avg_daily_azm: wornDays > 0 ? Math.round(totalAzm / wornDays) : 0
		},
		consistency: baseVm.consistency,
		vitals: {
			range_avg_rhr: avg(rangeVitals.map((x) => x.resting_hr), 1),
			range_avg_hrv: avg(rangeVitals.map((x) => x.hrv_ms), 1),
			range_avg_spo2: avg(rangeVitals.map((x) => x.spo2_pct), 1),
			range_avg_vo2: avg(rangeVitals.map((x) => x.vo2_max), 1),
			range_avg_resp_rate: avg(rangeVitals.map((x) => x.respiratory_rate), 1),
			range_avg_active_kcal: avg(rangeVitals.map((x) => x.active_kcal), 0),
			latest_weight_kg: [...rangeVitals].reverse().find((x) => x.weight_kg !== null)?.weight_kg ?? null,
			rhr_7d: rhr7,
			rhr_30d: rhr30,
			rhr_delta: delta(rhr7, rhr30, 1),
			hrv_7d: hrv7,
			hrv_30d: hrv30,
			hrv_delta: delta(hrv7, hrv30, 1),
			vo2_7d: vo27,
			vo2_30d: vo230,
			vo2_delta: delta(vo27, vo230, 1)
		},
		sleep: {
			nights: rangeSleep.length,
			avg_duration_sec: avg(rangeSleep.map((x) => x.duration_sec), 0),
			avg_efficiency_pct: avg(rangeSleep.map((x) => x.efficiency_pct), 0),
			sleep_7d_sec: sleep7,
			sleep_30d_sec: sleep30,
			sleep_delta_sec: delta(sleep7, sleep30, 0),
			efficiency_7d: eff7,
			efficiency_30d: eff30,
			efficiency_delta: delta(eff7, eff30, 0)
		},
		weekly: [...weeklyMap.values()].sort((a, b) => a.week.localeCompare(b.week)),
		monthly: [...monthlyMap.values()]
			.sort((a, b) => a.ym.localeCompare(b.ym))
			.map((m) => ({
				ym: m.ym,
				distance_m: Math.round(m.distance_m),
				avg_run_pace_sec_per_km: m.run_dist > 0 ? Math.round(m.run_dur / (m.run_dist / 1000)) : null,
				avg_run_hr: m.hr_count > 0 ? Math.round(m.hr_sum / m.hr_count) : null,
				efficiency_index: m.eff_count > 0 ? Math.round((m.eff_sum / m.eff_count) * 100) / 100 : null
			}))
	};
}
