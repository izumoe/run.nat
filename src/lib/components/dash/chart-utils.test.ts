import { describe, expect, it } from 'vitest';
import {
	alignWorkoutTelemetry,
	evenTickIndices,
	monotoneAreaPath,
	monotonePath,
	niceScale,
	sourceChartColor,
	topRoundedBarPath
} from './chart-utils';

describe('niceScale', () => {
	it('anchors bar ranges at zero with clean rounded steps', () => {
		const s = niceScale(0, 107.3, 4);
		expect(s.min).toBe(0);
		expect(s.max).toBeGreaterThanOrEqual(107.3);
		expect(s.step).toBe(25);
		expect(s.ticks).toEqual([0, 25, 50, 75, 100, 125]);
	});

	it('handles narrow float ranges like VO2 max', () => {
		const s = niceScale(50.4, 51.7, 4);
		expect(s.min).toBeLessThanOrEqual(50.4);
		expect(s.max).toBeGreaterThanOrEqual(51.7);
		expect(s.step).toBe(0.5);
		expect(s.ticks.length).toBeGreaterThanOrEqual(3);
	});

	it('expands flat constant series safely without NaN', () => {
		const s = niceScale(60, 60, 4);
		expect(s.min).toBeLessThan(60);
		expect(s.max).toBeGreaterThan(60);
		expect(s.step).toBeGreaterThan(0);
		expect(s.ticks.length).toBeGreaterThanOrEqual(2);
	});
});

describe('monotonePath', () => {
	it('handles empty, single, and two-point inputs', () => {
		expect(monotonePath([])).toBe('');
		expect(monotonePath([[10, 20]])).toBe('M10.0,20.0');
		expect(monotonePath([[0, 10], [50, 30]])).toBe('M0.0,10.0 L50.0,30.0');
	});

	it('emits cubic Bezier commands for 3+ points without NaN', () => {
		const p = monotonePath([
			[0, 100],
			[20, 60],
			[40, 80],
			[60, 20]
		]);
		expect(p.startsWith('M0.0,100.0 C')).toBe(true);
		expect(p.match(/C/g)?.length).toBe(3);
		expect(p).not.toContain('NaN');
	});

	it('closes monotone area path down to baseline', () => {
		const a = monotoneAreaPath(
			[
				[0, 80],
				[25, 40],
				[50, 60]
			],
			120
		);
		expect(a.endsWith('L50.0,120.0 L0.0,120.0 Z')).toBe(true);
		expect(monotoneAreaPath([[0, 80]], 120)).toBe('');
	});
});

describe('topRoundedBarPath', () => {
	it('renders flush flat bottom and rounded top corners', () => {
		const d = topRoundedBarPath(10, 20, 16, 40, 3);
		expect(d).toBe('M10.0,60.0 L10.0,23.0 Q10.0,20.0 13.0,20.0 L23.0,20.0 Q26.0,20.0 26.0,23.0 L26.0,60.0 Z');
	});

	it('clamps radius when bar is shorter than radius', () => {
		const d = topRoundedBarPath(10, 58, 12, 2, 5);
		expect(d).toContain('Q10.0,58.0 12.0,58.0');
		expect(topRoundedBarPath(10, 60, 12, 0, 3)).toBe('');
	});
});

describe('sourceChartColor', () => {
	it('maps known devices to consistent theme tokens and cycles unknown fallbacks', () => {
		expect(sourceChartColor('apple-watch')).toBe('var(--chart-5)');
		expect(sourceChartColor('fitbit')).toBe('var(--chart-2)');
		expect(sourceChartColor('airpods')).toBe('var(--chart-3)');
		expect(sourceChartColor('oura')).toBe('var(--chart-4)');
		expect(sourceChartColor('garmin')).toBe('var(--chart-1)');
		expect(sourceChartColor('strava', 0)).toBe('var(--chart-4)');
		expect(sourceChartColor('wahoo', 5)).toBe('var(--chart-4)');
	});
});

