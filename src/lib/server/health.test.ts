import { describe, expect, it } from 'vitest';
import { chunkDateRanges, fetchDailyRollup, fetchExercises, fetchSleepSessions, healthFetchJson } from './health';

describe('Google Health API v4', () => {
	it('chunks ranges to 90-day limits', () => {
		const chunks = chunkDateRanges('2026-01-01', '2026-07-01', 90);
		expect(chunks).toHaveLength(3);
		expect(chunks[0]).toEqual({ start: '2026-01-01', end: '2026-03-31' });
		expect(chunks[2].end).toBe('2026-07-01');
	});

	it('sends closed-open civil range and separates unworn vs zero-step days', async () => {
		let body: Record<string, unknown> = {};
		const mockFetch: typeof fetch = async (_input, init) => {
			body = JSON.parse(String(init?.body ?? '{}'));
			return new Response(
				JSON.stringify({
					rollupDataPoints: [
						{ range: { start: { date: { year: 2026, month: 12, day: 18 } } }, steps: { countSum: '8420' } },
						{ range: { start: { date: { year: 2026, month: 12, day: 19 } } }, steps: { countSum: '0' } },
						{ range: { start: { date: { year: 2026, month: 12, day: 20 } } } }
					]
				}),
				{ status: 200 }
			);
		};
		const pts = await fetchDailyRollup('tok', 'steps', '2026-12-18', '2026-12-20', 'users/me/dataSourceFamilies/google-wearables', { fetchFn: mockFetch });
		expect((body.range as { end: { date: { day: number } } }).end.date.day).toBe(21);
		expect(pts).toEqual([
			{ date: '2026-12-18', present: true, value: 8420 },
			{ date: '2026-12-19', present: true, value: 0 },
			{ date: '2026-12-20', present: false, value: 0 }
		]);
	});

	it('normalizes exercises with no workout names and snake_case filter', async () => {
		let seenUrl = '';
		const mockFetch: typeof fetch = async (input) => {
			seenUrl = String(input);
			return new Response(
				JSON.stringify({
					reconciledDataPoints: [
						{
							dataPointName: 'users/123/dataTypes/exercise/dataPoints/abc-99',
							exercise: {
								exerciseType: 'RUNNING',
								interval: { startTime: '2026-12-20T07:00:00Z', endTime: '2026-12-20T07:30:00Z' },
								metricsSummary: {
									distanceMillimeters: '6000000',
									averageHeartRateBeatsPerMinute: 162,
									activeZoneMinutes: 34
								}
							}
						}
					]
				}),
				{ status: 200 }
			);
		};
		const list = await fetchExercises('tok', '2026-12-18', '2026-12-20', undefined, { fetchFn: mockFetch });
		const filter = new URL(seenUrl).searchParams.get('filter') ?? '';
		expect(filter).toContain('exercise.interval.civil_start_time >= "2026-12-18T00:00:00"');
		expect(filter).toContain('exercise.interval.civil_start_time < "2026-12-21T00:00:00"');
		expect(list[0]).toMatchObject({
			id: 'abc-99',
			source: 'fitbit',
			type: 'run',
			date: '2026-12-20',
			distance_m: 6000,
			duration_sec: 1800,
			avg_pace_sec_per_km: 300,
			avg_hr: 162,
			active_zone_minutes: 34
		});
		expect('title' in list[0]).toBe(false);
	});

	it('detects non-Fitbit wearable device models on Google Health exercises and sleep', async () => {
		const mockFetch: typeof fetch = async (input) => {
			const url = String(input);
			if (url.includes('/exercise/')) {
				return new Response(
					JSON.stringify({
						reconciledDataPoints: [
							{
								dataPointName: 'users/1/dataTypes/exercise/dataPoints/pw-1',
								dataSource: { device: { model: 'Google Pixel Watch 3' } },
								exercise: {
									exerciseType: 'RUNNING',
									interval: { startTime: '2026-12-21T07:00:00Z', endTime: '2026-12-21T07:25:00Z' },
									metricsSummary: { distanceMillimeters: '5000000', averageHeartRateBeatsPerMinute: 155 }
								}
							}
						]
					})
				);
			}
			return new Response(
				JSON.stringify({
					reconciledDataPoints: [
						{
							dataPointName: 'users/1/dataTypes/sleep/dataPoints/slp-pw',
							device: { model: 'Oura Ring Gen 4' },
							sleep: {
								interval: { startTime: '2026-12-20T23:00:00Z', endTime: '2026-12-21T07:00:00Z' },
								summary: { minutesAsleep: 450, minutesAwake: 30, minutesInSleepPeriod: 480 }
							}
						}
					]
				})
			);
		};
		const ex = await fetchExercises('tok', '2026-12-21', '2026-12-21', undefined, { fetchFn: mockFetch });
		expect(ex[0].source).toBe('pixel-watch');
		const sl = await fetchSleepSessions('tok', '2026-12-20', '2026-12-21', undefined, { fetchFn: mockFetch });
		expect(sl[0].source).toBe('oura');
	});

	it('retries 429 and 503 with exponential backoff + jitter', async () => {
		let attempts = 0;
		const delays: number[] = [];
		const mockFetch: typeof fetch = async () => {
			attempts++;
			if (attempts === 1) return new Response('', { status: 429 });
			if (attempts === 2) return new Response('', { status: 503 });
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};
		const res = await healthFetchJson<{ ok: boolean }>('https://example.com', 'tok', {}, {
			fetchFn: mockFetch,
			baseDelayMs: 100,
			randomFn: () => 0.5,
			sleepFn: async (ms) => {
				delays.push(ms);
			}
		});
		expect(res.ok).toBe(true);
		expect(delays).toEqual([150, 250]);
	});
});
