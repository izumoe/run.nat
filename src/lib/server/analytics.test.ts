import { createClient } from '@libsql/client';
import { describe, expect, it } from 'vitest';
import {
	getAnalyticsSummary,
	getDailyAnalyticsSeries,
	getSleepAnalytics,
	getWorkoutByIdAnalytics,
	getWorkoutsAnalytics
} from './analytics';
import { isPrivateApiAuthorized, privateJson } from './auth';
import { applySchema } from './db/schema';
import type { DbClient, SqlArg } from './db/types';
import type { RuntimeConfig } from './env-runtime';
import { fetchDailyVitals, fetchExercisesWithDetails, fetchSleepSessions } from './health';
import { applyIngest, parseIngestPayload } from './ingest';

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

function makeFakeCookies(map: Record<string, string> = {}) {
	return {
		get: (name: string) => map[name],
		getAll: () => [],
		set: () => {},
		delete: () => {},
		serialize: () => ''
	} as unknown as Parameters<typeof isPrivateApiAuthorized>[1];
}

describe('granular health sync, ingest, analytics & private auth', () => {
	it('deduplicates Google Health v4 duplicate stagesSummary entries and keeps hypnogram stages', async () => {
		const mockFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					reconciledDataPoints: [
						{
							dataPointName: 'users/1/dataTypes/sleep/dataPoints/slp-1',
							sleep: {
								interval: {
									startTime: '2026-12-20T23:00:00Z',
									endTime: '2026-12-21T07:00:00Z',
									civilEndTime: { date: { year: 2026, month: 12, day: 21 } }
								},
								stages: [
									{ type: 'LIGHT', startTime: '2026-12-20T23:00:00Z', endTime: '2026-12-21T02:00:00Z' },
									{ type: 'DEEP', startTime: '2026-12-21T02:00:00Z', endTime: '2026-12-21T03:30:00Z' },
									{ type: 'REM', startTime: '2026-12-21T03:30:00Z', endTime: '2026-12-21T05:30:00Z' },
									{ type: 'AWAKE', startTime: '2026-12-21T05:30:00Z', endTime: '2026-12-21T06:00:00Z' },
									{ type: 'LIGHT', startTime: '2026-12-21T06:00:00Z', endTime: '2026-12-21T07:00:00Z' }
								],
								summary: {
									minutesAsleep: 450,
									minutesAwake: 30,
									minutesInSleepPeriod: 480,
									// Intentional duplicate entries bug from :reconcile
									stagesSummary: [
										{ type: 'DEEP', minutes: 90 },
										{ type: 'DEEP', minutes: 90 },
										{ type: 'REM', minutes: 120 },
										{ type: 'REM', minutes: 120 },
										{ type: 'LIGHT', minutes: 240 },
										{ type: 'LIGHT', minutes: 240 },
										{ type: 'AWAKE', minutes: 30 },
										{ type: 'AWAKE', minutes: 30 }
									]
								}
							}
						}
					]
				}),
				{ status: 200 }
			);

		const sessions = await fetchSleepSessions('tok', '2026-12-20', '2026-12-21', undefined, { fetchFn: mockFetch });
		expect(sessions).toHaveLength(1);
		expect(sessions[0]).toMatchObject({
			id: 'slp-1',
			source: 'fitbit',
			date: '2026-12-21',
			duration_sec: 450 * 60,
			in_bed_sec: 480 * 60,
			deep_sec: 90 * 60,
			rem_sec: 120 * 60,
			light_sec: 240 * 60,
			awake_sec: 30 * 60,
			efficiency_pct: 94
		});
		expect(JSON.parse(sessions[0].stages_json!)).toHaveLength(5);
	});

	it('parses Google Health v4 daily vitals and exercise details with splits', async () => {
		const vitalsFetch: typeof fetch = async (input) => {
			const url = String(input);
			if (url.includes('daily-resting-heart-rate')) {
				return new Response(JSON.stringify({ reconciledDataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 12, day: 21 }, beatsPerMinute: 54 } }] }));
			}
			if (url.includes('daily-heart-rate-variability')) {
				return new Response(JSON.stringify({ reconciledDataPoints: [{ dailyHeartRateVariability: { date: { year: 2026, month: 12, day: 21 }, averageHeartRateVariabilityMilliseconds: 64.2 } }] }));
			}
			if (url.includes('active-energy-burned')) {
				return new Response(JSON.stringify({ rollupDataPoints: [{ range: { start: { date: { year: 2026, month: 12, day: 21 } } }, activeEnergyBurned: { kilocaloriesSum: 640 } }] }));
			}
			return new Response(JSON.stringify({}));
		};

		const vitals = await fetchDailyVitals('tok', '2026-12-21', '2026-12-21', undefined, { fetchFn: vitalsFetch });
		expect(vitals.rows).toHaveLength(1);
		expect(vitals.rows[0]).toMatchObject({ date: '2026-12-21', resting_hr: 54, hrv_ms: 64.2, active_kcal: 640 });

		const exFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					reconciledDataPoints: [
						{
							dataPointName: 'users/1/dataTypes/exercise/dataPoints/run-7',
							exercise: {
								exerciseType: 'RUNNING',
								activeDuration: '1500s',
								interval: { startTime: '2026-12-21T07:00:00Z', endTime: '2026-12-21T07:28:00Z' },
								metricsSummary: {
									caloriesKcal: 420,
									distanceMillimeters: '5000000',
									elevationGainMillimeters: '42000',
									averageHeartRateBeatsPerMinute: 158,
									activeZoneMinutes: 29,
									mobilityMetrics: { avgCadenceStepsPerMinute: 174, avgStrideLengthMillimeters: 1150 }
								},
								splitSummaries: [
									{
										activeDuration: '300s',
										metricsSummary: { distanceMillimeters: '1000000', averageHeartRateBeatsPerMinute: 151 }
									}
								]
							}
						}
					]
				})
			);
		const ex = await fetchExercisesWithDetails('tok', '2026-12-21', '2026-12-21', undefined, { fetchFn: exFetch });
		expect(ex[0].workout.duration_sec).toBe(1500);
		expect(ex[0].detail).toMatchObject({ calories_kcal: 420, elevation_m: 42, avg_cadence: 174, avg_stride_m: 1.15 });
		expect(JSON.parse(ex[0].detail!.splits_json!)).toHaveLength(1);
	});

	it('ingests granular vitals, sleep, workout details, and aggregates analytics across sources with siblings', async () => {
		const db = makeMemoryDb();
		await applySchema(db);

		const res1 = await applyIngest(
			db,
			parseIngestPayload({
				source: 'apple',
				day: { date: '2026-12-21', steps: 10500, distance_km: 8.2, resting_hr: 55, hrv_ms: 68.5, active_kcal: 580 },
				sleep: {
					start_time: '2026-12-20T23:10:00Z',
					end_time: '2026-12-21T07:10:00Z',
					deep_min: 80,
					rem_min: 110,
					light_min: 260,
					awake_min: 30
				},
				workout: {
					id: 'w-apple-1',
					type: 'run',
					start_time: '2026-12-21T08:00:00Z',
					duration_sec: 1800,
					distance_km: 6,
					avg_hr: 157,
					max_hr: 174,
					calories_kcal: 460,
					elevation_m: 55,
					avg_cadence: 176,
					hr_zones: { z1_sec: 120, z2_sec: 480, z3_sec: 720, z4_sec: 420, z5_sec: 60 },
					splits: [{ index: 1, distance_m: 1000, duration_sec: 298, avg_hr: 149, elevation_m: 10 }],
					samples: [{ t: 0, hr: 132, pace_sec_per_km: 315, elev_m: 20, cadence: 170 }]
				}
			})
		);
		expect(res1).toMatchObject({ source: 'apple', daysIngested: 1, workoutsIngested: 1, vitalsIngested: 1, sleepIngested: 1 });

		// Overlapping Fitbit workout + partial HAE vitals
		await applyIngest(
			db,
			parseIngestPayload({
				source: 'fitbit',
				workout: {
					id: 'w-fb-1',
					type: 'run',
					start_time: '2026-12-21T08:02:00Z',
					duration_sec: 1810,
					distance_m: 5980,
					avg_hr: 155,
					active_zone_minutes: 31,
					samples: [{ t: 0, hr: 130, pace_sec_per_km: 318, elev_m: 22, cadence: 169 }]
				}
			})
		);
		await applyIngest(
			db,
			parseIngestPayload(
				{
					data: {
						metrics: [
							{ name: 'resting_heart_rate', units: 'bpm', data: [{ date: '2026-12-21 06:00:00 +0000', qty: 53 }] },
							{
								name: 'sleep_analysis',
								units: 'hr',
								data: [
									{
										sleepStart: '2026-12-19 23:00:00 +0000',
										sleepEnd: '2026-12-20 06:30:00 +0000',
										deep: 1.4,
										rem: 1.8,
										core: 3.8,
										awake: 0.5
									}
								]
							}
						]
					}
				},
				'fitbit'
			)
		);

		const opts = { range: '30d' as const, source: 'all', unit: 'km' as const };
		const summary = await getAnalyticsSummary(db, opts);
		expect(summary.availableSources).toEqual(['apple', 'fitbit']);
		expect(summary.totals.runs).toBe(1); // deduplicated across apple + fitbit
		expect(summary.vitals.range_avg_rhr).toBe(54); // avg(55, 53)
		expect(summary.sleep.nights).toBe(2);

		const daily = await getDailyAnalyticsSeries(db, opts);
		const idx21 = daily.points.findIndex((p) => p.date === '2026-12-21');
		expect(daily.points[idx21]).toMatchObject({
			steps: 10500,
			resting_hr: 54,
			hrv_ms: 68.5,
			sleep_efficiency_pct: 94
		});
		expect(Object.keys(daily.vitalsBySource)).toEqual(['apple', 'fitbit']);
		expect(daily.vitalsBySource.apple.resting_hr).toHaveLength(daily.points.length);
		expect(daily.vitalsBySource.fitbit.resting_hr).toHaveLength(daily.points.length);
		expect(daily.vitalsBySource.apple.resting_hr[idx21]).toBe(55);
		expect(daily.vitalsBySource.fitbit.resting_hr[idx21]).toBe(53);
		expect(daily.vitalsBySource.apple.hrv_ms[idx21]).toBe(68.5);
		expect(daily.vitalsBySource.fitbit.hrv_ms[idx21]).toBeNull();

		const sleep = await getSleepAnalytics(db, opts);
		expect(sleep.sessions[0].date).toBe('2026-12-21');

		const list = await getWorkoutsAnalytics(db, opts);
		expect(list.total).toBe(1);
		expect(list.workouts[0]).toMatchObject({ calories_kcal: 460, avg_cadence: 176, has_details: true, sources: ['apple', 'fitbit'] });

		const detail = await getWorkoutByIdAnalytics(db, 'apple:w-apple-1');
		expect(detail?.details.hr_zones?.z3_sec).toBe(720);
		expect(detail?.details.splits).toHaveLength(1);
		expect(detail?.siblings).toHaveLength(1);
		expect(detail?.siblings[0].source).toBe('fitbit');
		expect(detail?.siblings[0].samples).toEqual([{ t: 0, hr: 130, pace_sec_per_km: 318, elev_m: 22, cadence: 169 }]);
	});

	it('keeps primary HRV scale unblended and returns multi-source sleep siblings', async () => {
		const db = makeMemoryDb();
		await applySchema(db);

		await applyIngest(
			db,
			parseIngestPayload({
				source: 'fitbit',
				day: { date: '2026-12-21', steps: 9000, resting_hr: 54, hrv_ms: 61.2 },
				sleep: {
					id: 'slp-fb',
					start_time: '2026-12-20T23:00:00Z',
					end_time: '2026-12-21T07:10:00Z',
					deep_min: 95,
					rem_min: 115,
					light_min: 245,
					awake_min: 35,
					stages: [{ stage: 'deep', start_time: '2026-12-21T00:00:00Z', end_time: '2026-12-21T01:35:00Z', duration_sec: 5700 }]
				}
			})
		);
		await applyIngest(
			db,
			parseIngestPayload({
				source: 'apple',
				day: { date: '2026-12-21', steps: 6000, resting_hr: 56, hrv_ms: 74.8 },
				sleep: {
					id: 'slp-ap',
					start_time: '2026-12-20T23:05:00Z',
					end_time: '2026-12-21T07:05:00Z',
					deep_min: 70,
					rem_min: 105,
					light_min: 280,
					awake_min: 25,
					stages: [{ stage: 'rem', start_time: '2026-12-21T03:00:00Z', end_time: '2026-12-21T04:45:00Z', duration_sec: 6300 }]
				}
			})
		);

		const allDaily = await getDailyAnalyticsSeries(db, { range: '30d', source: 'all', unit: 'km' });
		const fbDaily = await getDailyAnalyticsSeries(db, { range: '30d', source: 'fitbit', unit: 'km' });
		const apDaily = await getDailyAnalyticsSeries(db, { range: '30d', source: 'apple', unit: 'km' });

		// RHR averages across sensors, HRV prefers apple (SDNN) without blending with fitbit (RMSSD)
		expect(allDaily.points[0]).toMatchObject({ steps: 9000, resting_hr: 55, hrv_ms: 74.8 });
		expect(fbDaily.points[0].hrv_ms).toBe(61.2);
		expect(apDaily.points[0].hrv_ms).toBe(74.8);

		const allSleep = await getSleepAnalytics(db, { range: '30d', source: 'all', unit: 'km' });
		expect(allSleep.sessions).toHaveLength(1);
		expect(allSleep.sessions[0].source).toBe('fitbit'); // longer duration
		expect(allSleep.sessions[0].sources).toEqual(['apple', 'fitbit']);
		expect(allSleep.sessions[0].siblings).toHaveLength(1);
		expect(allSleep.sessions[0].siblings[0].source).toBe('apple');
		expect(allSleep.sessions[0].siblings[0].stages).toHaveLength(1);

		const apSleep = await getSleepAnalytics(db, { range: '30d', source: 'apple', unit: 'km' });
		expect(apSleep.sessions[0].sources).toEqual(['apple']);
		expect(apSleep.sessions[0].siblings).toEqual([]);
	});

	it('protects private API endpoints and emits no-store / noindex headers', async () => {
		const config = {
			appSecret: 'test-secret-32-bytes-long-123456',
			apiSecret: 'api-read-token',
			ingestSecret: 'ingest-token'
		} as unknown as RuntimeConfig;

		const emptyCookies = makeFakeCookies();
		expect(await isPrivateApiAuthorized(new Request('https://run.nat.vg/api/v1/summary'), emptyCookies, config)).toBe(false);
		expect(
			await isPrivateApiAuthorized(
				new Request('https://run.nat.vg/api/v1/summary', { headers: { authorization: 'Bearer wrong' } }),
				emptyCookies,
				config
			)
		).toBe(false);
		expect(
			await isPrivateApiAuthorized(
				new Request('https://run.nat.vg/api/v1/summary', { headers: { authorization: 'Bearer api-read-token' } }),
				emptyCookies,
				config
			)
		).toBe(true);
		expect(
			await isPrivateApiAuthorized(
				new Request('https://run.nat.vg/api/v1/summary', { headers: { 'x-api-key': 'ingest-token' } }),
				emptyCookies,
				config
			)
		).toBe(true);

		const res = privateJson({ ok: true });
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
	});

	it('returns 3-device workout siblings sorted by source and ranks vitals by device priority', async () => {
		const db = makeMemoryDb();
		await applySchema(db);

		await applyIngest(
			db,
			parseIngestPayload({
				days: [
					{ device: 'Fitbit Charge 6', date: '2026-12-22', steps: 8000, resting_hr: 54, hrv_ms: 60.1 },
					{ device: 'Oura Ring Gen 4', date: '2026-12-22', steps: 7800, resting_hr: 52, hrv_ms: 58.4 },
					{ device: "Nat's Apple Watch Ultra 2", date: '2026-12-22', steps: 8500, resting_hr: 56, hrv_ms: 72.3 }
				],
				workouts: [
					{
						device: 'Fitbit Charge 6',
						id: 'w-fb',
						type: 'run',
						start_time: '2026-12-22T08:00:05Z',
						duration_sec: 1800,
						distance_m: 5980,
						avg_hr: 152,
						active_zone_minutes: 31,
						samples: [{ t: 0, hr: 132, pace_sec_per_km: 312, elev_m: 15, cadence: 170 }]
					},
					{
						device: "Nat's Apple Watch Ultra 2",
						id: 'w-aw',
						type: 'run',
						start_time: '2026-12-22T08:00:00Z',
						duration_sec: 1796,
						distance_m: 6010,
						avg_hr: 155,
						samples: [{ t: 0, hr: 135, pace_sec_per_km: 308, elev_m: 16, cadence: 174 }],
						sensor_tracks: [
							{
								device: "Nat's AirPods Pro 3",
								max_hr: 173,
								samples: [{ t: 0, hr: 137 }]
							}
						]
					}
				]
			})
		);

		const opts = { range: '30d' as const, source: 'all', unit: 'km' as const };
		const daily = await getDailyAnalyticsSeries(db, opts);
		// RHR averages across all 3 wearables (54, 52, 56 -> 54); HRV takes priority-3 apple-watch unblended
		expect(daily.points[0]).toMatchObject({ steps: 8500, resting_hr: 54, hrv_ms: 72.3 });
		expect(Object.keys(daily.vitalsBySource)).toEqual(['apple-watch', 'fitbit', 'oura']);

		const detail = await getWorkoutByIdAnalytics(db, 'apple-watch:w-aw');
		expect(detail?.workout.sources).toEqual(['airpods', 'apple-watch', 'fitbit']);
		expect(detail?.siblings.map((s) => s.source)).toEqual(['airpods', 'fitbit']);
		expect(detail?.siblings[0].samples).toHaveLength(1);
		expect(detail?.siblings[1].samples).toHaveLength(1);
	});
});