describe('evenTickIndices', () => {
	it('handles empty, short, and long label lengths without crowding ends', () => {
		expect(evenTickIndices(0, 6)).toEqual([]);
		expect(evenTickIndices(4, 6)).toEqual([0, 1, 2, 3]);
		expect(evenTickIndices(36, 6)).toEqual([0, 7, 14, 21, 28, 35]);
	});
});

describe('alignWorkoutTelemetry', () => {
	it('passes through a single track unchanged', () => {
		const res = alignWorkoutTelemetry([
			{
				source: 'apple',
				startTime: '2026-12-22T12:00:00Z',
				durationSec: 600,
				samples: [
					{ t: 0, hr: 120, pace_sec_per_km: 340 },
					{ t: 300, hr: 145, pace_sec_per_km: 310 }
				]
			}
		]);
		expect(res.timesSec).toEqual([0, 300]);
		expect(res.tracks).toEqual([{ source: 'apple', hr: [120, 145], pace_sec_per_km: [340, 310] }]);
	});

	it('aligns offset tracks onto a shared grid, snaps small offsets, and leaves large starts/gaps null', () => {
		const res = alignWorkoutTelemetry([
			{
				source: 'fitbit',
				startTime: '2026-12-22T12:00:00Z',
				durationSec: 1200,
				samples: [
					{ t: 0, hr: 100, pace_sec_per_km: 600 },
					{ t: 100, hr: 120, pace_sec_per_km: 580 },
					// Large 900s gap (> 30% of 1200s = 360s)
					{ t: 1000, hr: 150, pace_sec_per_km: 540 },
					{ t: 1200, hr: 160, pace_sec_per_km: 520 }
				]
			},
			{
				source: 'apple',
				startTime: '2026-12-22T12:00:12Z', // 12s offset (< 0.4 * ~52s gridStep -> snaps to 0)
				durationSec: 1188,
				samples: [
					{ t: 0, hr: 105, pace_sec_per_km: 590 },
					{ t: 200, hr: 118, pace_sec_per_km: 575 },
					{ t: 400, hr: 130, pace_sec_per_km: 560 },
					{ t: 600, hr: 140, pace_sec_per_km: 550 },
					{ t: 900, hr: 148, pace_sec_per_km: 538 },
					{ t: 1188, hr: 155, pace_sec_per_km: 525 }
				]
			}
		]);

		expect(res.timesSec[0]).toBe(0);
		expect(res.timesSec.at(-1)).toBe(1200);
		expect(res.tracks.map((t) => t.source)).toEqual(['apple', 'fitbit']);

		const apple = res.tracks[0];
		const fitbit = res.tracks[1];
		expect(apple.hr[0]).toBe(105);
		expect(fitbit.hr[0]).toBe(100);
		// Midpoint around 500-600s should be null in fitbit (gap 100..1000) and interpolated in apple
		const midIdx = res.timesSec.findIndex((t) => t >= 500 && t <= 600);
		expect(midIdx).toBeGreaterThan(0);
		expect(fitbit.hr[midIdx]).toBeNull();
		expect(apple.hr[midIdx]).not.toBeNull();
	});

	it('leaves a large late start as null at 0:00', () => {
		const res = alignWorkoutTelemetry([
			{
				source: 'fitbit',
				startTime: '2026-12-22T12:00:00Z',
				durationSec: 1000,
				samples: [
					{ t: 0, hr: 110, pace_sec_per_km: 400 },
					{ t: 1000, hr: 150, pace_sec_per_km: 380 }
				]
			},
			{
				source: 'apple',
				startTime: '2026-12-22T12:05:00Z', // 300s late start
				durationSec: 700,
				samples: [
					{ t: 0, hr: 120, pace_sec_per_km: 390 },
					{ t: 700, hr: 152, pace_sec_per_km: 375 }
				]
			}
		]);
		const apple = res.tracks.find((t) => t.source === 'apple')!;
		expect(apple.hr[0]).toBeNull();
		expect(apple.hr.at(-1)).toBe(152);
	});
});

