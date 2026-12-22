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
	await db.execute('DELETE FROM workout_details');
	await db.execute('DELETE FROM sleep_sessions');
	await db.execute('DELETE FROM daily_vitals');
	await db.execute('DELETE FROM workouts');
	await db.execute('DELETE FROM daily_activity');
	await db.execute("DELETE FROM kv WHERE key IN ('last_sync_at', 'last_ingest_at', 'demo_mode')");
}

interface SeededWorkoutMeta {
	id: string;
	source: string;
	type: string;
	date: string;
	startIso: string;
	durationSec: number;
	distanceM: number;
	avgHr: number;
	avgPace: number | null;
}

function buildHypnogramStages(
	startMs: number,
	endMs: number,
	deepSec: number,
	remSec: number,
	lightSec: number,
	awakeSec: number
): Array<{ stage: 'awake' | 'rem' | 'light' | 'deep'; start_time: string; end_time: string; duration_sec: number }> {
	const stages: Array<{ stage: 'awake' | 'rem' | 'light' | 'deep'; start_time: string; end_time: string; duration_sec: number }> = [];
	const cycles = 5;
	let cursorMs = startMs;
	const remWeights = [0.1, 0.18, 0.22, 0.25, 0.25];
	const deepWeights = [0.34, 0.28, 0.18, 0.12, 0.08];
	const lightShare = Math.round(lightSec / cycles / 2);
	const awakeChunk = Math.round(awakeSec / (cycles + 1));

	const pushStage = (stage: 'awake' | 'rem' | 'light' | 'deep', sec: number) => {
		if (sec <= 0) return;
		const st = new Date(cursorMs).toISOString().replace('.000Z', 'Z');
		cursorMs += sec * 1000;
		const en = new Date(cursorMs).toISOString().replace('.000Z', 'Z');
		stages.push({ stage, start_time: st, end_time: en, duration_sec: sec });
	};

	pushStage('awake', Math.max(120, Math.round(awakeChunk * 0.8)));
	for (let c = 0; c < cycles; c++) {
		pushStage('light', lightShare);
		pushStage('deep', Math.round(deepSec * deepWeights[c]));
		pushStage('light', lightShare);
		pushStage('rem', Math.round(remSec * remWeights[c]));
		if (c < cycles - 1) {
			pushStage('awake', awakeChunk);
		}
	}
	const remaining = Math.round((endMs - cursorMs) / 1000);
	if (remaining > 0) pushStage('awake', remaining);
	return stages;
}

