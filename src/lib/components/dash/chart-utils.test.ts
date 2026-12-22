import { describe, expect, it } from 'vitest';
import { monotoneAreaPath, monotonePath, niceScale, topRoundedBarPath } from './chart-utils';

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
