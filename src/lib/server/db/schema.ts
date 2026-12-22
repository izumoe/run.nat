import type { DbClient } from './types';

const SCHEMA_TABLES_SQL: string[] = [
	`CREATE TABLE IF NOT EXISTS daily_activity (
		source TEXT NOT NULL DEFAULT 'fitbit',
		date TEXT NOT NULL,
		steps INTEGER NOT NULL DEFAULT 0,
		distance_m REAL NOT NULL DEFAULT 0,
		floors REAL NOT NULL DEFAULT 0,
		active_zone_minutes INTEGER NOT NULL DEFAULT 0,
		worn INTEGER NOT NULL DEFAULT 0,
		synced_at TEXT NOT NULL,
		PRIMARY KEY (source, date)
	)`,
	`CREATE TABLE IF NOT EXISTS workouts (
		id TEXT PRIMARY KEY NOT NULL,
		source TEXT NOT NULL DEFAULT 'fitbit',
		type TEXT NOT NULL,
		date TEXT NOT NULL,
		start_time TEXT NOT NULL,
		duration_sec INTEGER NOT NULL DEFAULT 0,
		distance_m REAL NOT NULL DEFAULT 0,
		avg_hr INTEGER,
		active_zone_minutes INTEGER NOT NULL DEFAULT 0,
		avg_pace_sec_per_km REAL,
		synced_at TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS daily_vitals (
		source TEXT NOT NULL DEFAULT 'fitbit',
		date TEXT NOT NULL,
		resting_hr INTEGER,
		hrv_ms REAL,
		spo2_pct REAL,
		vo2_max REAL,
		respiratory_rate REAL,
		active_kcal INTEGER,
		total_kcal INTEGER,
		weight_kg REAL,
		synced_at TEXT NOT NULL,
		PRIMARY KEY (source, date)
	)`,
	`CREATE TABLE IF NOT EXISTS sleep_sessions (
		id TEXT PRIMARY KEY NOT NULL,
		source TEXT NOT NULL DEFAULT 'fitbit',
		date TEXT NOT NULL,
		start_time TEXT NOT NULL,
		end_time TEXT NOT NULL,
		duration_sec INTEGER NOT NULL DEFAULT 0,
		in_bed_sec INTEGER NOT NULL DEFAULT 0,
		deep_sec INTEGER NOT NULL DEFAULT 0,
		rem_sec INTEGER NOT NULL DEFAULT 0,
		light_sec INTEGER NOT NULL DEFAULT 0,
		awake_sec INTEGER NOT NULL DEFAULT 0,
		efficiency_pct INTEGER,
		stages_json TEXT,
		synced_at TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS workout_details (
		workout_id TEXT PRIMARY KEY NOT NULL,
		calories_kcal INTEGER,
		elevation_m REAL,
		avg_cadence INTEGER,
		avg_stride_m REAL,
		max_hr INTEGER,
		hr_zones_json TEXT,
		splits_json TEXT,
		samples_json TEXT,
		synced_at TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS kv (
		key TEXT PRIMARY KEY NOT NULL,
		value TEXT NOT NULL,
		updated_at TEXT NOT NULL
	)`
];

const SCHEMA_INDEXES_SQL: string[] = [
	`CREATE INDEX IF NOT EXISTS daily_activity_date_idx ON daily_activity (date)`,
	`CREATE INDEX IF NOT EXISTS workouts_date_idx ON workouts (date)`,
	`CREATE INDEX IF NOT EXISTS workouts_source_date_idx ON workouts (source, date)`,
	`CREATE INDEX IF NOT EXISTS daily_vitals_date_idx ON daily_vitals (date)`,
	`CREATE INDEX IF NOT EXISTS sleep_sessions_date_idx ON sleep_sessions (date)`,
	`CREATE INDEX IF NOT EXISTS sleep_sessions_source_date_idx ON sleep_sessions (source, date)`
];

export const SCHEMA_SQL: string[] = [...SCHEMA_TABLES_SQL, ...SCHEMA_INDEXES_SQL];

interface PragmaColumn {
	name?: string;
}

export async function migrateSchema(db: DbClient): Promise<void> {
	const dailyCols = await db.query<PragmaColumn>('PRAGMA table_info(daily_activity)');
	const hasDailySource = dailyCols.some((c) => c.name === 'source');
	if (dailyCols.length > 0 && !hasDailySource) {
		await db.execute(`DROP TABLE IF EXISTS daily_activity_new`);
		await db.execute(`CREATE TABLE daily_activity_new (
			source TEXT NOT NULL DEFAULT 'fitbit',
			date TEXT NOT NULL,
			steps INTEGER NOT NULL DEFAULT 0,
			distance_m REAL NOT NULL DEFAULT 0,
			floors REAL NOT NULL DEFAULT 0,
			active_zone_minutes INTEGER NOT NULL DEFAULT 0,
			worn INTEGER NOT NULL DEFAULT 0,
			synced_at TEXT NOT NULL,
			PRIMARY KEY (source, date)
		)`);
		await db.execute(`INSERT INTO daily_activity_new (source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at)
			SELECT 'fitbit', date, steps, distance_m, floors, active_zone_minutes, worn, synced_at FROM daily_activity`);
		await db.execute(`DROP TABLE daily_activity`);
		await db.execute(`ALTER TABLE daily_activity_new RENAME TO daily_activity`);
	}
	await db.execute(`CREATE INDEX IF NOT EXISTS daily_activity_date_idx ON daily_activity (date)`);

	const workoutCols = await db.query<PragmaColumn>('PRAGMA table_info(workouts)');
	const hasWorkoutSource = workoutCols.some((c) => c.name === 'source');
	if (workoutCols.length > 0 && !hasWorkoutSource) {
		await db.execute(`ALTER TABLE workouts ADD COLUMN source TEXT NOT NULL DEFAULT 'fitbit'`);
	}
	await db.execute(`CREATE INDEX IF NOT EXISTS workouts_source_date_idx ON workouts (source, date)`);
}

export async function applySchema(db: DbClient): Promise<void> {
	for (const stmt of SCHEMA_TABLES_SQL) {
		await db.execute(stmt);
	}
	await migrateSchema(db);
	for (const stmt of SCHEMA_INDEXES_SQL) {
		await db.execute(stmt);
	}
}
