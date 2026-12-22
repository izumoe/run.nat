import type { DbClient } from './db/types';

function createRng(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function addDaysUtc(dateIso: string, delta: number): string {
	const [y, m, d] = dateIso.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function getWeekdayUtc(dateIso: string): number {
	const [y, m, d] = dateIso.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export async function clearHealthData(db: DbClient): Promise<void> {
	await db.execute('DELETE FROM workouts');
	await db.execute('DELETE FROM daily_activity');
	await db.execute("DELETE FROM kv WHERE key IN ('last_sync_at', 'last_ingest_at', 'demo_mode')");
}

export async function seedDemoData(
	db: DbClient,
	options: { endDate?: string; days?: number } = {}
): Promise<{ dailyRows: number; workoutRows: number; startDate: string; endDate: string }> {
	const days = options.days ?? 365;
	const endDate = options.endDate ?? new Date().toISOString().slice(0, 10);
	const startDate = addDaysUtc(endDate, -(days - 1));
	const rng = createRng(20261221);
	const nowIso = new Date().toISOString();
	const unwornOffsets = new Set([42, 43, 118, 119, 120, 211, 287]);

	let dailyRows = 0;
	let workoutRows = 0;

	for (let i = 0; i < days; i++) {
		const date = addDaysUtc(startDate, i);
		const offset = days - 1 - i;
		const dow = getWeekdayUtc(date);

		if (unwornOffsets.has(offset)) {
			await db.execute(
				`INSERT INTO daily_activity (source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at)
				 VALUES ('fitbit', ?, 0, 0, 0, 0, 0, ?)
				 ON CONFLICT(source, date) DO UPDATE SET steps=0, distance_m=0, floors=0, active_zone_minutes=0, worn=0, synced_at=excluded.synced_at`,
				[date, nowIso]
			);
			dailyRows++;
			continue;
		}

		const seasonal = 1 + 0.14 * Math.sin((i / days) * Math.PI * 2 - 0.5);
		const isWeekend = dow === 0 || dow === 6;
		const runChance = dow === 0 ? 0.65 : dow === 2 || dow === 4 || dow === 6 ? 0.52 : 0.18;
		const roll = rng();

		let wSteps = 0;
		let wDist = 0;
		let wAzm = 0;

		if (roll < runChance) {
			const isLong = dow === 0 && rng() < 0.7;
			const isTempo = !isLong && dow === 4 && rng() < 0.5;
			const distKm = Math.round((isLong ? 11 + rng() * 9.5 : isTempo ? 6.5 + rng() * 5 : 4 + rng() * 5.2) * 100) / 100;
			const pace = Math.round(isLong ? 328 + rng() * 28 : isTempo ? 282 + rng() * 22 : 306 + rng() * 38);
			const durSec = Math.round(distKm * pace);
			const distM = Math.round(distKm * 1000);
			const avgHr = Math.round(isTempo ? 162 + rng() * 14 : isLong ? 148 + rng() * 12 : 144 + rng() * 16);
			const azm = Math.round((durSec / 60) * (isTempo ? 1.45 : 1.15));
			const startIso = `${date}T${isWeekend ? '08' : '06'}:${String(Math.floor(rng() * 59)).padStart(2, '0')}:00Z`;

			await db.execute(
				`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
				 VALUES (?, 'fitbit', 'run', ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET source='fitbit', type='run', date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=excluded.active_zone_minutes, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
				[`demo-run-${date}`, date, startIso, durSec, distM, avgHr, azm, Math.round(durSec / distKm), nowIso]
			);
			workoutRows++;
			wSteps = Math.round(distKm * (1290 + rng() * 110));
			wDist = distM;
			wAzm = azm;
		} else if (roll < runChance + 0.16) {
			const isHike = isWeekend && rng() < 0.45;
			const type = isHike ? 'hike' : 'walk';
			const distKm = Math.round((isHike ? 5.5 + rng() * 6 : 2.2 + rng() * 3.1) * 100) / 100;
			const pace = Math.round(isHike ? 840 + rng() * 180 : 660 + rng() * 90);
			const durSec = Math.round(distKm * pace);
			const distM = Math.round(distKm * 1000);
			const avgHr = Math.round(isHike ? 122 + rng() * 14 : 104 + rng() * 12);
			const azm = Math.round((durSec / 60) * (isHike ? 0.65 : 0.35));

			await db.execute(
				`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
				 VALUES (?, 'fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET source='fitbit', type=excluded.type, date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=excluded.active_zone_minutes, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
				[`demo-${type}-${date}`, type, date, `${date}T12:15:00Z`, durSec, distM, avgHr, azm, Math.round(durSec / distKm), nowIso]
			);
			workoutRows++;
			wSteps = Math.round(distKm * 1360);
			wDist = distM;
			wAzm = azm;
		} else if (roll < runChance + 0.24) {
			const isRide = rng() < 0.55;
			const type = isRide ? 'ride' : 'lift';
			const durSec = Math.round((isRide ? 35 + rng() * 50 : 30 + rng() * 25) * 60);
			const distM = isRide ? Math.round((14 + rng() * 24) * 1000) : 0;
			const avgHr = Math.round(isRide ? 138 + rng() * 16 : 118 + rng() * 14);
			const azm = Math.round((durSec / 60) * (isRide ? 0.95 : 0.6));

			await db.execute(
				`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
				 VALUES (?, 'fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET source='fitbit', type=excluded.type, date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=excluded.active_zone_minutes, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
				[`demo-${type}-${date}`, type, date, `${date}T18:00:00Z`, durSec, distM, avgHr, azm, distM > 0 ? Math.round(durSec / (distM / 1000)) : null, nowIso]
			);
			workoutRows++;
			wDist = distM;
			wAzm = azm;
		}

		const baseSteps = Math.round((isWeekend ? 4200 + rng() * 4800 : 3800 + rng() * 3900) * seasonal);
		const steps = Math.min(34000, baseSteps + wSteps);
		const distM = Math.round(baseSteps * 0.74 + wDist);
		const floors = Math.round(4 + rng() * 16 + (wDist > 5000 ? 6 + rng() * 10 : 0));
		const azm = Math.max(0, Math.round(wAzm + (baseSteps > 6500 ? 8 + rng() * 14 : rng() * 6)));

		await db.execute(
			`INSERT INTO daily_activity (source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at)
			 VALUES ('fitbit', ?, ?, ?, ?, ?, 1, ?)
			 ON CONFLICT(source, date) DO UPDATE SET steps=excluded.steps, distance_m=excluded.distance_m, floors=excluded.floors, active_zone_minutes=excluded.active_zone_minutes, worn=1, synced_at=excluded.synced_at`,
			[date, steps, distM, floors, azm, nowIso]
		);
		dailyRows++;
	}

	await db.execute(
		`INSERT INTO kv (key, value, updated_at) VALUES ('last_sync_at', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
		[nowIso, nowIso]
	);
	await db.execute(
		`INSERT INTO kv (key, value, updated_at) VALUES ('demo_mode', 'true', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
		[nowIso]
	);

	return { dailyRows, workoutRows, startDate, endDate };
}
