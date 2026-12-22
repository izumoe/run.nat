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
	const [conn, lastSync, dayCounts, wCounts] = await Promise.all([
		getConnectionInfo(db),
		kvGet(db, 'last_sync_at'),
		db.query<{ n: number }>('SELECT COUNT(*) AS n FROM daily_activity'),
		db.query<{ n: number }>('SELECT COUNT(*) AS n FROM workouts')
	]);

	return {
		authed: true as const,
		configured: Boolean(config.adminPassword),
		oauthReady: Boolean(config.googleClientId && config.googleClientSecret),
		redirectUri: config.googleRedirectUri,
		dbKind: db.kind,
		conn,
		lastSync,
		days: Number(dayCounts[0]?.n ?? 0),
		workouts: Number(wCounts[0]?.n ?? 0),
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
		const r = await seedDemoData(await getDb(), { days: 365 });
		return { ok: true, message: `seeded ${r.dailyRows}d and ${r.workoutRows} workouts.` };
	},
	clear: async ({ cookies, url }) => {
		const config = getRuntimeConfig(url.origin);
		if (!(await isRequestAdmin(cookies, config))) return fail(401, { error: 'unauthorized.' });
		await clearHealthData(await getDb());
		return { ok: true, message: 'cleared all activity and workouts.' };
	}
};
