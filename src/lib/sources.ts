export const FALLBACK_SOURCE_COLORS = [
	'var(--chart-4)',
	'var(--chart-1)',
	'var(--chart-3)',
	'var(--chart-5)',
	'var(--chart-2)'
] as const;

const SOURCE_LABELS: Record<string, string> = {
	'apple-watch': 'Apple Watch',
	airpods: 'AirPods',
	powerbeats: 'Powerbeats',
	fitbit: 'Fitbit',
	'pixel-watch': 'Pixel Watch',
	iphone: 'iPhone',
	oura: 'Oura',
	garmin: 'Garmin',
	whoop: 'WHOOP',
	polar: 'Polar',
	coros: 'COROS',
	suunto: 'Suunto',
	withings: 'Withings',
	strava: 'Strava',
	apple: 'Apple'
};

const PRIORITY_3 = new Set(['apple-watch', 'garmin', 'pixel-watch', 'coros', 'polar', 'suunto', 'apple']);
const PRIORITY_2 = new Set(['fitbit', 'oura', 'whoop']);

const SDNN_SOURCES = new Set(['apple-watch', 'apple']);
const RMSSD_SOURCES = new Set(['fitbit', 'pixel-watch', 'oura', 'whoop', 'garmin', 'polar', 'coros', 'suunto']);

function normalizeSingleDevice(raw: string): string {
	const s = raw.trim().toLowerCase();
	if (!s || s === 'all' || s === 'health' || s === 'apple health' || s === 'google health') return '';

	if (s.includes('apple watch') || /\bwatch\d+,\d+\b/.test(s)) return 'apple-watch';
	if (s.includes('airpods')) return 'airpods';
	if (s.includes('powerbeats')) return 'powerbeats';
	if (s.includes('pixel watch')) return 'pixel-watch';
	if (s.includes('iphone')) return 'iphone';
	if (s.includes('fitbit') || /\b(?:charge|versa|sense|inspire|luxe)\s*\d*/.test(s)) return 'fitbit';
	if (s.includes('oura')) return 'oura';
	if (s.includes('garmin') || /\b(?:forerunner|fenix|epix|venu|instinct)\b/.test(s)) return 'garmin';
	if (s.includes('whoop')) return 'whoop';
	if (s.includes('polar')) return 'polar';
	if (s.includes('coros')) return 'coros';
	if (s.includes('suunto')) return 'suunto';
	if (s.includes('withings')) return 'withings';
	if (s.includes('strava')) return 'strava';

	const slug = s
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/^[-_]+|[-_]+$/g, '')
		.slice(0, 24);
	if (!slug || slug === 'all' || slug === 'health') return '';
	return slug;
}

export function sourcePriority(source: string): number {
	const key = source.trim().toLowerCase();
	if (PRIORITY_3.has(key)) return 3;
	if (PRIORITY_2.has(key)) return 2;
	return 1;
}

export function normalizeDeviceSource(raw: unknown, fallback = 'apple'): string {
	const fb = typeof fallback === 'string' ? normalizeSingleDevice(fallback) : '';
	const resolvedFallback = fb || 'apple';

	if (typeof raw !== 'string') return resolvedFallback;
	const trimmed = raw.trim();
	if (!trimmed) return resolvedFallback;

	if (trimmed.includes('|')) {
		const candidates = trimmed
			.split('|')
			.map((part) => normalizeSingleDevice(part))
			.filter(Boolean);
		if (candidates.length === 0) return resolvedFallback;
		candidates.sort((a, b) => sourcePriority(b) - sourcePriority(a));
		return candidates[0];
	}

	return normalizeSingleDevice(trimmed) || resolvedFallback;
}

export function formatSourceLabel(source: string): string {
	const key = source.trim().toLowerCase();
	if (SOURCE_LABELS[key]) return SOURCE_LABELS[key];
	return key
		.split(/[-_]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(' ');
}

export function sourceHrvScale(source: string): 'SDNN' | 'RMSSD' | null {
	const key = source.trim().toLowerCase();
	if (SDNN_SOURCES.has(key)) return 'SDNN';
	if (RMSSD_SOURCES.has(key)) return 'RMSSD';
	return null;
}

export function sourceChartColor(source: string, fallbackIndex = 0): string {
	const key = source.trim().toLowerCase();
	if (key === 'apple-watch' || key === 'apple') return 'var(--chart-5)';
	if (key === 'fitbit' || key === 'pixel-watch') return 'var(--chart-2)';
	if (key === 'airpods' || key === 'powerbeats') return 'var(--chart-3)';
	if (key === 'oura' || key === 'whoop') return 'var(--chart-4)';
	if (key === 'garmin' || key === 'coros' || key === 'polar' || key === 'suunto') return 'var(--chart-1)';
	const idx =
		((Math.floor(fallbackIndex) % FALLBACK_SOURCE_COLORS.length) + FALLBACK_SOURCE_COLORS.length) %
		FALLBACK_SOURCE_COLORS.length;
	return FALLBACK_SOURCE_COLORS[idx];
}
