import { describe, expect, it } from 'vitest';
import { buildStatsViewModel, fmtDist, fmtPace, renderPreText } from './stats';
import type { DailyActivityRow, WorkoutRow } from './server/db/types';

describe('stats & pre renderer', () => {
	const daily: DailyActivityRow[] = [
		{ date: '2026-12-18', steps: 11200, distance_m: 8400, floors: 10, active_zone_minutes: 34, worn: 1, synced_at: '' },
		{ date: '2026-12-19', steps: 2100, distance_m: 1500, floors: 2, active_zone_minutes: 0, worn: 1, synced_at: '' },
		{ date: '2026-12-20', steps: 16400, distance_m: 12800, floors: 15, active_zone_minutes: 62, worn: 1, synced_at: '' }
	];
	const wRows: WorkoutRow[] = [
		{ id: 'w1', type: 'run', date: '2026-12-18', start_time: '2026-12-18T07:00:00Z', duration_sec: 1800, distance_m: 6000, avg_hr: 156, active_zone_minutes: 36, avg_pace_sec_per_km: 300, synced_at: '' },
		{ id: 'w2', type: 'run', date: '2026-12-20', start_time: '2026-12-20T08:00:00Z', duration_sec: 3200, distance_m: 10000, avg_hr: 152, active_zone_minutes: 58, avg_pace_sec_per_km: 320, synced_at: '' }
	];

	it('formats metric and imperial distances and paces', () => {
		expect(fmtDist(10000, 'km', 1)).toBe('10.0');
		expect(fmtDist(1609.344, 'mi', 2)).toBe('1.00');
		expect(fmtPace(300, 'km')).toBe('5:00');
		expect(fmtPace(300, 'mi')).toBe('8:03');
	});

	it('computes streaks, gap, totals, and renders bare pre text with no fake titles', () => {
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

		const text = renderPreText(vm);
		expect(text).toContain('run.nat');
		expect(text).toContain('2 runs');
		expect(text).toContain('streak 1');
		expect(text).toContain('gap 1');
		expect(text).toContain('2026-12-20  run    10.0');
		expect(text).toContain('152bpm   58azm');
		expect(text).not.toContain('Morning Waterfront');
	});
});
