import type { DailyActivityRow, DbClient } from './db/types';
import { normalizeWorkoutType } from './health';

const METERS_PER_MI = 1609.344;
const METERS_PER_KM = 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class IngestValidationError extends Error {
	status = 400;
	constructor(message: string) {
		super(message);
		this.name = 'IngestValidationError';
	}
}

export interface IngestDayInput {
	date: string;
	steps?: number;
	distance_m?: number;
	floors?: number;
	active_zone_minutes?: number;
	worn?: 0 | 1;
}

export interface IngestWorkoutInput {
	id: string;
	type: string;
	date: string;
	start_time: string;
	duration_sec: number;
	distance_m: number;
	avg_hr: number | null;
	active_zone_minutes: number;
	avg_pace_sec_per_km: number | null;
}

export interface ParsedIngest {
	source: string;
	days: IngestDayInput[];
	workouts: IngestWorkoutInput[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function toFiniteNumber(raw: unknown): number | undefined {
	if (raw === undefined || raw === null || raw === '') return undefined;
	if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) return undefined;
		const n = Number(trimmed);
		return Number.isFinite(n) ? n : undefined;
	}
	return undefined;
}

function quantityToNumber(raw: unknown): { value: number; unit?: string } | undefined {
	const direct = toFiniteNumber(raw);
	if (direct !== undefined) return { value: direct };
	if (isRecord(raw)) {
		const qty = toFiniteNumber(raw.qty ?? raw.value);
		if (qty !== undefined) {
			const unit = typeof raw.units === 'string' ? raw.units : typeof raw.unit === 'string' ? raw.unit : undefined;
			return { value: qty, unit };
		}
	}
	return undefined;
}

function distanceToMeters(value: number, unit?: string): number {
	const u = (unit ?? 'm').trim().toLowerCase();
	if (u === 'mi' || u === 'mile' || u === 'miles') return value * METERS_PER_MI;
	if (u === 'km' || u === 'kilometer' || u === 'kilometers') return value * METERS_PER_KM;
	if (u === 'yd' || u === 'yard' || u === 'yards') return value * 0.9144;
	if (u === 'ft' || u === 'foot' || u === 'feet') return value * 0.3048;
	return value;
}

function durationToSeconds(value: number, unit?: string): number {
	const u = (unit ?? 's').trim().toLowerCase();
	if (u === 'hr' || u === 'h' || u === 'hour' || u === 'hours') return value * 3600;
	if (u === 'min' || u === 'm' || u === 'minute' || u === 'minutes') return value * 60;
	return value;
}

function normalizeTimestamp(raw: string): string {
	const trimmed = raw.trim();
	// Convert Health Auto Export format "2026-12-21 07:15:00 -0800" -> "2026-12-21T07:15:00-08:00"
	const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:\s*([+-]\d{2}):?(\d{2})|\s*(Z))?$/i);
	if (match) {
		const [, date, time, tzH, tzM, z] = match;
		if (z) return `${date}T${time}Z`;
		if (tzH && tzM) return `${date}T${time}${tzH}:${tzM}`;
		return `${date}T${time}Z`;
	}
	return trimmed;
}

export function sanitizeSource(raw: unknown, fallback = 'apple'): string {
	const clean = (value: unknown): string => {
		if (typeof value !== 'string') return '';
		return value
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, '-')
			.replace(/^[-_]+|[-_]+$/g, '')
			.slice(0, 24);
	};
	const candidate = clean(raw);
	if (candidate && candidate !== 'all') return candidate;
	const fb = clean(fallback);
	return fb && fb !== 'all' ? fb : 'apple';
}