async function insertWorkoutDetails(
	db: DbClient,
	w: SeededWorkoutMeta,
	rng: () => number,
	nowIso: string
): Promise<void> {
	const isRun = w.type === 'run';
	const isRide = w.type === 'ride';
	const kcalRate = isRun ? 11.2 : isRide ? 9.6 : w.type === 'hike' ? 7.8 : w.type === 'lift' ? 6.4 : 4.5;
	const caloriesKcal = Math.round((w.durationSec / 60) * kcalRate * (0.92 + rng() * 0.16));
	const elevationM = w.distanceM > 0 ? Math.round((w.distanceM / 1000) * (w.type === 'hike' ? 42 : isRide ? 16 : 9) * (0.5 + rng())) : 0;
	const avgCadence = isRun ? Math.round(168 + rng() * 14) : w.type === 'walk' || w.type === 'hike' ? Math.round(108 + rng() * 14) : null;
	const avgStrideM = avgCadence && w.distanceM > 0 ? Math.round((w.distanceM / ((w.durationSec / 60) * avgCadence)) * 100) / 100 : null;
	const maxHr = Math.min(198, Math.round(w.avgHr + 11 + rng() * 12));

	const zShares = isRun
		? w.avgHr >= 160
			? [0.05, 0.15, 0.28, 0.38, 0.14]
			: [0.08, 0.34, 0.42, 0.14, 0.02]
		: isRide
			? [0.14, 0.38, 0.32, 0.13, 0.03]
			: [0.42, 0.38, 0.16, 0.04, 0.0];
	const hrZones = {
		z1_sec: Math.round(w.durationSec * zShares[0]),
		z2_sec: Math.round(w.durationSec * zShares[1]),
		z3_sec: Math.round(w.durationSec * zShares[2]),
		z4_sec: Math.round(w.durationSec * zShares[3]),
		z5_sec: Math.round(w.durationSec * zShares[4])
	};

	const splits: Array<{
		index: number;
		distance_m: number;
		duration_sec: number;
		avg_pace_sec_per_km: number | null;
		avg_hr: number | null;
		elevation_m: number | null;
	}> = [];
	if (w.distanceM >= 1000 && w.avgPace) {
		const fullKms = Math.floor(w.distanceM / 1000);
		const splitCount = Math.min(fullKms, 25);
		const baseElev = elevationM / Math.max(1, splitCount);
		for (let s = 1; s <= splitCount; s++) {
			const drift = (s / splitCount - 0.5) * 14;
			const pace = Math.round(w.avgPace + (rng() - 0.5) * 22 + (isRun ? -drift * 0.4 : 0));
			const hr = Math.round(w.avgHr - 7 + (s / splitCount) * 12 + (rng() - 0.5) * 5);
			splits.push({
				index: s,
				distance_m: 1000,
				duration_sec: pace,
				avg_pace_sec_per_km: pace,
				avg_hr: Math.min(maxHr, hr),
				elevation_m: Math.round(baseElev * (0.4 + rng() * 1.2))
			});
		}
	}

	const sampleCount = 36;
	const samples: Array<{
		t: number;
		hr: number | null;
		pace_sec_per_km: number | null;
		elev_m: number | null;
		cadence: number | null;
	}> = [];
	let elevCursor = 18 + rng() * 40;
	for (let k = 0; k < sampleCount; k++) {
		const frac = k / (sampleCount - 1);
		const t = Math.round(frac * w.durationSec);
		const warmup = Math.min(1, frac * 5);
		const hr = Math.min(
			maxHr,
			Math.round(w.avgHr - 22 * (1 - warmup) + Math.sin(frac * Math.PI * 3) * 5 + (rng() - 0.5) * 6 + frac * 7)
		);
		const pace = w.avgPace
			? Math.round(w.avgPace * (1 + (1 - warmup) * 0.08 + Math.sin(frac * Math.PI * 4) * 0.04 + (rng() - 0.5) * 0.05))
			: null;
		elevCursor = Math.max(2, elevCursor + (Math.sin(frac * Math.PI * 2.5) * 2.6 + (rng() - 0.45) * 1.8));
		const cadence = avgCadence ? Math.round(avgCadence + (rng() - 0.5) * 8) : null;
		samples.push({ t, hr, pace_sec_per_km: pace, elev_m: Math.round(elevCursor * 10) / 10, cadence });
	}

	await db.execute(
		`INSERT INTO workout_details (workout_id, calories_kcal, elevation_m, avg_cadence, avg_stride_m, max_hr, hr_zones_json, splits_json, samples_json, synced_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(workout_id) DO UPDATE SET calories_kcal=excluded.calories_kcal, elevation_m=excluded.elevation_m, avg_cadence=excluded.avg_cadence, avg_stride_m=excluded.avg_stride_m, max_hr=excluded.max_hr, hr_zones_json=excluded.hr_zones_json, splits_json=excluded.splits_json, samples_json=excluded.samples_json, synced_at=excluded.synced_at`,
		[
			w.id,
			caloriesKcal,
			elevationM,
			avgCadence,
			avgStrideM,
			maxHr,
			JSON.stringify(hrZones),
			splits.length ? JSON.stringify(splits) : null,
			JSON.stringify(samples),
			nowIso
		]
	);
}

