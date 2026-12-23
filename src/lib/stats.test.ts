import { describe, expect, it } from 'vitest';
import { buildStatsViewModel, fmtDist, fmtPace, renderPreText } from './stats';
import type { DailyActivityRow, WorkoutRow } from './server/db/types';

describe('stats & pre renderer', () => {
	const daily: DailyActivityRow[] = [
		{ source: 'fitbit', date: '2026-12-18', steps: 11200, distance_m: 8400, floors: 10, active_zone_minutes: 34, worn: 1, synced_at: '' },
		{ source: 'fitbit', date: '2026-12-19', steps: 2100, distance_m: 1500, floors: 2, active_zone_minutes: 0, worn: 1, synced_at: '' },
		{ source: 'fitbit', date: '2026-12-20', steps: 16400, distance_m: 12800, floors: 15, active_zone_minutes: 62, worn: 1, synced_at: '' }
	];
	const wRows: WorkoutRow[] = [
		{ id: 'w1', source: 'fitbit', type: 'run', date: '2026-12-18', start_time: '2026-12-18T07:00:00Z', duration_sec: 1800, distance_m: 6000, avg_hr: 156, active_zone_minutes: 36, avg_pace_sec_per_km: 300, synced_at: '' },
		{ id: 'w2', source: 'fitbit', type: 'run', date: '2026-12-20', start_time: '2026-12-20T08:00:00Z', duration_sec: 3200, distance_m: 10000, avg_hr: 152, active_zone_minutes: 58, avg_pace_sec_per_km: 320, synced_at: '' }
	];

	it('formats metric and imperial distances and paces', () => {
		expect(fmtDist(10000, 'km', 1)).toBe('10.0');
		expect(fmtDist(1609.344, 'mi', 2)).toBe('1.00');
		expect(fmtPace(300, 'km')).toBe('5:00');
		expect(fmtPace(300, 'mi')).toBe('8:03');
	});

	it('computes streaks, gap, totals, and renders bare pre text with no fake titles or single-source tags', () => {
		const vm = buildStatsViewModel(daily, wRows, {
			siteTitle: 'run.nat',
			range: '90d',
			unit: 'km',
			metric: 'distance',
			today: '2026-12-20'
		});
		expect(vm.totals.runs).toBe(2);
		expect(vm.consistency.streak).toBe(1);
		expect(vm.consistency.gap).toBe(1);
		expect(vm.availableSources).toEqual(['fitbit']);

		const text = renderPreText(vm);
		expect(text).toContain('run.nat');
		expect(text).toContain('2 runs');
		expect(text).toContain('streak 1');
		expect(text).toContain('gap 1');
		expect(text).toContain('2026-12-20  run    10.0');
		expect(text).toContain('152bpm   58azm');
		expect(text).not.toContain('Morning Waterfront');
		expect(text).not.toContain('  fitbit');
	});

	it('merges daily maxima, deduplicates overlapping cross-source workouts with backfill, and keeps same-source workouts separate', () => {
		const multiDaily: DailyActivityRow[] = [
			...daily,
			{ source: 'apple', date: '2026-12-20', steps: 17100, distance_m: 12100, floors: 18, active_zone_minutes: 55, worn: 1, synced_at: '' },
			{ source: 'apple', date: '2026-12-21', steps: 7200, distance_m: 5400, floors: 6, active_zone_minutes: 22, worn: 1, synced_at: '' }
		];
		const multiWorkouts: WorkoutRow[] = [
			...wRows,
			// Overlaps w2 (2026-12-20 08:00Z fitbit run): apple lacks avg_hr, fitbit has avg_hr=152 & azm=58
			{ id: 'a1', source: 'apple', type: 'run', date: '2026-12-20', start_time: '2026-12-20T08:04:00Z', duration_sec: 3180, distance_m: 10100, avg_hr: null, active_zone_minutes: 0, avg_pace_sec_per_km: 315, synced_at: '' },
			// Two separate same-source runs close together must NOT collapse
			{ id: 'a2', source: 'apple', type: 'run', date: '2026-12-21', start_time: '2026-12-21T07:00:00Z', duration_sec: 900, distance_m: 3000, avg_hr: 145, active_zone_minutes: 15, avg_pace_sec_per_km: 300, synced_at: '' },
			{ id: 'a3', source: 'apple', type: 'run', date: '2026-12-21', start_time: '2026-12-21T07:08:00Z', duration_sec: 1200, distance_m: 4000, avg_hr: 160, active_zone_minutes: 22, avg_pace_sec_per_km: 300, synced_at: '' }
		];

		const merged = buildStatsViewModel(multiDaily, multiWorkouts, {
			siteTitle: 'run.nat',
			range: '90d',
			unit: 'km',
			metric: 'distance',
			today: '2026-12-21'
		});
		expect(merged.availableSources).toEqual(['apple', 'fitbit']);
		// w1 (fitbit) + merged(w2, a1) + a2 (apple) + a3 (apple) = 4 runs
		expect(merged.totals.runs).toBe(4);
		const day20 = merged.recentDays.find((d) => d.date === '2026-12-20');
		expect(day20).toMatchObject({ steps: 17100, distance_m: 12800, floors: 18, active_zone_minutes: 62, sources: ['apple', 'fitbit'] });

		const mergedRun20 = merged.recentWorkouts.find((w) => w.date === '2026-12-20');
		expect(mergedRun20).toMatchObject({
			distance_m: 10000, // fitbit had both distance + hr so it scored higher (4 vs apple 3)
			avg_hr: 152,
			active_zone_minutes: 58,
			sources: ['apple', 'fitbit']
		});

		const text = renderPreText(merged);
		expect(text).not.toContain('apple+fitbit');
		expect(text).not.toContain('  apple');
		expect(text).not.toContain('  fitbit');

		const appleOnly = buildStatsViewModel(multiDaily, multiWorkouts, {
			siteTitle: 'run.nat',
			source: 'apple',
			range: '90d',
			unit: 'km',
			metric: 'distance',
			today: '2026-12-21'
		});
		expect(appleOnly.totals.runs).toBe(3);
		const appleText = renderPreText(appleOnly);
		expect(appleText.startsWith('run.nat\n')).toBe(true);
		expect(appleText).not.toContain('[apple]');
		expect(appleText).not.toContain('fitbit');
	});

	it('deduplicates 3-device overlapping workout (airpods + apple-watch + fitbit) with HR-only earbuds never beating GPS watch', () => {
		const multiWorkouts: WorkoutRow[] = [
			{ id: 'airpods:r1', source: 'airpods', type: 'run', date: '2026-12-20', start_time: '2026-12-20T08:00:10Z', duration_sec: 1800, distance_m: 0, avg_hr: 158, active_zone_minutes: 0, avg_pace_sec_per_km: null, synced_at: '' },
			{ id: 'apple-watch:r1', source: 'apple-watch', type: 'run', date: '2026-12-20', start_time: '2026-12-20T08:00:00Z', duration_sec: 1802, distance_m: 6010, avg_hr: 156, active_zone_minutes: 0, avg_pace_sec_per_km: 300, synced_at: '' },
			{ id: 'fitbit:r1', source: 'fitbit', type: 'run', date: '2026-12-20', start_time: '2026-12-20T08:00:05Z', duration_sec: 1805, distance_m: 5980, avg_hr: 154, active_zone_minutes: 33, avg_pace_sec_per_km: 302, synced_at: '' }
		];
		const vm = buildStatsViewModel(daily, multiWorkouts, {
			siteTitle: 'run.nat',
			range: '90d',
			unit: 'km',
			metric: 'distance',
			today: '2026-12-20'
		});
		expect(vm.availableSources).toEqual(['airpods', 'apple-watch', 'fitbit']);
		expect(vm.totals.runs).toBe(1);
		expect(vm.recentWorkouts[0]).toMatchObject({
			id: 'apple-watch:r1',
			source: 'apple-watch',
			distance_m: 6010,
			avg_hr: 156,
			active_zone_minutes: 33,
			sources: ['airpods', 'apple-watch', 'fitbit']
		});
		expect(renderPreText(vm)).not.toContain('airpods+apple-watch+fitbit');
	});
});
