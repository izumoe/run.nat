export type SqlArg = string | number | null;
export type DbKind = 'sqlite-file' | 'turso' | 'd1';

export interface DbClient {
	kind: DbKind;
	query<T = Record<string, unknown>>(sql: string, args?: SqlArg[]): Promise<T[]>;
	execute(sql: string, args?: SqlArg[]): Promise<void>;
}

export interface DailyActivityRow {
	source: string;
	date: string;
	steps: number;
	distance_m: number;
	floors: number;
	active_zone_minutes: number;
	worn: number;
	synced_at: string;
}

export interface WorkoutRow {
	id: string;
	source: string;
	type: string;
	date: string;
	start_time: string;
	duration_sec: number;
	distance_m: number;
	avg_hr: number | null;
	active_zone_minutes: number;
	avg_pace_sec_per_km: number | null;
	synced_at: string;
}

export interface DailyVitalsRow {
	source: string;
	date: string;
	resting_hr: number | null;
	hrv_ms: number | null;
	spo2_pct: number | null;
	vo2_max: number | null;
	respiratory_rate: number | null;
	active_kcal: number | null;
	total_kcal: number | null;
	weight_kg: number | null;
	synced_at: string;
}

export type SleepStageType = 'awake' | 'rem' | 'light' | 'deep';

export interface SleepStageInterval {
	stage: SleepStageType;
	start_time: string;
	end_time: string;
	duration_sec: number;
}

export interface SleepSessionRow {
	id: string;
	source: string;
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
	stages_json: string | null;
	synced_at: string;
}

export interface HrZones {
	z1_sec: number;
	z2_sec: number;
	z3_sec: number;
	z4_sec: number;
	z5_sec: number;
}

export interface WorkoutSplit {
	index: number;
	distance_m: number;
	duration_sec: number;
	avg_pace_sec_per_km: number | null;
	avg_hr: number | null;
	elevation_m: number | null;
}

export interface WorkoutSample {
	t: number; // seconds from workout start
	hr: number | null;
	pace_sec_per_km: number | null;
	elev_m: number | null;
	cadence: number | null;
}

export interface WorkoutDetailRow {
	workout_id: string;
	calories_kcal: number | null;
	elevation_m: number | null;
	avg_cadence: number | null;
	avg_stride_m: number | null;
	max_hr: number | null;
	hr_zones_json: string | null;
	splits_json: string | null;
	samples_json: string | null;
	synced_at: string;
}
