import { getDb, kvGet, type DailyActivityRow, type WorkoutRow } from './db';
import { getRuntimeConfig } from './env-runtime';
import { buildStatsViewModel, parseQuery, type StatsViewModel } from '#lib/stats';

export async function loadStats(url: URL): Promise<{ vm: StatsViewModel; defaultUnit: 'km' | 'mi' }> {
	const config = getRuntimeConfig(url.origin);
	const db = await getDb();
	const parsed = parseQuery(url, config.defaultUnit);

	const [daily, workouts, demoFlag] = await Promise.all([
		db.query<DailyActivityRow>(
			'SELECT source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at FROM daily_activity ORDER BY date ASC, source ASC'
		),
		db.query<WorkoutRow>(
			'SELECT id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at FROM workouts ORDER BY date DESC, start_time DESC'
		),
		kvGet(db, 'demo_mode')
	]);

	return {
		defaultUnit: config.defaultUnit,
		vm: buildStatsViewModel(daily, workouts, {
			siteTitle: config.siteTitle,
			demoMode: demoFlag === 'true',
			source: parsed.source,
			range: parsed.range,
			unit: parsed.unit,
			metric: parsed.metric
		})
	};
}
