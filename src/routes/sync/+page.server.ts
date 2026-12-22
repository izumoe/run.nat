import { fail } from '@sveltejs/kit';
import { clearAdminSession, createAdminSession, isRequestAdmin } from '#lib/server/auth';
import { constantTimeEqual } from '#lib/server/crypto';
import { getDb, kvGet } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import { disconnectOAuth, getConnectionInfo, runSync } from '#lib/server/health';
import { clearHealthData, seedDemoData } from '#lib/server/seed';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, url }) => {
	const config = getRuntimeConfig(url.origin);
	const authed = await isRequestAdmin(cookies, config);
	const urlErr = url.searchParams.get('error');
	const connectedMsg = url.searchParams.get('connected') === '1' ? 'connected and synced last 90d.' : null;

	if (!authed) {
		return {
			authed: false as const,
			configured: Boolean(config.adminPassword),
			notice: urlErr ? { err: true, text: urlErr } : null
		};
	}

	const db = await getDb();
	const [conn, lastSync, lastIngest, dayCounts, wCounts, vCounts, sCounts, dayBySource, wBySource] = await Promise.all([
		getConnectionInfo(db),
		kvGet(db, 'last_sync_at'),
		kvGet(db, 'last_ingest_at'),
		db.query<{ n: number }>('SELECT COUNT(*) AS n FROM daily_activity'),
		db.query<{ n: number }>('SELECT COUNT(*) AS n FROM workouts'),
		db.query<{ n: number }>('SELECT COUNT(*) AS n FROM daily_vitals'),
		db.query<{ n: number }>('SELECT COUNT(*) AS n FROM sleep_sessions'),
		db.query<{ source: string; n: number }>('SELECT source, COUNT(*) AS n FROM daily_activity GROUP BY source ORDER BY source ASC'),
		db.query<{ source: string; n: number }>('SELECT source, COUNT(*) AS n FROM workouts GROUP BY source ORDER BY source ASC')
	]);

	const sourceMap = new Map<string, { days: number; workouts: number }>();
	for (const row of dayBySource) {
		const entry = sourceMap.get(row.source) ?? { days: 0, workouts: 0 };
		entry.days = Number(row.n ?? 0);
		sourceMap.set(row.source, entry);
	}
	for (const row of wBySource) {
		const entry = sourceMap.get(row.source) ?? { days: 0, workouts: 0 };
		entry.workouts = Number(row.n ?? 0);
		sourceMap.set(row.source, entry);
	}
	const sources = [...sourceMap.entries()]
		.sort((a, b) => a[0].localeCompare(b[0]))
		.map(([source, counts]) => ({ source, ...counts }));

	return {
		authed: true as const,
		configured: Boolean(config.adminPassword),
		oauthReady: Boolean(config.googleClientId && config.googleClientSecret),
		ingestReady: Boolean(config.ingestSecret),
		apiReady: Boolean(config.apiSecret || config.ingestSecret),
		redirectUri: config.googleRedirectUri,
		dbKind: db.kind,
		conn,
		lastSync,
		lastIngest,
		days: Number(dayCounts[0]?.n ?? 0),
		workouts: Number(wCounts[0]?.n ?? 0),
		vitalsCount: Number(vCounts[0]?.n ?? 0),
		sleepCount: Number(sCounts[0]?.n ?? 0),
		sources,
		notice: urlErr
			? { err: true, text: urlErr === 'missing_oauth_env' ? 'set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.' : urlErr }
			: connectedMsg
				? { err: false, text: connectedMsg }
				: null
	};
};

export const actions: Actions = {
	login: async ({ request, cookies, url }) => {
		const config = getRuntimeConfig(url.origin);
		if (!config.adminPassword) return fail(503, { error: 'ADMIN_PASSWORD is not set.' });
		const pw = String((await request.formData()).get('password') ?? '');
		if (!constantTimeEqual(pw, config.adminPassword)) return fail(401, { error: 'invalid password.' });
		await createAdminSession(cookies, config, url.protocol === 'https:');
		return { ok: true, message: 'signed in.' };
	},
	logout: async ({ cookies }) => {
		clearAdminSession(cookies);
		return { ok: true, message: 'signed out.' };
	},
	sync: async ({ request, cookies, url }) => {
		const config = getRuntimeConfig(url.origin);
		if (!(await isRequestAdmin(cookies, config))) return fail(401, { error: 'unauthorized.' });
		const days = Number.parseInt(String((await request.formData()).get('days') ?? '3'), 10) || 3;
		try {
			const db = await getDb();
			const res = await runSync(db, config, { days });
			return {
				ok: res.ok,
				message: `synced ${res.daysSynced}d, ${res.workoutsSynced} workouts${res.warnings.length ? ` (${res.warnings.join('; ')})` : ''}.`
			};
		} catch (err) {
			return fail(500, { error: err instanceof Error ? err.message : String(err) });
		}
	},
	disconnect: async ({ cookies, url }) => {
		const config = getRuntimeConfig(url.origin);
		if (!(await isRequestAdmin(cookies, config))) return fail(401, { error: 'unauthorized.' });
		await disconnectOAuth(await getDb());
		return { ok: true, message: 'disconnected.' };
	},
	seed: async ({ cookies, url }) => {
		const config = getRuntimeConfig(url.origin);
		if (!(await isRequestAdmin(cookies, config))) return fail(401, { error: 'unauthorized.' });
		const db = await getDb();
		await clearHealthData(db);
		const r = await seedDemoData(db, { days: 365 });
		return { ok: true, message: `seeded ${r.dailyRows}d and ${r.workoutRows} workouts.` };
	},
	clear: async ({ cookies, url }) => {
		const config = getRuntimeConfig(url.origin);
		if (!(await isRequestAdmin(cookies, config))) return fail(401, { error: 'unauthorized.' });
		await clearHealthData(await getDb());
		return { ok: true, message: 'cleared all activity and workouts.' };
	}
};
