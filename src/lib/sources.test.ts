import { describe, expect, it } from 'vitest';
import {
	formatSourceLabel,
	normalizeDeviceSource,
	sourceChartColor,
	sourceHrvScale,
	sourcePriority
} from './sources';

describe('device sources', () => {
	it('normalizes hardware names, HealthKit owner prefixes, model IDs, and pipe lists', () => {
		expect(normalizeDeviceSource("Nat's Apple Watch Ultra 2")).toBe('apple-watch');
		expect(normalizeDeviceSource('Watch7,5')).toBe('apple-watch');
		expect(normalizeDeviceSource("Nat's AirPods Pro 3")).toBe('airpods');
		expect(normalizeDeviceSource('Powerbeats Pro 2')).toBe('powerbeats');
		expect(normalizeDeviceSource("Nat's iPhone 17 Pro")).toBe('iphone');
		expect(normalizeDeviceSource('Google Pixel Watch 3')).toBe('pixel-watch');
		expect(normalizeDeviceSource('Fitbit Charge 6')).toBe('fitbit');
		expect(normalizeDeviceSource('Sense 2')).toBe('fitbit');
		expect(normalizeDeviceSource('Oura Ring Gen 4')).toBe('oura');
		expect(normalizeDeviceSource('Garmin Forerunner 965')).toBe('garmin');
		expect(normalizeDeviceSource('WHOOP 4.0')).toBe('whoop');
		expect(normalizeDeviceSource('Polar H10')).toBe('polar');
		expect(normalizeDeviceSource('COROS Pace 3')).toBe('coros');
		expect(normalizeDeviceSource('Suunto Race')).toBe('suunto');
		expect(normalizeDeviceSource('Withings Body Comp')).toBe('withings');
		expect(normalizeDeviceSource('Strava')).toBe('strava');
		expect(normalizeDeviceSource("Health|Nat's iPhone|Nat's Apple Watch")).toBe('apple-watch');
		expect(normalizeDeviceSource("all|Nat's AirPods Pro")).toBe('airpods');
		expect(normalizeDeviceSource('Wahoo TICKR')).toBe('wahoo-tickr');
		expect(normalizeDeviceSource('apple')).toBe('apple');
		expect(normalizeDeviceSource('all', 'fitbit')).toBe('fitbit');
		expect(normalizeDeviceSource('health', 'oura')).toBe('oura');
	});

	it('formats friendly labels and falls back to Title Case', () => {
		expect(formatSourceLabel('apple-watch')).toBe('Apple Watch');
		expect(formatSourceLabel('airpods')).toBe('AirPods');
		expect(formatSourceLabel('powerbeats')).toBe('Powerbeats');
		expect(formatSourceLabel('fitbit')).toBe('Fitbit');
		expect(formatSourceLabel('pixel-watch')).toBe('Pixel Watch');
		expect(formatSourceLabel('iphone')).toBe('iPhone');
		expect(formatSourceLabel('oura')).toBe('Oura');
		expect(formatSourceLabel('garmin')).toBe('Garmin');
		expect(formatSourceLabel('whoop')).toBe('WHOOP');
		expect(formatSourceLabel('coros')).toBe('COROS');
		expect(formatSourceLabel('wahoo-tickr')).toBe('Wahoo Tickr');
	});

	it('assigns device priorities and HRV scales', () => {
		expect(sourcePriority('apple-watch')).toBe(3);
		expect(sourcePriority('garmin')).toBe(3);
		expect(sourcePriority('pixel-watch')).toBe(3);
		expect(sourcePriority('fitbit')).toBe(2);
		expect(sourcePriority('oura')).toBe(2);
		expect(sourcePriority('airpods')).toBe(1);
		expect(sourcePriority('iphone')).toBe(1);

		expect(sourceHrvScale('apple-watch')).toBe('SDNN');
		expect(sourceHrvScale('apple')).toBe('SDNN');
		expect(sourceHrvScale('fitbit')).toBe('RMSSD');
		expect(sourceHrvScale('oura')).toBe('RMSSD');
		expect(sourceHrvScale('garmin')).toBe('RMSSD');
		expect(sourceHrvScale('airpods')).toBeNull();
	});

	it('assigns distinct colors for common wearables and cycles unknown fallbacks', () => {
		expect(sourceChartColor('apple-watch')).toBe('var(--chart-5)');
		expect(sourceChartColor('apple')).toBe('var(--chart-5)');
		expect(sourceChartColor('fitbit')).toBe('var(--chart-2)');
		expect(sourceChartColor('pixel-watch')).toBe('var(--chart-2)');
		expect(sourceChartColor('airpods')).toBe('var(--chart-3)');
		expect(sourceChartColor('oura')).toBe('var(--chart-4)');
		expect(sourceChartColor('garmin')).toBe('var(--chart-1)');
		expect(sourceChartColor('strava', 0)).toBe('var(--chart-4)');
		expect(sourceChartColor('wahoo-tickr', 1)).toBe('var(--chart-1)');
		expect(sourceChartColor('amazfit', 5)).toBe('var(--chart-4)');
	});
});
