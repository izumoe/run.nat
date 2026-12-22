import { createClient } from '@libsql/client';
import { describe, expect, it } from 'vitest';
import { applySchema, migrateSchema } from './db/schema';
import type { DailyActivityRow, DbClient, SqlArg, WorkoutRow } from './db/types';
import { applyIngest, IngestValidationError, parseIngestPayload, sanitizeSource } from './ingest';

function makeMemoryDb(): DbClient {
	const client = createClient({ url: ':memory:' });
	return {
		kind: 'sqlite-file',
		async query<T = Record<string, unknown>>(sql: string, args: SqlArg[] = []): Promise<T[]> {
			const res = await client.execute({ sql, args });
			return res.rows as unknown as T[];
		},
		async execute(sql: string, args: SqlArg[] = []): Promise<void> {
			await client.execute({ sql, args });
		}
	};
}

describe('multi-source ingest & migration', () => {
	it('sanitizes source slugs and prevents "all"', () => {
		expect(sanitizeSource(' Apple Watch ')).toBe('apple-watch');
		expect(sanitizeSource('all')).toBe('apple');
		expect(sanitizeSource('', 'airpods')).toBe('airpods');
		expect(sanitizeSource('!!!', 'fitbit')).toBe('fitbit');
	});

	it('parses native Shortcuts / SwiftUI single-item shorthand and unit conversions', () => {
		const parsed = parseIngestPayload({
			source: 'apple',
			day: {
				date: '2026-12-21',
				steps: 9420,
				distance_mi: 5,
				floors: 12,
				exercise_minutes: 45
			},
			workout: {
				type: 'Outdoor Run',
				start_time: '2026-12-21T07:30:00Z',
				duration_min: 30,
				distance_km: 6,
				avg_hr: 158
			}
		});

		expect(parsed.source).toBe('apple');
		expect(parsed.days).toEqual([
			{
				date: '2026-12-21',
				steps: 9420,
				distance_m: 8046.72,
				floors: 12,
				active_zone_minutes: 45
			}
		]);
		expect(parsed.workouts[0]).toMatchObject({
			id: 'apple:run:2026-12-21T07:30:00Z',
			type: 'run',
			date: '2026-12-21',
			start_time: '2026-12-21T07:30:00Z',
			duration_sec: 1800,
			distance_m: 6000,
			avg_hr: 158,
			avg_pace_sec_per_km: 300
		});
	});

	it('preserves existing day fields during partial updates on the same source', async () => {
		const db = makeMemoryDb();
		await applySchema(db);

		await applyIngest(
			db,
			parseIngestPayload({
				source: 'apple',
				days: [{ date: '2026-12-21', steps: 10000, distance_m: 7500, floors: 14, active_zone_minutes: 32 }]
			})
		);

		await applyIngest(
			db,
			parseIngestPayload({
				source: 'apple',
				days: [{ date: '2026-12-21', steps: 12345 }]
			})
		);

		const rows = await db.query<DailyActivityRow>(
			'SELECT source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at FROM daily_activity WHERE source = ? AND date = ?',
			['apple', '2026-12-21']
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			source: 'apple',
			date: '2026-12-21',
			steps: 12345,
			distance_m: 7500,
			floors: 14,
			active_zone_minutes: 32,
			worn: 1
		});
	});

	it('parses Health Auto Export JSON v2 payloads', () => {
		const parsed = parseIngestPayload(
			{
				data: {
					metrics: [
						{
							name: 'step_count',
							units: 'count',
							data: [
								{ date: '2026-12-20 09:00:00 -0800', qty: 3000 },
								{ date: '2026-12-20 18:00:00 -0800', qty: 5200 }
							]
						},
						{
							name: 'walking_running_distance',
							units: 'km',
							data: [{ date: '2026-12-20 18:00:00 -0800', qty: 6.4 }]
						},
						{
							name: 'flights_climbed',
							units: 'count',
							data: [{ date: '2026-12-20 18:00:00 -0800', qty: 9 }]
						},
						{
							name: 'apple_exercise_time',
							units: 'min',
							data: [{ date: '2026-12-20 18:00:00 -0800', qty: 41 }]
						}
					],
					workouts: [
						{
							id: 'hk-uuid-1',
							name: 'Outdoor Run',
							start: '2026-12-20 07:15:00 -0800',
							end: '2026-12-20 07:45:00 -0800',
							duration: 1800,
							distance: { qty: 6, units: 'km' },
							heartRateData: [{ Avg: 150 }, { Avg: 160 }]
						}
					]
				}
			},
			'apple'
		);

		expect(parsed.days).toEqual([
			{
				date: '2026-12-20',
				steps: 8200,
				distance_m: 6400,
				floors: 9,
				active_zone_minutes: 41
			}
		]);
		expect(parsed.workouts[0]).toMatchObject({
			id: 'apple:hk-uuid-1',
			type: 'run',
			date: '2026-12-20',
			start_time: '2026-12-20T07:15:00-08:00',
			duration_sec: 1800,
			distance_m: 6000,
			avg_hr: 155,
			avg_pace_sec_per_km: 300
		});
	});

	it('throws IngestValidationError for invalid payloads', () => {
		expect(() => parseIngestPayload(null)).toThrow(IngestValidationError);
		expect(() => parseIngestPayload({})).toThrow(IngestValidationError);
		expect(() => parseIngestPayload({ days: [{ date: '12/21/2026', steps: 100 }] })).toThrow(IngestValidationError);
		expect(() => parseIngestPayload({ workouts: [{ type: 'run' }] })).toThrow(IngestValidationError);
	});

	it('migrates legacy single-source schema cleanly with zero data loss', async () => {
		const db = makeMemoryDb();
		await db.execute(`CREATE TABLE daily_activity (
			date TEXT PRIMARY KEY NOT NULL,
			steps INTEGER NOT NULL DEFAULT 0,
			distance_m REAL NOT NULL DEFAULT 0,
			floors REAL NOT NULL DEFAULT 0,
			active_zone_minutes INTEGER NOT NULL DEFAULT 0,
			worn INTEGER NOT NULL DEFAULT 0,
			synced_at TEXT NOT NULL
		)`);
		await db.execute(`CREATE TABLE workouts (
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
		)`);
		await db.execute(`INSERT INTO daily_activity VALUES ('2026-12-19', 8500, 6200, 11, 28, 1, '2026-12-19T23:00:00Z')`);
		await db.execute(
			`INSERT INTO workouts VALUES ('legacy-1', 'run', '2026-12-19', '2026-12-19T08:00:00Z', 1500, 5000, 154, 26, 300, '2026-12-19T23:00:00Z')`
		);

		await migrateSchema(db);
		// Second run must be a no-op
		await migrateSchema(db);

		const days = await db.query<DailyActivityRow>('SELECT source, date, steps, distance_m FROM daily_activity');
		expect(days).toEqual([{ source: 'fitbit', date: '2026-12-19', steps: 8500, distance_m: 6200 }]);

		const workouts = await db.query<WorkoutRow>('SELECT id, source, type, distance_m FROM workouts');
		expect(workouts).toEqual([{ id: 'legacy-1', source: 'fitbit', type: 'run', distance_m: 5000 }]);

		// Confirm composite PK allows storing apple alongside fitbit for the same date
		await db.execute(
			`INSERT INTO daily_activity (source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at)
			 VALUES ('apple', '2026-12-19', 9100, 6800, 12, 31, 1, '2026-12-19T23:05:00Z')`
		);
		const both = await db.query<DailyActivityRow>('SELECT source, date, steps FROM daily_activity ORDER BY source ASC');
		expect(both).toHaveLength(2);
	});

	it('splits multi-device native batches and sensor_tracks into individual device rows', async () => {
		const db = makeMemoryDb();
		await applySchema(db);

		const parsed = parseIngestPayload({
			days: [
				{ device: "Nat's Apple Watch Ultra 2", date: '2026-12-22', steps: 9800, resting_hr: 54 },
				{ device: 'Oura Ring Gen 4', date: '2026-12-22', steps: 9200, hrv_ms: 61.5 }
			],
			sleeps: [
				{
					device: 'Oura Ring Gen 4',
					start_time: '2026-12-21T23:00:00Z',
					end_time: '2026-12-22T07:00:00Z',
					deep_min: 90,
					rem_min: 110,
					light_min: 250,
					awake_min: 30
				}
			],
			workouts: [
				{
					device: "Nat's Apple Watch Ultra 2",
					id: 'run-1',
					type: 'run',
					start_time: '2026-12-22T08:00:00Z',
					duration_sec: 1800,
					distance_km: 6,
					avg_hr: 156,
					sensor_tracks: [
						{
							device: "Nat's AirPods Pro 3",
							max_hr: 171,
							samples: [
								{ t: 0, hr: 132 },
								{ t: 900, hr: 158 },
								{ t: 1800, hr: 164 }
							]
						}
					]
				}
			]
		});

		const res = await applyIngest(db, parsed);
		expect(res.sources).toEqual(['airpods', 'apple-watch', 'oura']);
		expect(res.workoutsIngested).toBe(2);

		const days = await db.query<DailyActivityRow>('SELECT source, date, steps FROM daily_activity ORDER BY source ASC');
		expect(days).toEqual([
			{ source: 'apple-watch', date: '2026-12-22', steps: 9800 },
			{ source: 'oura', date: '2026-12-22', steps: 9200 }
		]);

		const workouts = await db.query<WorkoutRow>('SELECT id, source, distance_m, avg_hr, avg_pace_sec_per_km FROM workouts ORDER BY source ASC');
		expect(workouts).toEqual([
			{ id: 'airpods:run-1', source: 'airpods', distance_m: 0, avg_hr: 151, avg_pace_sec_per_km: null },
			{ id: 'apple-watch:run-1', source: 'apple-watch', distance_m: 6000, avg_hr: 156, avg_pace_sec_per_km: 300 }
		]);
	});

	it('splits Health Auto Export metrics, sleep, and workout heartRateData by device', () => {
		const parsed = parseIngestPayload({
			data: {
				metrics: [
					{
						name: 'step_count',
						units: 'count',
						data: [
							{ date: '2026-12-22 10:00:00 +0000', qty: 4000, source: "Nat's Apple Watch" },
							{ date: '2026-12-22 12:00:00 +0000', qty: 1200, source: "Nat's iPhone" }
						]
					},
					{
						name: 'sleep_analysis',
						units: 'hr',
						data: [
							{
								source: 'Oura Ring Gen 4',
								sleepStart: '2026-12-21 23:00:00 +0000',
								sleepEnd: '2026-12-22 06:30:00 +0000',
								deep: 1.5,
								rem: 1.7,
								core: 3.8,
								awake: 0.5
							}
						]
					}
				],
				workouts: [
					{
						id: 'hae-w-1',
						source: "Nat's Apple Watch Ultra 2",
						name: 'Outdoor Run',
						start: '2026-12-22 08:00:00 +0000',
						end: '2026-12-22 08:30:00 +0000',
						duration: 1800,
						distance: { qty: 5, units: 'km' },
						heartRateData: [
							{ date: '2026-12-22 08:00:00 +0000', Avg: 140, Max: 150, source: "Nat's Apple Watch" },
							{ date: '2026-12-22 08:15:00 +0000', Avg: 156, Max: 162, source: "Nat's Apple Watch" },
							{ date: '2026-12-22 08:00:00 +0000', Avg: 143, Max: 151, source: "Nat's AirPods Pro" },
							{ date: '2026-12-22 08:15:00 +0000', Avg: 159, Max: 166, source: "Nat's AirPods Pro" }
						]
					}
				]
			}
		});

		expect(parsed.days).toEqual([
			{ source: 'apple-watch', date: '2026-12-22', steps: 4000 },
			{ source: 'iphone', date: '2026-12-22', steps: 1200 }
		]);
		expect(parsed.sleep[0]).toMatchObject({ source: 'oura', id: 'oura:sleep:2026-12-21T23:00:00_00:00' });
		expect(parsed.workouts).toHaveLength(2);
		expect(parsed.workouts[0]).toMatchObject({ source: 'apple-watch', id: 'apple-watch:hae-w-1', distance_m: 5000, avg_hr: 148 });
		expect(parsed.workouts[0].detail?.samples).toHaveLength(2);
		expect(parsed.workouts[1]).toMatchObject({ source: 'airpods', id: 'airpods:hae-w-1', distance_m: 0, avg_hr: 151, avg_pace_sec_per_km: null });
		expect(parsed.workouts[1].detail).toMatchObject({
			max_hr: 166,
			samples: [
				{ t: 0, hr: 143, pace_sec_per_km: null, elev_m: null, cadence: null },
				{ t: 900, hr: 159, pace_sec_per_km: null, elev_m: null, cadence: null }
			]
		});
	});
});