function buildWorkoutId(source: string, type: string, startTime: string, rawId: unknown): string {
	const prefix = `${source}:`;
	if (typeof rawId === 'string' && rawId.trim()) {
		const cleaned = rawId.trim().replace(/[^a-zA-Z0-9:_-]/g, '_');
		return cleaned.startsWith(prefix) ? cleaned : `${prefix}${cleaned}`;
	}
	return `${prefix}${type}:${startTime}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
}

function extractNativeDistanceMeters(raw: Record<string, unknown>): number | undefined {
	const m = toFiniteNumber(raw.distance_m);
	if (m !== undefined) return Math.max(0, Math.round(m * 100) / 100);
	const km = toFiniteNumber(raw.distance_km);
	if (km !== undefined) return Math.max(0, Math.round(km * METERS_PER_KM * 100) / 100);
	const mi = toFiniteNumber(raw.distance_mi);
	if (mi !== undefined) return Math.max(0, Math.round(mi * METERS_PER_MI * 100) / 100);
	return undefined;
}

function extractNativeAzm(raw: Record<string, unknown>): number | undefined {
	const v = toFiniteNumber(raw.active_zone_minutes ?? raw.active_minutes ?? raw.exercise_minutes);
	return v !== undefined ? Math.max(0, Math.round(v)) : undefined;
}

function parseNativeDay(raw: unknown, index: number): IngestDayInput {
	if (!isRecord(raw)) {
		throw new IngestValidationError(`days[${index}] must be an object.`);
	}
	const date = typeof raw.date === 'string' ? raw.date.trim() : '';
	if (!ISO_DATE_RE.test(date)) {
		throw new IngestValidationError(`days[${index}].date must be YYYY-MM-DD.`);
	}

	const day: IngestDayInput = { date };
	const steps = toFiniteNumber(raw.steps);
	if (steps !== undefined) day.steps = Math.max(0, Math.round(steps));

	const dist = extractNativeDistanceMeters(raw);
	if (dist !== undefined) day.distance_m = dist;

	const floors = toFiniteNumber(raw.floors);
	if (floors !== undefined) day.floors = Math.max(0, Math.round(floors * 10) / 10);

	const azm = extractNativeAzm(raw);
	if (azm !== undefined) day.active_zone_minutes = azm;

	if (raw.worn !== undefined && raw.worn !== null) {
		day.worn = raw.worn === true || raw.worn === 1 || raw.worn === '1' || raw.worn === 'true' ? 1 : 0;
	}
	return day;
}

function parseNativeWorkout(raw: unknown, source: string, index: number): IngestWorkoutInput {
	if (!isRecord(raw)) {
		throw new IngestValidationError(`workouts[${index}] must be an object.`);
	}
	const rawStart = typeof raw.start_time === 'string' ? raw.start_time : '';
	if (!rawStart.trim()) {
		throw new IngestValidationError(`workouts[${index}].start_time is required.`);
	}
	const startTime = normalizeTimestamp(rawStart);
	const startMs = Date.parse(startTime);
	if (!Number.isFinite(startMs)) {
		throw new IngestValidationError(`workouts[${index}].start_time is not a valid timestamp.`);
	}

	const rawDate = typeof raw.date === 'string' ? raw.date.trim() : startTime.slice(0, 10);
	if (!ISO_DATE_RE.test(rawDate)) {
		throw new IngestValidationError(`workouts[${index}].date must be YYYY-MM-DD.`);
	}

	const type = normalizeWorkoutType(typeof raw.type === 'string' ? raw.type : 'act');

	let durationSec: number | undefined;
	const rawDurSec = toFiniteNumber(raw.duration_sec);
	const rawDurMin = toFiniteNumber(raw.duration_min);
	if (rawDurSec !== undefined) {
		durationSec = Math.max(0, Math.round(rawDurSec));
	} else if (rawDurMin !== undefined) {
		durationSec = Math.max(0, Math.round(rawDurMin * 60));
	} else if (typeof raw.end_time === 'string' && raw.end_time.trim()) {
		const endMs = Date.parse(normalizeTimestamp(raw.end_time));
		if (Number.isFinite(endMs) && endMs >= startMs) {
			durationSec = Math.round((endMs - startMs) / 1000);
		}
	}

	const distanceM = extractNativeDistanceMeters(raw) ?? 0;
	const dur = durationSec ?? 0;
	const avgHrRaw = toFiniteNumber(raw.avg_hr);
	const avgHr = avgHrRaw !== undefined && avgHrRaw > 0 ? Math.round(avgHrRaw) : null;
	const azm = extractNativeAzm(raw) ?? 0;
	const explicitPace = toFiniteNumber(raw.avg_pace_sec_per_km);
	const avgPace =
		explicitPace !== undefined && explicitPace > 0
			? Math.round(explicitPace)
			: distanceM >= 100 && dur > 0
				? Math.round(dur / (distanceM / METERS_PER_KM))
				: null;

	return {
		id: buildWorkoutId(source, type, startTime, raw.id),
		type,
		date: rawDate,
		start_time: startTime,
		duration_sec: dur,
		distance_m: distanceM,
		avg_hr: avgHr,
		active_zone_minutes: azm,
		avg_pace_sec_per_km: avgPace
	};
}

function parseHealthAutoExport(body: Record<string, unknown>, source: string): ParsedIngest {
	const data = body.data as Record<string, unknown>;
	const dayMap = new Map<string, IngestDayInput>();
	const ensureDay = (date: string): IngestDayInput => {
		let d = dayMap.get(date);
		if (!d) {
			d = { date };
			dayMap.set(date, d);
		}
		return d;
	};

	if (Array.isArray(data.metrics)) {
		for (const metric of data.metrics) {
			if (!isRecord(metric)) continue;
			const name = typeof metric.name === 'string' ? metric.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') : '';
			const metricUnits = typeof metric.units === 'string' ? metric.units : undefined;
			if (!Array.isArray(metric.data)) continue;

			let kind: 'steps' | 'distance' | 'floors' | 'azm' | null = null;
			if (name === 'step_count' || name === 'steps') kind = 'steps';
			else if (name === 'walking_running_distance' || name === 'distance_walking_running' || name === 'distance') kind = 'distance';
			else if (name === 'flights_climbed' || name === 'floors') kind = 'floors';
			else if (name === 'apple_exercise_time' || name === 'exercise_time' || name === 'active_zone_minutes') kind = 'azm';
			if (!kind) continue;

			for (const sample of metric.data) {
				if (!isRecord(sample)) continue;
				const dateStr = typeof sample.date === 'string' ? sample.date.trim().slice(0, 10) : '';
				if (!ISO_DATE_RE.test(dateStr)) continue;
				const qty = toFiniteNumber(sample.qty ?? sample.value);
				if (qty === undefined) continue;
				const d = ensureDay(dateStr);
				if (kind === 'steps') {
					d.steps = Math.max(0, Math.round((d.steps ?? 0) + qty));
				} else if (kind === 'distance') {
					d.distance_m = Math.max(0, Math.round(((d.distance_m ?? 0) + distanceToMeters(qty, metricUnits)) * 100) / 100);
				} else if (kind === 'floors') {
					d.floors = Math.max(0, Math.round(((d.floors ?? 0) + qty) * 10) / 10);
				} else if (kind === 'azm') {
					const mins = durationToSeconds(qty, metricUnits ?? 'min') / 60;
					d.active_zone_minutes = Math.max(0, Math.round((d.active_zone_minutes ?? 0) + mins));
				}
			}
		}
	}

	const workouts: IngestWorkoutInput[] = [];
	if (Array.isArray(data.workouts)) {
		for (const w of data.workouts) {
			if (!isRecord(w)) continue;
			const rawStart = typeof w.start === 'string' ? w.start : typeof w.start_time === 'string' ? w.start_time : '';
			if (!rawStart.trim()) continue;
			const startTime = normalizeTimestamp(rawStart);
			const startMs = Date.parse(startTime);
			if (!Number.isFinite(startMs)) continue;

			const date = rawStart.trim().slice(0, 10);
			if (!ISO_DATE_RE.test(date)) continue;

			const type = normalizeWorkoutType(typeof w.name === 'string' ? w.name : typeof w.type === 'string' ? w.type : 'act');

			let durationSec = 0;
			const durQty = quantityToNumber(w.duration);
			if (durQty !== undefined) {
				durationSec = Math.max(0, Math.round(durationToSeconds(durQty.value, durQty.unit ?? 's')));
			} else if (typeof w.end === 'string' && w.end.trim()) {
				const endMs = Date.parse(normalizeTimestamp(w.end));
				if (Number.isFinite(endMs) && endMs >= startMs) {
					durationSec = Math.round((endMs - startMs) / 1000);
				}
			}

			const distQty = quantityToNumber(w.distance);
			const distanceM = distQty ? Math.max(0, Math.round(distanceToMeters(distQty.value, distQty.unit) * 100) / 100) : 0;

			let avgHr: number | null = null;
			const directAvg = quantityToNumber(w.avgHeartRate);
			const nestedAvg = isRecord(w.heartRate) ? quantityToNumber(w.heartRate.avg) : undefined;
			if (directAvg && directAvg.value > 0) {
				avgHr = Math.round(directAvg.value);
			} else if (nestedAvg && nestedAvg.value > 0) {
				avgHr = Math.round(nestedAvg.value);
			} else if (Array.isArray(w.heartRateData)) {
				const samples = w.heartRateData
					.map((pt) => (isRecord(pt) ? toFiniteNumber(pt.Avg ?? pt.avg ?? pt.qty ?? pt.value) : undefined))
					.filter((v): v is number => v !== undefined && v > 0);
				if (samples.length > 0) {
					avgHr = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
				}
			}

			const azm = 0;
			const avgPace =
				distanceM >= 100 && durationSec > 0 ? Math.round(durationSec / (distanceM / METERS_PER_KM)) : null;

			workouts.push({
				id: buildWorkoutId(source, type, startTime, w.id),
				type,
				date,
				start_time: startTime,
				duration_sec: durationSec,
				distance_m: distanceM,
				avg_hr: avgHr,
				active_zone_minutes: azm,
				avg_pace_sec_per_km: avgPace
			});
		}
	}

	const days = [...dayMap.values()];
	if (days.length === 0 && workouts.length === 0) {
		throw new IngestValidationError('No supported daily metrics or workouts found in Health Auto Export payload.');
	}

	return { source, days, workouts };
}

export function parseIngestPayload(body: unknown, sourceOverride?: string): ParsedIngest {
	if (!isRecord(body)) {
		throw new IngestValidationError('Request body must be a JSON object.');
	}
	const source = sanitizeSource(sourceOverride ?? body.source, 'apple');

	if (isRecord(body.data) && (Array.isArray(body.data.metrics) || Array.isArray(body.data.workouts))) {
		return parseHealthAutoExport(body, source);
	}

	const rawDays: unknown[] = [];
	if (Array.isArray(body.days)) rawDays.push(...body.days);
	else if (body.day !== undefined) rawDays.push(body.day);

	const rawWorkouts: unknown[] = [];
	if (Array.isArray(body.workouts)) rawWorkouts.push(...body.workouts);
	else if (body.workout !== undefined) rawWorkouts.push(body.workout);

	const days = rawDays.map((d, i) => parseNativeDay(d, i));
	const workouts = rawWorkouts.map((w, i) => parseNativeWorkout(w, source, i));

	if (days.length === 0 && workouts.length === 0) {
		throw new IngestValidationError('Payload must include at least one day/days or workout/workouts entry.');
	}

	return { source, days, workouts };
}

export async function applyIngest(
	db: DbClient,
	payload: ParsedIngest
): Promise<{ source: string; daysIngested: number; workoutsIngested: number }> {
	const nowIso = new Date().toISOString();

	for (const d of payload.days) {
		const existingRows = await db.query<DailyActivityRow>(
			'SELECT source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at FROM daily_activity WHERE source = ? AND date = ? LIMIT 1',
			[payload.source, d.date]
		);
		const existing = existingRows[0];

		const steps = d.steps !== undefined ? d.steps : (existing?.steps ?? 0);
		const distanceM = d.distance_m !== undefined ? d.distance_m : (existing?.distance_m ?? 0);
		const floors = d.floors !== undefined ? d.floors : (existing?.floors ?? 0);
		const azm = d.active_zone_minutes !== undefined ? d.active_zone_minutes : (existing?.active_zone_minutes ?? 0);
		const worn =
			d.worn !== undefined
				? d.worn
				: steps > 0 || distanceM > 0 || floors > 0 || azm > 0
					? 1
					: (existing?.worn ?? 0);

		await db.execute(
			`INSERT INTO daily_activity (source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(source, date) DO UPDATE SET
			   steps = excluded.steps,
			   distance_m = excluded.distance_m,
			   floors = excluded.floors,
			   active_zone_minutes = excluded.active_zone_minutes,
			   worn = excluded.worn,
			   synced_at = excluded.synced_at`,
			[payload.source, d.date, steps, distanceM, floors, azm, worn, nowIso]
		);
	}

	for (const w of payload.workouts) {
		await db.execute(
			`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET
			   source = excluded.source,
			   type = excluded.type,
			   date = excluded.date,
			   start_time = excluded.start_time,
			   duration_sec = excluded.duration_sec,
			   distance_m = excluded.distance_m,
			   avg_hr = excluded.avg_hr,
			   active_zone_minutes = excluded.active_zone_minutes,
			   avg_pace_sec_per_km = excluded.avg_pace_sec_per_km,
			   synced_at = excluded.synced_at`,
			[
				w.id,
				payload.source,
				w.type,
				w.date,
				w.start_time,
				w.duration_sec,
				w.distance_m,
				w.avg_hr,
				w.active_zone_minutes,
				w.avg_pace_sec_per_km,
				nowIso
			]
		);
	}

	await db.execute(
		'INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
		['last_ingest_at', nowIso, nowIso]
	);
	await db.execute(
		'INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
		['demo_mode', 'false', nowIso]
	);

	return {
		source: payload.source,
		daysIngested: payload.days.length,
		workoutsIngested: payload.workouts.length
	};
}
