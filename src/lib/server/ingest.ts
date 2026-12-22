import { normalizeDeviceSource } from '#lib/sources';
import type {
	DailyActivityRow,
	DailyVitalsRow,
	DbClient,
	HrZones,
	SleepSessionRow,
	SleepStageInterval,
	SleepStageType,
	WorkoutDetailRow,
	WorkoutSample,
	WorkoutSplit
} from './db/types';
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
	source?: string;
	date: string;
	steps?: number;
	distance_m?: number;
	floors?: number;
	active_zone_minutes?: number;
	worn?: 0 | 1;
}

export interface IngestVitalsInput {
	source?: string;
	date: string;
	resting_hr?: number | null;
	hrv_ms?: number | null;
	spo2_pct?: number | null;
	vo2_max?: number | null;
	respiratory_rate?: number | null;
	active_kcal?: number | null;
	total_kcal?: number | null;
	weight_kg?: number | null;
}

export interface IngestSleepInput {
	source?: string;
	id: string;
	date: string;
	start_time: string;
	end_time: string;
	duration_sec: number;
	in_bed_sec: number;
	deep_sec: number;
	rem_sec: number;
	light_sec: number;
	awake_sec: number;
	efficiency_pct: number | null;
	stages: SleepStageInterval[] | null;
}

export interface IngestWorkoutDetailInput {
	calories_kcal?: number | null;
	elevation_m?: number | null;
	avg_cadence?: number | null;
	avg_stride_m?: number | null;
	max_hr?: number | null;
	hr_zones?: HrZones | null;
	splits?: WorkoutSplit[] | null;
	samples?: WorkoutSample[] | null;
}

export interface IngestWorkoutInput {
	source?: string;
	id: string;
	type: string;
	date: string;
	start_time: string;
	duration_sec: number;
	distance_m: number;
	avg_hr: number | null;
	active_zone_minutes: number;
	avg_pace_sec_per_km: number | null;
	detail?: IngestWorkoutDetailInput;
}

