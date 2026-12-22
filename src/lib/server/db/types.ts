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