export async function seedDemoData(
	db: DbClient,
	options: { endDate?: string; days?: number } = {}
): Promise<{
	dailyRows: number;
	workoutRows: number;
	vitalsRows: number;
	sleepRows: number;
	startDate: string;
	endDate: string;
}> {
	const days = options.days ?? 365;
	const endDate = options.endDate ?? new Date().toISOString().slice(0, 10);
	const startDate = addDaysUtc(endDate, -(days - 1));
	const rng = createRng(20261221);
	const nowIso = new Date().toISOString();
	const unwornOffsets = new Set([42, 43, 118, 119, 120, 211, 287]);

	let dailyRows = 0;
	let workoutRows = 0;
	const seededWorkouts: SeededWorkoutMeta[] = [];
	const stepsByDate = new Map<string, number>();
	const dailyByDate = new Map<string, { steps: number; distM: number; floors: number; azm: number }>();
	const fitbitWorkoutDates = new Set<string>();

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
			const avgPace = Math.round(durSec / distKm);
			const id = `demo-run-${date}`;

			await db.execute(
				`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
				 VALUES (?, 'fitbit', 'run', ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET source='fitbit', type='run', date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=excluded.active_zone_minutes, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
				[id, date, startIso, durSec, distM, avgHr, azm, avgPace, nowIso]
			);
			seededWorkouts.push({ id, source: 'fitbit', type: 'run', date, startIso, durationSec: durSec, distanceM: distM, avgHr, avgPace });
			fitbitWorkoutDates.add(date);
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
			const startIso = `${date}T12:15:00Z`;
			const avgPace = Math.round(durSec / distKm);
			const id = `demo-${type}-${date}`;

			await db.execute(
				`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
				 VALUES (?, 'fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET source='fitbit', type=excluded.type, date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=excluded.active_zone_minutes, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
				[id, type, date, startIso, durSec, distM, avgHr, azm, avgPace, nowIso]
			);
			seededWorkouts.push({ id, source: 'fitbit', type, date, startIso, durationSec: durSec, distanceM: distM, avgHr, avgPace });
			fitbitWorkoutDates.add(date);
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
			const startIso = `${date}T18:00:00Z`;
			const avgPace = distM > 0 ? Math.round(durSec / (distM / 1000)) : null;
			const id = `demo-${type}-${date}`;

			await db.execute(
				`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
				 VALUES (?, 'fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET source='fitbit', type=excluded.type, date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=excluded.active_zone_minutes, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
				[id, type, date, startIso, durSec, distM, avgHr, azm, avgPace, nowIso]
			);
			seededWorkouts.push({ id, source: 'fitbit', type, date, startIso, durationSec: durSec, distanceM: distM, avgHr, avgPace });
			fitbitWorkoutDates.add(date);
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
		stepsByDate.set(date, steps);
		dailyByDate.set(date, { steps, distM, floors, azm });
		dailyRows++;
	}

	// Second deterministic PRNG so public fitbit daily_activity/workouts remain byte-identical
	const rng2 = createRng(20261222);
	let vitalsRows = 0;
	let sleepRows = 0;
	const vitalsByDate = new Map<
		string,
		{
			restingHr: number;
			hrvMs: number;
			spo2Pct: number;
			vo2Max: number;
			respiratoryRate: number;
			activeKcal: number;
			totalKcal: number;
			weightKg: number;
		}
	>();
	const sleepByDate = new Map<
		string,
		{ startMs: number; endMs: number; asleepMin: number; awakeMin: number; deepPct: number; remPct: number }
	>();

	for (let i = 0; i < days; i++) {
		const date = addDaysUtc(startDate, i);
		const offset = days - 1 - i;
		if (unwornOffsets.has(offset)) continue;

		const dow = getWeekdayUtc(date);
		const isWeekend = dow === 0 || dow === 6;
		const progress = i / Math.max(1, days - 1);
		const dailySteps = stepsByDate.get(date) ?? 7500;
		const loadFactor = Math.min(1.4, dailySteps / 14000);

		const restingHr = Math.round(57 - progress * 4 + (rng2() - 0.5) * 5 + loadFactor * 1.8);
		const hrvMs = Math.round((56 + progress * 12 + (rng2() - 0.45) * 18 - loadFactor * 6) * 10) / 10;
		const spo2Pct = Math.round((96.4 + rng2() * 2.1) * 10) / 10;
		const vo2Max = Math.round((47.5 + progress * 3.8 + Math.sin(i / 28) * 0.6 + (rng2() - 0.5) * 0.4) * 10) / 10;
		const respiratoryRate = Math.round((13.4 + (rng2() - 0.5) * 1.8) * 10) / 10;
		const activeKcal = Math.round(320 + dailySteps * 0.042 + rng2() * 140);
		const totalKcal = Math.round(1680 + activeKcal + rng2() * 120);
		const weightKg = Math.round((71.4 - progress * 1.9 + Math.sin(i / 18) * 0.5 + (rng2() - 0.5) * 0.4) * 100) / 100;

		await db.execute(
			`INSERT INTO daily_vitals (source, date, resting_hr, hrv_ms, spo2_pct, vo2_max, respiratory_rate, active_kcal, total_kcal, weight_kg, synced_at)
			 VALUES ('fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(source, date) DO UPDATE SET resting_hr=excluded.resting_hr, hrv_ms=excluded.hrv_ms, spo2_pct=excluded.spo2_pct, vo2_max=excluded.vo2_max, respiratory_rate=excluded.respiratory_rate, active_kcal=excluded.active_kcal, total_kcal=excluded.total_kcal, weight_kg=excluded.weight_kg, synced_at=excluded.synced_at`,
			[date, restingHr, hrvMs, spo2Pct, vo2Max, respiratoryRate, activeKcal, totalKcal, weightKg, nowIso]
		);
		vitalsByDate.set(date, { restingHr, hrvMs, spo2Pct, vo2Max, respiratoryRate, activeKcal, totalKcal, weightKg });
		vitalsRows++;

		const prevDate = addDaysUtc(date, -1);
		const bedMin = Math.round((isWeekend ? 23 * 60 + 45 : 23 * 60 + 10) + (rng2() - 0.5) * 70);
		const bedUtcDay = bedMin >= 24 * 60 ? date : prevDate;
		const bedNorm = ((bedMin % (24 * 60)) + 24 * 60) % (24 * 60);
		const sleepStartIso = `${bedUtcDay}T${String(Math.floor(bedNorm / 60)).padStart(2, '0')}:${String(bedNorm % 60).padStart(2, '0')}:00Z`;
		const startMs = Date.parse(sleepStartIso);

		const asleepMin = Math.round((isWeekend ? 470 : 432) + (rng2() - 0.5) * 95);
		const awakeMin = Math.round(22 + rng2() * 34);
		const deepPct = 0.16 + rng2() * 0.08;
		const remPct = 0.21 + rng2() * 0.08;
		const deepSec = Math.round(asleepMin * deepPct) * 60;
		const remSec = Math.round(asleepMin * remPct) * 60;
		const awakeSec = awakeMin * 60;
		const lightSec = Math.max(60, asleepMin * 60 - deepSec - remSec);
		const durationSec = deepSec + remSec + lightSec;
		const inBedSec = durationSec + awakeSec;
		const endMs = startMs + inBedSec * 1000;
		const sleepEndIso = new Date(endMs).toISOString().replace('.000Z', 'Z');
		const efficiencyPct = Math.round((durationSec / inBedSec) * 100);
		const stages = buildHypnogramStages(startMs, endMs, deepSec, remSec, lightSec, awakeSec);

		await db.execute(
			`INSERT INTO sleep_sessions (id, source, date, start_time, end_time, duration_sec, in_bed_sec, deep_sec, rem_sec, light_sec, awake_sec, efficiency_pct, stages_json, synced_at)
			 VALUES (?, 'fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET source='fitbit', date=excluded.date, start_time=excluded.start_time, end_time=excluded.end_time, duration_sec=excluded.duration_sec, in_bed_sec=excluded.in_bed_sec, deep_sec=excluded.deep_sec, rem_sec=excluded.rem_sec, light_sec=excluded.light_sec, awake_sec=excluded.awake_sec, efficiency_pct=excluded.efficiency_pct, stages_json=excluded.stages_json, synced_at=excluded.synced_at`,
			[
				`demo-sleep-${date}`,
				date,
				sleepStartIso,
				sleepEndIso,
				durationSec,
				inBedSec,
				deepSec,
				remSec,
				lightSec,
				awakeSec,
				efficiencyPct,
				JSON.stringify(stages),
				nowIso
			]
		);
		sleepByDate.set(date, { startMs, endMs, asleepMin, awakeMin, deepPct, remPct });
		sleepRows++;
	}

	for (const w of seededWorkouts) {
		await insertWorkoutDetails(db, w, rng2, nowIso);
	}

	// Third deterministic PRNG for overlapping recent Apple Watch & AirPods data (keeps Fitbit rows untouched)
	const rng3 = createRng(20261223);
	const overlapCutoffDate = addDaysUtc(endDate, -44);
	const sleepCutoffDate = addDaysUtc(endDate, -29);
	const airpodsCutoffDate = addDaysUtc(endDate, -29);
	const flagshipDates = new Set([endDate, addDaysUtc(endDate, -2)]);
	const watchActivityDates = new Set<string>();
	const watchHigherDates = new Set<string>();

	for (const w of seededWorkouts) {
		if (w.date < overlapCutoffDate) continue;
		const forceOverlap = flagshipDates.has(w.date);
		if (!forceOverlap && rng3() >= 0.55) continue;

		const startShiftSec = Math.round(6 + rng3() * 18);
		const durDeltaSec = Math.round((rng3() - 0.5) * 28);
		const startIso = new Date(Date.parse(w.startIso) + startShiftSec * 1000).toISOString().replace('.000Z', 'Z');
		const durSec = Math.max(60, w.durationSec + durDeltaSec);
		const distM = w.distanceM > 0 ? Math.max(100, Math.round(w.distanceM * (1 + (rng3() - 0.5) * 0.024))) : 0;
		const avgHr = Math.round(w.avgHr + (rng3() - 0.5) * 6);
		const avgPace = distM >= 100 ? Math.round(durSec / (distM / 1000)) : null;
		const id = `apple-watch:${w.id}`;

		await db.execute(
			`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
			 VALUES (?, 'apple-watch', ?, ?, ?, ?, ?, ?, 0, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET source='apple-watch', type=excluded.type, date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=0, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
			[id, w.type, w.date, startIso, durSec, distM, avgHr, avgPace, nowIso]
		);
		await insertWorkoutDetails(
			db,
			{ id, source: 'apple-watch', type: w.type, date: w.date, startIso, durationSec: durSec, distanceM: distM, avgHr, avgPace },
			rng3,
			nowIso
		);
		watchActivityDates.add(w.date);
		workoutRows++;
	}

	// Up to 3 Apple Watch-only workouts in the last 30 days on days with no Fitbit workout
	const watchOnlyCandidates: string[] = [];
	for (let offset = 1; offset <= 29; offset++) {
		if (unwornOffsets.has(offset)) continue;
		const d = addDaysUtc(endDate, -offset);
		if (!fitbitWorkoutDates.has(d)) watchOnlyCandidates.push(d);
	}
	for (let idx = 0; idx < Math.min(3, watchOnlyCandidates.length); idx++) {
		const date = watchOnlyCandidates[idx];
		const isRun = idx === 0;
		const type = isRun ? 'run' : 'walk';
		const distKm = Math.round((isRun ? 6.2 + rng3() * 2.8 : 3.0 + rng3() * 1.6) * 100) / 100;
		const pace = Math.round(isRun ? 308 + rng3() * 24 : 675 + rng3() * 65);
		const durSec = Math.round(distKm * pace);
		const distM = Math.round(distKm * 1000);
		const avgHr = Math.round(isRun ? 154 + rng3() * 10 : 108 + rng3() * 10);
		const startIso = `${date}T${isRun ? '07:20:00Z' : '17:35:00Z'}`;
		const avgPace = Math.round(durSec / distKm);
		const id = `apple-watch:demo-only-${type}-${date}`;

		await db.execute(
			`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
			 VALUES (?, 'apple-watch', ?, ?, ?, ?, ?, ?, 0, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET source='apple-watch', type=excluded.type, date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=excluded.distance_m, avg_hr=excluded.avg_hr, active_zone_minutes=0, avg_pace_sec_per_km=excluded.avg_pace_sec_per_km, synced_at=excluded.synced_at`,
			[id, type, date, startIso, durSec, distM, avgHr, avgPace, nowIso]
		);
		await insertWorkoutDetails(
			db,
			{ id, source: 'apple-watch', type, date, startIso, durationSec: durSec, distanceM: distM, avgHr, avgPace },
			rng3,
			nowIso
		);
		watchActivityDates.add(date);
		watchHigherDates.add(date);
		workoutRows++;
	}

	// Overlapping Apple Watch daily activity, vitals (SDNN HRV higher than Fitbit RMSSD), and sleep sessions
	for (let offset = 0; offset < 45; offset++) {
		if (unwornOffsets.has(offset)) continue;
		const date = addDaysUtc(endDate, -offset);
		const fbDaily = dailyByDate.get(date);
		const fbVitals = vitalsByDate.get(date);
		if (!fbDaily || !fbVitals) continue;

		const includeDaily = watchActivityDates.has(date) || flagshipDates.has(date) || rng3() < 0.45;
		if (includeDaily) {
			const watchWins = watchHigherDates.has(date) || rng3() < 0.15;
			const scale = watchWins ? 1.03 + rng3() * 0.09 : 0.45 + rng3() * 0.4;
			const steps = Math.round(fbDaily.steps * scale);
			const distM = Math.round(fbDaily.distM * scale);
			const floors = Math.max(0, Math.round(fbDaily.floors * scale));

			await db.execute(
				`INSERT INTO daily_activity (source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at)
				 VALUES ('apple-watch', ?, ?, ?, ?, 0, 1, ?)
				 ON CONFLICT(source, date) DO UPDATE SET steps=excluded.steps, distance_m=excluded.distance_m, floors=excluded.floors, active_zone_minutes=0, worn=1, synced_at=excluded.synced_at`,
				[date, steps, distM, floors, nowIso]
			);
			dailyRows++;

			const rhr = Math.round(fbVitals.restingHr + (rng3() - 0.5) * 4);
			// Apple Watch reports HRV as SDNN, typically higher than Fitbit's RMSSD scale
			const hrvMs = Math.round((fbVitals.hrvMs + 6 + rng3() * 8) * 10) / 10;
			const spo2Pct = Math.min(100, Math.round((fbVitals.spo2Pct + (rng3() - 0.5) * 0.6) * 10) / 10);
			const vo2Max = Math.round((fbVitals.vo2Max + (rng3() - 0.5) * 0.8) * 10) / 10;
			const respRate = Math.round((fbVitals.respiratoryRate + (rng3() - 0.5) * 0.8) * 10) / 10;
			const activeKcal = Math.round(fbVitals.activeKcal * (0.94 + rng3() * 0.12));
			const totalKcal = Math.round(fbVitals.totalKcal * (0.94 + rng3() * 0.12));

			await db.execute(
				`INSERT INTO daily_vitals (source, date, resting_hr, hrv_ms, spo2_pct, vo2_max, respiratory_rate, active_kcal, total_kcal, weight_kg, synced_at)
				 VALUES ('apple-watch', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
				 ON CONFLICT(source, date) DO UPDATE SET resting_hr=excluded.resting_hr, hrv_ms=excluded.hrv_ms, spo2_pct=excluded.spo2_pct, vo2_max=excluded.vo2_max, respiratory_rate=excluded.respiratory_rate, active_kcal=excluded.active_kcal, total_kcal=excluded.total_kcal, weight_kg=NULL, synced_at=excluded.synced_at`,
				[date, rhr, hrvMs, spo2Pct, vo2Max, respRate, activeKcal, totalKcal, nowIso]
			);
			vitalsRows++;
		}

		const fbSleep = sleepByDate.get(date);
		if (fbSleep && date >= sleepCutoffDate && (flagshipDates.has(date) || rng3() < 0.45)) {
			const shiftMs = Math.round((rng3() - 0.5) * 18) * 60_000;
			const startMs = fbSleep.startMs + shiftMs;
			const asleepMin = Math.max(240, Math.round(fbSleep.asleepMin + (rng3() - 0.5) * 26));
			const awakeMin = Math.max(8, Math.round(fbSleep.awakeMin * (0.65 + rng3() * 0.35)));
			const deepPct = 0.12 + rng3() * 0.04;
			const remPct = Math.max(0.16, Math.min(0.28, fbSleep.remPct + (rng3() - 0.5) * 0.04));
			const deepSec = Math.round(asleepMin * deepPct) * 60;
			const remSec = Math.round(asleepMin * remPct) * 60;
			const awakeSec = awakeMin * 60;
			const lightSec = Math.max(60, asleepMin * 60 - deepSec - remSec);
			const durationSec = deepSec + remSec + lightSec;
			const inBedSec = durationSec + awakeSec;
			const endMs = startMs + inBedSec * 1000;
			const efficiencyPct = Math.round((durationSec / inBedSec) * 100);
			const sleepStartIso = new Date(startMs).toISOString().replace('.000Z', 'Z');
			const sleepEndIso = new Date(endMs).toISOString().replace('.000Z', 'Z');
			const stages = buildHypnogramStages(startMs, endMs, deepSec, remSec, lightSec, awakeSec);

			await db.execute(
				`INSERT INTO sleep_sessions (id, source, date, start_time, end_time, duration_sec, in_bed_sec, deep_sec, rem_sec, light_sec, awake_sec, efficiency_pct, stages_json, synced_at)
				 VALUES (?, 'apple-watch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET source='apple-watch', date=excluded.date, start_time=excluded.start_time, end_time=excluded.end_time, duration_sec=excluded.duration_sec, in_bed_sec=excluded.in_bed_sec, deep_sec=excluded.deep_sec, rem_sec=excluded.rem_sec, light_sec=excluded.light_sec, awake_sec=excluded.awake_sec, efficiency_pct=excluded.efficiency_pct, stages_json=excluded.stages_json, synced_at=excluded.synced_at`,
				[
					`apple-watch:demo-sleep-${date}`,
					date,
					sleepStartIso,
					sleepEndIso,
					durationSec,
					inBedSec,
					deepSec,
					remSec,
					lightSec,
					awakeSec,
					efficiencyPct,
					JSON.stringify(stages),
					nowIso
				]
			);
			sleepRows++;
		}
	}

	// Overlapping HR-only AirPods recordings over the last 30 days (creates 3-way & 2-way overlaps)
	for (const w of seededWorkouts) {
		if (w.date < airpodsCutoffDate) continue;
		if (w.type !== 'run' && w.type !== 'walk') continue;
		const forceOverlap = flagshipDates.has(w.date);
		if (!forceOverlap && rng3() >= 0.55) continue;

		const startShiftSec = Math.round(3 + rng3() * 11);
		const durDeltaSec = Math.round((rng3() - 0.5) * 20);
		const startIso = new Date(Date.parse(w.startIso) + startShiftSec * 1000).toISOString().replace('.000Z', 'Z');
		const durSec = Math.max(60, w.durationSec + durDeltaSec);
		const avgHr = Math.round(w.avgHr + (rng3() - 0.45) * 6);
		const maxHr = Math.min(198, Math.round(avgHr + 10 + rng3() * 11));
		const id = `airpods:${w.id}`;

		await db.execute(
			`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
			 VALUES (?, 'airpods', ?, ?, ?, ?, 0, ?, 0, NULL, ?)
			 ON CONFLICT(id) DO UPDATE SET source='airpods', type=excluded.type, date=excluded.date, start_time=excluded.start_time, duration_sec=excluded.duration_sec, distance_m=0, avg_hr=excluded.avg_hr, active_zone_minutes=0, avg_pace_sec_per_km=NULL, synced_at=excluded.synced_at`,
			[id, w.type, w.date, startIso, durSec, avgHr, nowIso]
		);

		const zShares =
			w.type === 'run'
				? avgHr >= 160
					? [0.05, 0.16, 0.27, 0.37, 0.15]
					: [0.09, 0.32, 0.42, 0.15, 0.02]
				: [0.4, 0.39, 0.17, 0.04, 0.0];
		const hrZones = {
			z1_sec: Math.round(durSec * zShares[0]),
			z2_sec: Math.round(durSec * zShares[1]),
			z3_sec: Math.round(durSec * zShares[2]),
			z4_sec: Math.round(durSec * zShares[3]),
			z5_sec: Math.round(durSec * zShares[4])
		};
		const samples: Array<{ t: number; hr: number; pace_sec_per_km: null; elev_m: null; cadence: null }> = [];
		const sampleCount = 36;
		for (let k = 0; k < sampleCount; k++) {
			const frac = k / (sampleCount - 1);
			const t = Math.round(frac * durSec);
			const warmup = Math.min(1, frac * 5);
			const hr = Math.min(
				maxHr,
				Math.round(avgHr - 19 * (1 - warmup) + Math.sin(frac * Math.PI * 3 + 0.3) * 5 + (rng3() - 0.5) * 5 + frac * 7)
			);
			samples.push({ t, hr, pace_sec_per_km: null, elev_m: null, cadence: null });
		}

		await db.execute(
			`INSERT INTO workout_details (workout_id, calories_kcal, elevation_m, avg_cadence, avg_stride_m, max_hr, hr_zones_json, splits_json, samples_json, synced_at)
			 VALUES (?, NULL, NULL, NULL, NULL, ?, ?, NULL, ?, ?)
			 ON CONFLICT(workout_id) DO UPDATE SET calories_kcal=NULL, elevation_m=NULL, avg_cadence=NULL, avg_stride_m=NULL, max_hr=excluded.max_hr, hr_zones_json=excluded.hr_zones_json, splits_json=NULL, samples_json=excluded.samples_json, synced_at=excluded.synced_at`,
			[id, maxHr, JSON.stringify(hrZones), JSON.stringify(samples), nowIso]
		);
		workoutRows++;
	}

	await db.execute(
		`INSERT INTO kv (key, value, updated_at) VALUES ('last_sync_at', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
		[nowIso, nowIso]
	);
	await db.execute(
		`INSERT INTO kv (key, value, updated_at) VALUES ('demo_mode', 'true', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
		[nowIso]
	);

	return { dailyRows, workoutRows, vitalsRows, sleepRows, startDate, endDate };
}