export interface ParsedIngest {
	source: string;
	days: IngestDayInput[];
	vitals: IngestVitalsInput[];
	sleep: IngestSleepInput[];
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

function energyToKcal(value: number, unit?: string): number {
	const u = (unit ?? 'kcal').trim().toLowerCase();
	if (u === 'kj' || u === 'kilojoule' || u === 'kilojoules') return value / 4.184;
	if (u === 'j' || u === 'joule' || u === 'joules') return value / 4184;
	return value;
}

function weightToKg(value: number, unit?: string): number {
	const u = (unit ?? 'kg').trim().toLowerCase();
	if (u === 'lb' || u === 'lbs' || u === 'pound' || u === 'pounds') return value * 0.45359237;
	return value;
}

function normalizeTimestamp(raw: string): string {
	const trimmed = raw.trim();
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

function resolveItemSource(raw: Record<string, unknown>, defaultSource: string): string {
	const explicit =
		typeof raw.device === 'string' && raw.device.trim()
			? raw.device
			: typeof raw.source === 'string' && raw.source.trim()
				? raw.source
				: undefined;
	return explicit !== undefined ? normalizeDeviceSource(explicit, defaultSource) : defaultSource;
}

function buildNamespacedId(source: string, fallbackPrefix: string, startTime: string, rawId: unknown): string {
	const prefix = `${source}:`;
	if (typeof rawId === 'string' && rawId.trim()) {
		const cleaned = rawId.trim().replace(/[^a-zA-Z0-9:_-]/g, '_');
		return cleaned.startsWith(prefix) ? cleaned : `${prefix}${cleaned}`;
	}
	return `${prefix}${fallbackPrefix}:${startTime}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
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

function extractVitalsFields(raw: Record<string, unknown>): Omit<IngestVitalsInput, 'date'> | null {
	const out: Omit<IngestVitalsInput, 'date'> = {};
	let hasAny = false;

	const rhr = toFiniteNumber(raw.resting_hr);
	if (rhr !== undefined && rhr > 0) {
		out.resting_hr = Math.round(rhr);
		hasAny = true;
	}
	const hrv = toFiniteNumber(raw.hrv_ms ?? raw.hrv);
	if (hrv !== undefined && hrv > 0) {
		out.hrv_ms = Math.round(hrv * 10) / 10;
		hasAny = true;
	}
	const spo2 = toFiniteNumber(raw.spo2_pct ?? raw.spo2);
	if (spo2 !== undefined && spo2 > 0) {
		out.spo2_pct = Math.round((spo2 <= 1 ? spo2 * 100 : spo2) * 10) / 10;
		hasAny = true;
	}
	const vo2 = toFiniteNumber(raw.vo2_max);
	if (vo2 !== undefined && vo2 > 0) {
		out.vo2_max = Math.round(vo2 * 10) / 10;
		hasAny = true;
	}
	const resp = toFiniteNumber(raw.respiratory_rate);
	if (resp !== undefined && resp > 0) {
		out.respiratory_rate = Math.round(resp * 10) / 10;
		hasAny = true;
	}
	const activeKcal = toFiniteNumber(raw.active_kcal);
	if (activeKcal !== undefined && activeKcal >= 0) {
		out.active_kcal = Math.round(activeKcal);
		hasAny = true;
	}
	const totalKcal = toFiniteNumber(raw.total_kcal);
	if (totalKcal !== undefined && totalKcal >= 0) {
		out.total_kcal = Math.round(totalKcal);
		hasAny = true;
	}
	const weightKg = toFiniteNumber(raw.weight_kg);
	const weightLb = toFiniteNumber(raw.weight_lb ?? raw.weight_lbs);
	if (weightKg !== undefined && weightKg > 0) {
		out.weight_kg = Math.round(weightKg * 100) / 100;
		hasAny = true;
	} else if (weightLb !== undefined && weightLb > 0) {
		out.weight_kg = Math.round(weightToKg(weightLb, 'lb') * 100) / 100;
		hasAny = true;
	}
	return hasAny ? out : null;
}

function normalizeSleepStage(raw: unknown): SleepStageType | null {
	if (typeof raw !== 'string') return null;
	const s = raw.trim().toLowerCase();
	if (s.includes('deep')) return 'deep';
	if (s.includes('rem')) return 'rem';
	if (s.includes('awake') || s === 'wake' || s === 'out_of_bed') return 'awake';
	if (s.includes('light') || s.includes('core') || s.includes('asleep') || s === 'sleeping') return 'light';
	return null;
}

function parseNativeDay(raw: unknown, defaultSource: string, index: number): { day: IngestDayInput | null; vital: IngestVitalsInput | null } {
	if (!isRecord(raw)) {
		throw new IngestValidationError(`days[${index}] must be an object.`);
	}
	const date = typeof raw.date === 'string' ? raw.date.trim() : '';
	if (!ISO_DATE_RE.test(date)) {
		throw new IngestValidationError(`days[${index}].date must be YYYY-MM-DD.`);
	}

	const itemSource = resolveItemSource(raw, defaultSource);
	const day: IngestDayInput = itemSource !== defaultSource ? { source: itemSource, date } : { date };
	let hasDayField = false;

	const steps = toFiniteNumber(raw.steps);
	if (steps !== undefined) {
		day.steps = Math.max(0, Math.round(steps));
		hasDayField = true;
	}
	const dist = extractNativeDistanceMeters(raw);
	if (dist !== undefined) {
		day.distance_m = dist;
		hasDayField = true;
	}
	const floors = toFiniteNumber(raw.floors);
	if (floors !== undefined) {
		day.floors = Math.max(0, Math.round(floors * 10) / 10);
		hasDayField = true;
	}
	const azm = extractNativeAzm(raw);
	if (azm !== undefined) {
		day.active_zone_minutes = azm;
		hasDayField = true;
	}
	if (raw.worn !== undefined && raw.worn !== null) {
		day.worn = raw.worn === true || raw.worn === 1 || raw.worn === '1' || raw.worn === 'true' ? 1 : 0;
		hasDayField = true;
	}

	const vitalFields = extractVitalsFields(raw);
	const vital: IngestVitalsInput | null = vitalFields
		? itemSource !== defaultSource
			? { source: itemSource, date, ...vitalFields }
			: { date, ...vitalFields }
		: null;
	return {
		day: hasDayField ? day : null,
		vital
	};
}

function parseNativeVital(raw: unknown, defaultSource: string, index: number): IngestVitalsInput {
	if (!isRecord(raw)) {
		throw new IngestValidationError(`vitals[${index}] must be an object.`);
	}
	const date = typeof raw.date === 'string' ? raw.date.trim() : '';
	if (!ISO_DATE_RE.test(date)) {
		throw new IngestValidationError(`vitals[${index}].date must be YYYY-MM-DD.`);
	}
	const fields = extractVitalsFields(raw);
	if (!fields) {
		throw new IngestValidationError(`vitals[${index}] must include at least one vital metric.`);
	}
	const itemSource = resolveItemSource(raw, defaultSource);
	return itemSource !== defaultSource ? { source: itemSource, date, ...fields } : { date, ...fields };
}

function parseDurationField(raw: Record<string, unknown>, secKey: string, minKey: string): number {
	const sec = toFiniteNumber(raw[secKey]);
	if (sec !== undefined) return Math.max(0, Math.round(sec));
	const min = toFiniteNumber(raw[minKey]);
	if (min !== undefined) return Math.max(0, Math.round(min * 60));
	return 0;
}

function parseNativeSleep(raw: unknown, defaultSource: string, index: number): IngestSleepInput {
	if (!isRecord(raw)) {
		throw new IngestValidationError(`sleep[${index}] must be an object.`);
	}
	const rawStart = typeof raw.start_time === 'string' ? raw.start_time : '';
	const rawEnd = typeof raw.end_time === 'string' ? raw.end_time : '';
	if (!rawStart.trim() || !rawEnd.trim()) {
		throw new IngestValidationError(`sleep[${index}].start_time and end_time are required.`);
	}
	const startTime = normalizeTimestamp(rawStart);
	const endTime = normalizeTimestamp(rawEnd);
	const startMs = Date.parse(startTime);
	const endMs = Date.parse(endTime);
	if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
		throw new IngestValidationError(`sleep[${index}] has invalid start_time/end_time.`);
	}

	const rawDate = typeof raw.date === 'string' ? raw.date.trim() : rawEnd.trim().slice(0, 10);
	if (!ISO_DATE_RE.test(rawDate)) {
		throw new IngestValidationError(`sleep[${index}].date must be YYYY-MM-DD.`);
	}

	const stages: SleepStageInterval[] = [];
	let deepSec = parseDurationField(raw, 'deep_sec', 'deep_min');
	let remSec = parseDurationField(raw, 'rem_sec', 'rem_min');
	let lightSec = parseDurationField(raw, 'light_sec', 'light_min');
	let awakeSec = parseDurationField(raw, 'awake_sec', 'awake_min');

	if (Array.isArray(raw.stages)) {
		let sDeep = 0;
		let sRem = 0;
		let sLight = 0;
		let sAwake = 0;
		for (const item of raw.stages) {
			if (!isRecord(item)) continue;
			const st = normalizeSleepStage(item.stage ?? item.type);
			const stStartRaw = typeof item.start_time === 'string' ? item.start_time : typeof item.start === 'string' ? item.start : '';
			const stEndRaw = typeof item.end_time === 'string' ? item.end_time : typeof item.end === 'string' ? item.end : '';
			if (!st || !stStartRaw || !stEndRaw) continue;
			const stStart = normalizeTimestamp(stStartRaw);
			const stEnd = normalizeTimestamp(stEndRaw);
			const dur =
				toFiniteNumber(item.duration_sec) !== undefined
					? Math.max(0, Math.round(toFiniteNumber(item.duration_sec)!))
					: Math.max(0, Math.round((Date.parse(stEnd) - Date.parse(stStart)) / 1000));
			if (dur <= 0) continue;
			stages.push({ stage: st, start_time: stStart, end_time: stEnd, duration_sec: dur });
			if (st === 'deep') sDeep += dur;
			else if (st === 'rem') sRem += dur;
			else if (st === 'light') sLight += dur;
			else sAwake += dur;
		}
		if (deepSec === 0 && remSec === 0 && lightSec === 0 && awakeSec === 0 && stages.length > 0) {
			deepSec = sDeep;
			remSec = sRem;
			lightSec = sLight;
			awakeSec = sAwake;
		}
	}

	const spanSec = Math.round((endMs - startMs) / 1000);
	const inBedSec = parseDurationField(raw, 'in_bed_sec', 'in_bed_min') || spanSec;
	const explicitDur = parseDurationField(raw, 'duration_sec', 'duration_min');
	const asleepFromStages = deepSec + remSec + lightSec;
	const durationSec = explicitDur > 0 ? explicitDur : asleepFromStages > 0 ? asleepFromStages : Math.max(0, inBedSec - awakeSec);

	const effRaw = toFiniteNumber(raw.efficiency_pct);
	const efficiencyPct =
		effRaw !== undefined
			? Math.max(0, Math.min(100, Math.round(effRaw)))
			: inBedSec > 0
				? Math.max(0, Math.min(100, Math.round((durationSec / inBedSec) * 100)))
				: null;

	const itemSource = resolveItemSource(raw, defaultSource);
	const parsed: IngestSleepInput = {
		id: buildNamespacedId(itemSource, 'sleep', startTime, raw.id),
		date: rawDate,
		start_time: startTime,
		end_time: endTime,
		duration_sec: durationSec,
		in_bed_sec: inBedSec,
		deep_sec: deepSec,
		rem_sec: remSec,
		light_sec: lightSec,
		awake_sec: awakeSec,
		efficiency_pct: efficiencyPct,
		stages: stages.length > 0 ? stages : null
	};
	if (itemSource !== defaultSource) parsed.source = itemSource;
	return parsed;
}

function parseWorkoutDetail(raw: Record<string, unknown>): IngestWorkoutDetailInput | undefined {
	const detail: IngestWorkoutDetailInput = {};
	let hasAny = false;

	const kcal = toFiniteNumber(raw.calories_kcal ?? raw.calories);
	if (kcal !== undefined && kcal >= 0) {
		detail.calories_kcal = Math.round(kcal);
		hasAny = true;
	}
	const elev = toFiniteNumber(raw.elevation_m ?? raw.elevation_gain_m);
	if (elev !== undefined && elev >= 0) {
		detail.elevation_m = Math.round(elev * 10) / 10;
		hasAny = true;
	}
	const cad = toFiniteNumber(raw.avg_cadence ?? raw.cadence);
	if (cad !== undefined && cad > 0) {
		detail.avg_cadence = Math.round(cad);
		hasAny = true;
	}
	const stride = toFiniteNumber(raw.avg_stride_m);
	if (stride !== undefined && stride > 0) {
		detail.avg_stride_m = Math.round(stride * 100) / 100;
		hasAny = true;
	}
	const maxHr = toFiniteNumber(raw.max_hr);
	if (maxHr !== undefined && maxHr > 0) {
		detail.max_hr = Math.round(maxHr);
		hasAny = true;
	}
	if (isRecord(raw.hr_zones)) {
		detail.hr_zones = {
			z1_sec: Math.max(0, Math.round(toFiniteNumber(raw.hr_zones.z1_sec) ?? 0)),
			z2_sec: Math.max(0, Math.round(toFiniteNumber(raw.hr_zones.z2_sec) ?? 0)),
			z3_sec: Math.max(0, Math.round(toFiniteNumber(raw.hr_zones.z3_sec) ?? 0)),
			z4_sec: Math.max(0, Math.round(toFiniteNumber(raw.hr_zones.z4_sec) ?? 0)),
			z5_sec: Math.max(0, Math.round(toFiniteNumber(raw.hr_zones.z5_sec) ?? 0))
		};
		hasAny = true;
	}
	if (Array.isArray(raw.splits)) {
		const splits: WorkoutSplit[] = [];
		for (let i = 0; i < raw.splits.length; i++) {
			const sp = raw.splits[i];
			if (!isRecord(sp)) continue;
			const distM = Math.max(0, toFiniteNumber(sp.distance_m) ?? 0);
			const durSec = Math.max(0, Math.round(toFiniteNumber(sp.duration_sec) ?? 0));
			splits.push({
				index: Math.round(toFiniteNumber(sp.index) ?? i + 1),
				distance_m: distM,
				duration_sec: durSec,
				avg_pace_sec_per_km:
					toFiniteNumber(sp.avg_pace_sec_per_km) ??
					(distM >= 100 && durSec > 0 ? Math.round(durSec / (distM / METERS_PER_KM)) : null),
				avg_hr: toFiniteNumber(sp.avg_hr) ? Math.round(toFiniteNumber(sp.avg_hr)!) : null,
				elevation_m: toFiniteNumber(sp.elevation_m) ?? null
			});
		}
		if (splits.length > 0) {
			detail.splits = splits;
			hasAny = true;
		}
	}
	if (Array.isArray(raw.samples)) {
		const samples: WorkoutSample[] = [];
		for (const s of raw.samples.slice(0, 300)) {
			if (!isRecord(s)) continue;
			const t = toFiniteNumber(s.t);
			if (t === undefined) continue;
			samples.push({
				t: Math.max(0, Math.round(t)),
				hr: toFiniteNumber(s.hr) ? Math.round(toFiniteNumber(s.hr)!) : null,
				pace_sec_per_km: toFiniteNumber(s.pace_sec_per_km) ?? null,
				elev_m: toFiniteNumber(s.elev_m) ?? null,
				cadence: toFiniteNumber(s.cadence) ? Math.round(toFiniteNumber(s.cadence)!) : null
			});
		}
		if (samples.length > 0) {
			detail.samples = samples;
			hasAny = true;
		}
	}
	return hasAny ? detail : undefined;
}

function parseNativeWorkout(raw: unknown, defaultSource: string, index: number): IngestWorkoutInput[] {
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

	const primarySource = resolveItemSource(raw, defaultSource);
	const primary: IngestWorkoutInput = {
		id: buildNamespacedId(primarySource, type, startTime, raw.id),
		type,
		date: rawDate,
		start_time: startTime,
		duration_sec: dur,
		distance_m: distanceM,
		avg_hr: avgHr,
		active_zone_minutes: azm,
		avg_pace_sec_per_km: avgPace,
		detail: parseWorkoutDetail(raw)
	};
	if (primarySource !== defaultSource) primary.source = primarySource;

	const out: IngestWorkoutInput[] = [primary];

	if (Array.isArray(raw.sensor_tracks)) {
		for (const tr of raw.sensor_tracks) {
			if (!isRecord(tr)) continue;
			const trSource = resolveItemSource(tr, primarySource);
			if (trSource === primarySource) continue;
			const trDetail = parseWorkoutDetail(tr);
			const explicitTrHr = toFiniteNumber(tr.avg_hr);
			const sampleHrs = (trDetail?.samples ?? [])
				.map((s) => s.hr)
				.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
			const trAvgHr =
				explicitTrHr !== undefined && explicitTrHr > 0
					? Math.round(explicitTrHr)
					: sampleHrs.length > 0
						? Math.round(sampleHrs.reduce((a, b) => a + b, 0) / sampleHrs.length)
						: null;
			out.push({
				source: trSource,
				id: buildNamespacedId(trSource, type, startTime, tr.id ?? raw.id),
				type,
				date: rawDate,
				start_time: startTime,
				duration_sec: dur,
				distance_m: 0,
				avg_hr: trAvgHr,
				active_zone_minutes: 0,
				avg_pace_sec_per_km: null,
				detail: trDetail
			});
		}
	}

	return out;
}

function parseHealthAutoExport(body: Record<string, unknown>, defaultSource: string): ParsedIngest {
	const data = body.data as Record<string, unknown>;
	const dayMap = new Map<string, IngestDayInput>();
	const vitalMap = new Map<string, IngestVitalsInput>();
	const sleep: IngestSleepInput[] = [];
	const basalByKey = new Map<string, number>();
	const rhrAcc = new Map<string, number[]>();
	const hrvAcc = new Map<string, number[]>();
	const spo2Acc = new Map<string, number[]>();
	const respAcc = new Map<string, number[]>();

	const keyOf = (src: string, date: string) => `${src}\0${date}`;
	const ensureDay = (src: string, date: string): IngestDayInput => {
		const k = keyOf(src, date);
		let d = dayMap.get(k);
		if (!d) {
			d = src !== defaultSource ? { source: src, date } : { date };
			dayMap.set(k, d);
		}
		return d;
	};
	const ensureVital = (src: string, date: string): IngestVitalsInput => {
		const k = keyOf(src, date);
		let v = vitalMap.get(k);
		if (!v) {
			v = src !== defaultSource ? { source: src, date } : { date };
			vitalMap.set(k, v);
		}
		return v;
	};
	const avgList = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;

	if (Array.isArray(data.metrics)) {
		for (const metric of data.metrics) {
			if (!isRecord(metric)) continue;
			const name = typeof metric.name === 'string' ? metric.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') : '';
			const metricUnits = typeof metric.units === 'string' ? metric.units : undefined;
			if (!Array.isArray(metric.data)) continue;

			if (name === 'sleep_analysis') {
				for (const sample of metric.data) {
					if (!isRecord(sample)) continue;
					const startRaw = typeof sample.sleepStart === 'string' ? sample.sleepStart : typeof sample.inBedStart === 'string' ? sample.inBedStart : '';
					const endRaw = typeof sample.sleepEnd === 'string' ? sample.sleepEnd : typeof sample.inBedEnd === 'string' ? sample.inBedEnd : '';
					if (!startRaw || !endRaw) continue;
					const startTime = normalizeTimestamp(startRaw);
					const endTime = normalizeTimestamp(endRaw);
					const date = endRaw.trim().slice(0, 10);
					if (!ISO_DATE_RE.test(date)) continue;
					const hrs = metricUnits?.toLowerCase().startsWith('min') ? 60 : 3600;
					const deepSec = Math.round((toFiniteNumber(sample.deep) ?? 0) * hrs);
					const remSec = Math.round((toFiniteNumber(sample.rem) ?? 0) * hrs);
					const lightSec = Math.round((toFiniteNumber(sample.core) ?? toFiniteNumber(sample.light) ?? 0) * hrs);
					const awakeSec = Math.round((toFiniteNumber(sample.awake) ?? 0) * hrs);
					const totalAsleep =
						toFiniteNumber(sample.totalSleep) !== undefined
							? Math.round(toFiniteNumber(sample.totalSleep)! * hrs)
							: toFiniteNumber(sample.asleep) !== undefined
								? Math.round(toFiniteNumber(sample.asleep)! * hrs)
								: deepSec + remSec + lightSec;
					const inBedSec =
						toFiniteNumber(sample.inBed) !== undefined
							? Math.round(toFiniteNumber(sample.inBed)! * hrs)
							: Math.max(totalAsleep + awakeSec, Math.round((Date.parse(endTime) - Date.parse(startTime)) / 1000));
					const itemSource = resolveItemSource(sample, defaultSource);
					const entry: IngestSleepInput = {
						id: buildNamespacedId(itemSource, 'sleep', startTime, sample.id),
						date,
						start_time: startTime,
						end_time: endTime,
						duration_sec: Math.max(0, totalAsleep),
						in_bed_sec: Math.max(0, inBedSec),
						deep_sec: Math.max(0, deepSec),
						rem_sec: Math.max(0, remSec),
						light_sec: Math.max(0, lightSec),
						awake_sec: Math.max(0, awakeSec),
						efficiency_pct: inBedSec > 0 ? Math.max(0, Math.min(100, Math.round((totalAsleep / inBedSec) * 100))) : null,
						stages: null
					};
					if (itemSource !== defaultSource) entry.source = itemSource;
					sleep.push(entry);
				}
				continue;
			}

			for (const sample of metric.data) {
				if (!isRecord(sample)) continue;
				const dateStr = typeof sample.date === 'string' ? sample.date.trim().slice(0, 10) : '';
				if (!ISO_DATE_RE.test(dateStr)) continue;
				const qty = toFiniteNumber(sample.qty ?? sample.value);
				if (qty === undefined) continue;
				const itemSource = resolveItemSource(sample, defaultSource);
				const k = keyOf(itemSource, dateStr);

				if (name === 'step_count' || name === 'steps') {
					const d = ensureDay(itemSource, dateStr);
					d.steps = Math.max(0, Math.round((d.steps ?? 0) + qty));
				} else if (name === 'walking_running_distance' || name === 'distance_walking_running' || name === 'distance') {
					const d = ensureDay(itemSource, dateStr);
					d.distance_m = Math.max(0, Math.round(((d.distance_m ?? 0) + distanceToMeters(qty, metricUnits)) * 100) / 100);
				} else if (name === 'flights_climbed' || name === 'floors') {
					const d = ensureDay(itemSource, dateStr);
					d.floors = Math.max(0, Math.round(((d.floors ?? 0) + qty) * 10) / 10);
				} else if (name === 'apple_exercise_time' || name === 'exercise_time' || name === 'active_zone_minutes') {
					const d = ensureDay(itemSource, dateStr);
					const mins = durationToSeconds(qty, metricUnits ?? 'min') / 60;
					d.active_zone_minutes = Math.max(0, Math.round((d.active_zone_minutes ?? 0) + mins));
				} else if (name === 'resting_heart_rate') {
					const list = rhrAcc.get(k) ?? [];
					list.push(qty);
					rhrAcc.set(k, list);
				} else if (name === 'heart_rate_variability') {
					const list = hrvAcc.get(k) ?? [];
					list.push(qty);
					hrvAcc.set(k, list);
				} else if (name === 'blood_oxygen_saturation' || name === 'oxygen_saturation') {
					const pct = qty <= 1 ? qty * 100 : qty;
					const list = spo2Acc.get(k) ?? [];
					list.push(pct);
					spo2Acc.set(k, list);
				} else if (name === 'vo2_max') {
					ensureVital(itemSource, dateStr).vo2_max = Math.round(qty * 10) / 10;
				} else if (name === 'respiratory_rate') {
					const list = respAcc.get(k) ?? [];
					list.push(qty);
					respAcc.set(k, list);
				} else if (name === 'active_energy') {
					const v = ensureVital(itemSource, dateStr);
					v.active_kcal = Math.max(0, Math.round((v.active_kcal ?? 0) + energyToKcal(qty, metricUnits)));
				} else if (name === 'basal_energy_burned') {
					basalByKey.set(k, (basalByKey.get(k) ?? 0) + energyToKcal(qty, metricUnits));
				} else if (name === 'weight_body_mass' || name === 'body_mass') {
					ensureVital(itemSource, dateStr).weight_kg = Math.round(weightToKg(qty, metricUnits) * 100) / 100;
				}
			}
		}
	}

	const splitKey = (k: string): [string, string] => {
		const sep = k.indexOf('\0');
		return [k.slice(0, sep), k.slice(sep + 1)];
	};
	for (const [k, list] of rhrAcc.entries()) {
		const [src, date] = splitKey(k);
		ensureVital(src, date).resting_hr = Math.round(avgList(list));
	}
	for (const [k, list] of hrvAcc.entries()) {
		const [src, date] = splitKey(k);
		ensureVital(src, date).hrv_ms = Math.round(avgList(list) * 10) / 10;
	}
	for (const [k, list] of spo2Acc.entries()) {
		const [src, date] = splitKey(k);
		ensureVital(src, date).spo2_pct = Math.round(avgList(list) * 10) / 10;
	}
	for (const [k, list] of respAcc.entries()) {
		const [src, date] = splitKey(k);
		ensureVital(src, date).respiratory_rate = Math.round(avgList(list) * 10) / 10;
	}
	for (const [k, basal] of basalByKey.entries()) {
		const [src, date] = splitKey(k);
		const v = ensureVital(src, date);
		v.total_kcal = Math.round((v.active_kcal ?? 0) + basal);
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
			const workoutSource = resolveItemSource(w, defaultSource);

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
			let maxHr: number | null = null;
			const directAvg = quantityToNumber(w.avgHeartRate);
			const nestedAvg = isRecord(w.heartRate) ? quantityToNumber(w.heartRate.avg) : undefined;
			const nestedMax = isRecord(w.heartRate) ? quantityToNumber(w.heartRate.max) : undefined;
			if (directAvg && directAvg.value > 0) avgHr = Math.round(directAvg.value);
			else if (nestedAvg && nestedAvg.value > 0) avgHr = Math.round(nestedAvg.value);
			if (nestedMax && nestedMax.value > 0) maxHr = Math.round(nestedMax.value);

			const hrBuckets = new Map<string, { avgs: number[]; maxes: number[]; samples: WorkoutSample[] }>();
			if (Array.isArray(w.heartRateData)) {
				for (const pt of w.heartRateData) {
					if (!isRecord(pt)) continue;
					const ptSrc = resolveItemSource(pt, workoutSource);
					let bucket = hrBuckets.get(ptSrc);
					if (!bucket) {
						bucket = { avgs: [], maxes: [], samples: [] };
						hrBuckets.set(ptSrc, bucket);
					}
					const avgVal = toFiniteNumber(pt.Avg ?? pt.avg ?? pt.qty ?? pt.value);
					const maxVal = toFiniteNumber(pt.Max ?? pt.max);
					if (avgVal !== undefined && avgVal > 0) bucket.avgs.push(avgVal);
					if (maxVal !== undefined && maxVal > 0) bucket.maxes.push(maxVal);
					if (typeof pt.date === 'string' && pt.date.trim() && avgVal !== undefined && avgVal > 0) {
						const ptMs = Date.parse(normalizeTimestamp(pt.date));
						if (Number.isFinite(ptMs)) {
							bucket.samples.push({
								t: Math.max(0, Math.round((ptMs - startMs) / 1000)),
								hr: Math.round(avgVal),
								pace_sec_per_km: null,
								elev_m: null,
								cadence: null
							});
						}
					}
				}
			}

			const primaryBucket = hrBuckets.get(workoutSource);
			if (primaryBucket) {
				if (avgHr === null && primaryBucket.avgs.length > 0) avgHr = Math.round(avgList(primaryBucket.avgs));
				if (maxHr === null && primaryBucket.maxes.length > 0) maxHr = Math.round(Math.max(...primaryBucket.maxes));
			} else if (hrBuckets.size > 0 && avgHr === null) {
				// Keep workout avgHr null when HR points belong exclusively to secondary sensors
			}

			const energyQty = quantityToNumber(w.activeEnergyBurned ?? w.activeEnergy);
			const elevQty = quantityToNumber(w.elevationUp ?? w.elevationGain);
			const detail: IngestWorkoutDetailInput = {};
			let hasDetail = false;
			if (energyQty && energyQty.value >= 0) {
				detail.calories_kcal = Math.round(energyToKcal(energyQty.value, energyQty.unit));
				hasDetail = true;
			}
			if (elevQty && elevQty.value >= 0) {
				detail.elevation_m = Math.round(distanceToMeters(elevQty.value, elevQty.unit ?? 'm') * 10) / 10;
				hasDetail = true;
			}
			if (maxHr !== null) {
				detail.max_hr = maxHr;
				hasDetail = true;
			}
			if (primaryBucket && primaryBucket.samples.length > 0) {
				detail.samples = primaryBucket.samples.sort((a, b) => a.t - b.t).slice(0, 300);
				hasDetail = true;
			}

			const avgPace =
				distanceM >= 100 && durationSec > 0 ? Math.round(durationSec / (distanceM / METERS_PER_KM)) : null;

			const primaryWorkout: IngestWorkoutInput = {
				id: buildNamespacedId(workoutSource, type, startTime, w.id),
				type,
				date,
				start_time: startTime,
				duration_sec: durationSec,
				distance_m: distanceM,
				avg_hr: avgHr,
				active_zone_minutes: 0,
				avg_pace_sec_per_km: avgPace,
				detail: hasDetail ? detail : undefined
			};
			if (workoutSource !== defaultSource) primaryWorkout.source = workoutSource;
			workouts.push(primaryWorkout);

			for (const [secSrc, bucket] of hrBuckets.entries()) {
				if (secSrc === workoutSource) continue;
				const secAvg = bucket.avgs.length > 0 ? Math.round(avgList(bucket.avgs)) : null;
				const secMax =
					bucket.maxes.length > 0
						? Math.round(Math.max(...bucket.maxes))
						: bucket.avgs.length > 0
							? Math.round(Math.max(...bucket.avgs))
							: null;
				const secDetail: IngestWorkoutDetailInput = {};
				let hasSecDetail = false;
				if (secMax !== null) {
					secDetail.max_hr = secMax;
					hasSecDetail = true;
				}
				if (bucket.samples.length > 0) {
					secDetail.samples = bucket.samples.sort((a, b) => a.t - b.t).slice(0, 300);
					hasSecDetail = true;
				}
				workouts.push({
					source: secSrc,
					id: buildNamespacedId(secSrc, type, startTime, w.id),
					type,
					date,
					start_time: startTime,
					duration_sec: durationSec,
					distance_m: 0,
					avg_hr: secAvg,
					active_zone_minutes: 0,
					avg_pace_sec_per_km: null,
					detail: hasSecDetail ? secDetail : undefined
				});
			}
		}
	}

	const days = [...dayMap.values()];
	const vitals = [...vitalMap.values()];
	if (days.length === 0 && vitals.length === 0 && sleep.length === 0 && workouts.length === 0) {
		throw new IngestValidationError('No supported metrics, sleep, or workouts found in Health Auto Export payload.');
	}

	return { source: defaultSource, days, vitals, sleep, workouts };
}

export function parseIngestPayload(body: unknown, sourceOverride?: string): ParsedIngest {
	if (!isRecord(body)) {
		throw new IngestValidationError('Request body must be a JSON object.');
	}
	const source =
		typeof sourceOverride === 'string' && sourceOverride.trim()
			? normalizeDeviceSource(sourceOverride, 'apple')
			: typeof body.device === 'string' && body.device.trim()
				? normalizeDeviceSource(body.device, 'apple')
				: normalizeDeviceSource(body.source, 'apple');

	if (isRecord(body.data) && (Array.isArray(body.data.metrics) || Array.isArray(body.data.workouts))) {
		return parseHealthAutoExport(body, source);
	}

	const rawDays: unknown[] = [];
	if (Array.isArray(body.days)) rawDays.push(...body.days);
	else if (body.day !== undefined) rawDays.push(body.day);

	const rawVitals: unknown[] = [];
	if (Array.isArray(body.vitals)) rawVitals.push(...body.vitals);
	else if (body.vital !== undefined) rawVitals.push(body.vital);

	const rawSleep: unknown[] = [];
	if (Array.isArray(body.sleeps)) rawSleep.push(...body.sleeps);
	else if (Array.isArray(body.sleep)) rawSleep.push(...body.sleep);
	else if (body.sleep !== undefined) rawSleep.push(body.sleep);

	const rawWorkouts: unknown[] = [];
	if (Array.isArray(body.workouts)) rawWorkouts.push(...body.workouts);
	else if (body.workout !== undefined) rawWorkouts.push(body.workout);

	const days: IngestDayInput[] = [];
	const vitals: IngestVitalsInput[] = [];
	rawDays.forEach((d, i) => {
		const res = parseNativeDay(d, source, i);
		if (res.day) days.push(res.day);
		if (res.vital) vitals.push(res.vital);
	});
	rawVitals.forEach((v, i) => vitals.push(parseNativeVital(v, source, i)));
	const sleep = rawSleep.map((s, i) => parseNativeSleep(s, source, i));
	const workouts = rawWorkouts.flatMap((w, i) => parseNativeWorkout(w, source, i));

	if (days.length === 0 && vitals.length === 0 && sleep.length === 0 && workouts.length === 0) {
		throw new IngestValidationError('Payload must include at least one day, vital, sleep, or workout entry.');
	}

	return { source, days, vitals, sleep, workouts };
}

export async function applyIngest(
	db: DbClient,
	payload: ParsedIngest
): Promise<{
	source: string;
	sources: string[];
	daysIngested: number;
	workoutsIngested: number;
	vitalsIngested: number;
	sleepIngested: number;
}> {
	const nowIso = new Date().toISOString();
	const usedSources = new Set<string>();

	for (const d of payload.days) {
		const src = d.source ?? payload.source;
		usedSources.add(src);
		const existingRows = await db.query<DailyActivityRow>(
			'SELECT source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at FROM daily_activity WHERE source = ? AND date = ? LIMIT 1',
			[src, d.date]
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
			[src, d.date, steps, distanceM, floors, azm, worn, nowIso]
		);
	}

	for (const v of payload.vitals) {
		const src = v.source ?? payload.source;
		usedSources.add(src);
		const existingRows = await db.query<DailyVitalsRow>(
			'SELECT source, date, resting_hr, hrv_ms, spo2_pct, vo2_max, respiratory_rate, active_kcal, total_kcal, weight_kg, synced_at FROM daily_vitals WHERE source = ? AND date = ? LIMIT 1',
			[src, v.date]
		);
		const existing = existingRows[0];
		await db.execute(
			`INSERT INTO daily_vitals (source, date, resting_hr, hrv_ms, spo2_pct, vo2_max, respiratory_rate, active_kcal, total_kcal, weight_kg, synced_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(source, date) DO UPDATE SET
			   resting_hr = excluded.resting_hr,
			   hrv_ms = excluded.hrv_ms,
			   spo2_pct = excluded.spo2_pct,
			   vo2_max = excluded.vo2_max,
			   respiratory_rate = excluded.respiratory_rate,
			   active_kcal = excluded.active_kcal,
			   total_kcal = excluded.total_kcal,
			   weight_kg = excluded.weight_kg,
			   synced_at = excluded.synced_at`,
			[
				src,
				v.date,
				v.resting_hr !== undefined ? v.resting_hr : (existing?.resting_hr ?? null),
				v.hrv_ms !== undefined ? v.hrv_ms : (existing?.hrv_ms ?? null),
				v.spo2_pct !== undefined ? v.spo2_pct : (existing?.spo2_pct ?? null),
				v.vo2_max !== undefined ? v.vo2_max : (existing?.vo2_max ?? null),
				v.respiratory_rate !== undefined ? v.respiratory_rate : (existing?.respiratory_rate ?? null),
				v.active_kcal !== undefined ? v.active_kcal : (existing?.active_kcal ?? null),
				v.total_kcal !== undefined ? v.total_kcal : (existing?.total_kcal ?? null),
				v.weight_kg !== undefined ? v.weight_kg : (existing?.weight_kg ?? null),
				nowIso
			]
		);
	}

	for (const s of payload.sleep) {
		const src = s.source ?? payload.source;
		usedSources.add(src);
		await db.execute(
			`INSERT INTO sleep_sessions (id, source, date, start_time, end_time, duration_sec, in_bed_sec, deep_sec, rem_sec, light_sec, awake_sec, efficiency_pct, stages_json, synced_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET
			   source = excluded.source,
			   date = excluded.date,
			   start_time = excluded.start_time,
			   end_time = excluded.end_time,
			   duration_sec = excluded.duration_sec,
			   in_bed_sec = excluded.in_bed_sec,
			   deep_sec = excluded.deep_sec,
			   rem_sec = excluded.rem_sec,
			   light_sec = excluded.light_sec,
			   awake_sec = excluded.awake_sec,
			   efficiency_pct = excluded.efficiency_pct,
			   stages_json = excluded.stages_json,
			   synced_at = excluded.synced_at`,
			[
				s.id,
				src,
				s.date,
				s.start_time,
				s.end_time,
				s.duration_sec,
				s.in_bed_sec,
				s.deep_sec,
				s.rem_sec,
				s.light_sec,
				s.awake_sec,
				s.efficiency_pct,
				s.stages ? JSON.stringify(s.stages) : null,
				nowIso
			]
		);
	}

	for (const w of payload.workouts) {
		const src = w.source ?? payload.source;
		usedSources.add(src);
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
				src,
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

		if (w.detail) {
			const existingRows = await db.query<WorkoutDetailRow>(
				'SELECT workout_id, calories_kcal, elevation_m, avg_cadence, avg_stride_m, max_hr, hr_zones_json, splits_json, samples_json, synced_at FROM workout_details WHERE workout_id = ? LIMIT 1',
				[w.id]
			);
			const ex = existingRows[0];
			await db.execute(
				`INSERT INTO workout_details (workout_id, calories_kcal, elevation_m, avg_cadence, avg_stride_m, max_hr, hr_zones_json, splits_json, samples_json, synced_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(workout_id) DO UPDATE SET
				   calories_kcal = excluded.calories_kcal,
				   elevation_m = excluded.elevation_m,
				   avg_cadence = excluded.avg_cadence,
				   avg_stride_m = excluded.avg_stride_m,
				   max_hr = excluded.max_hr,
				   hr_zones_json = excluded.hr_zones_json,
				   splits_json = excluded.splits_json,
				   samples_json = excluded.samples_json,
				   synced_at = excluded.synced_at`,
				[
					w.id,
					w.detail.calories_kcal !== undefined ? w.detail.calories_kcal : (ex?.calories_kcal ?? null),
					w.detail.elevation_m !== undefined ? w.detail.elevation_m : (ex?.elevation_m ?? null),
					w.detail.avg_cadence !== undefined ? w.detail.avg_cadence : (ex?.avg_cadence ?? null),
					w.detail.avg_stride_m !== undefined ? w.detail.avg_stride_m : (ex?.avg_stride_m ?? null),
					w.detail.max_hr !== undefined ? w.detail.max_hr : (ex?.max_hr ?? null),
					w.detail.hr_zones !== undefined ? (w.detail.hr_zones ? JSON.stringify(w.detail.hr_zones) : null) : (ex?.hr_zones_json ?? null),
					w.detail.splits !== undefined ? (w.detail.splits ? JSON.stringify(w.detail.splits) : null) : (ex?.splits_json ?? null),
					w.detail.samples !== undefined ? (w.detail.samples ? JSON.stringify(w.detail.samples) : null) : (ex?.samples_json ?? null),
					nowIso
				]
			);
		}
	}

	if (usedSources.size === 0) usedSources.add(payload.source);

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
		sources: [...usedSources].sort(),
		daysIngested: payload.days.length,
		workoutsIngested: payload.workouts.length,
		vitalsIngested: payload.vitals.length,
		sleepIngested: payload.sleep.length
	};
}
