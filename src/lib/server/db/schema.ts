export const SCHEMA_SQL: string[] = [
	`CREATE TABLE IF NOT EXISTS daily_activity (
		date TEXT PRIMARY KEY NOT NULL,
		steps INTEGER NOT NULL DEFAULT 0,
		distance_m REAL NOT NULL DEFAULT 0,
		floors REAL NOT NULL DEFAULT 0,
		active_zone_minutes INTEGER NOT NULL DEFAULT 0,
		worn INTEGER NOT NULL DEFAULT 0,
		synced_at TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS workouts (
		id TEXT PRIMARY KEY NOT NULL,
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
	`CREATE INDEX IF NOT EXISTS workouts_date_idx ON workouts (date)`,
	`CREATE TABLE IF NOT EXISTS kv (
		key TEXT PRIMARY KEY NOT NULL,
		value TEXT NOT NULL,
		updated_at TEXT NOT NULL
	)`
];
