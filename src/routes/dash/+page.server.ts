import { fail } from '@sveltejs/kit';
import {
	getAnalyticsSummary,
	getDailyAnalyticsSeries,
	getSleepAnalytics,
	getWorkoutsAnalytics,
	parseAnalyticsQuery
} from '#lib/server/analytics';
import { clearAdminSession, createAdminSession, isRequestAdmin } from '#lib/server/auth';
import { constantTimeEqual } from '#lib/server/crypto';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, url }) => {
	const config = getRuntimeConfig(url.origin);
	const authed = await isRequestAdmin(cookies, config);
	if (!authed) {
		return { authed: false as const };
	}

	const rawTab = url.searchParams.get('tab');
	const tab: 'overview' | 'sleep' | 'vitals' | 'workouts' =
		rawTab === 'sleep' || rawTab === 'vitals' || rawTab === 'workouts' ? rawTab : 'overview';

	const opts = parseAnalyticsQuery(url, config.defaultUnit);
	const db = await getDb();

	const [summary, daily, sleep, workouts] = await Promise.all([
		getAnalyticsSummary(db, opts),
		getDailyAnalyticsSeries(db, opts),
		getSleepAnalytics(db, opts),
		getWorkoutsAnalytics(db, { ...opts, limit: 150 })
	]);

	return {
		authed: true as const,
		tab,
		selectedNight: url.searchParams.get('night') || null,
		query: opts,
		summary,
		daily,
		sleep,
		workouts
	};
};

export const actions: Actions = {
	login: async ({ request, cookies, url }) => {
		const config = getRuntimeConfig(url.origin);
		if (!config.adminPassword) return fail(503, { error: 'ADMIN_PASSWORD is not set.' });
		const pw = String((await request.formData()).get('password') ?? '');
		if (!constantTimeEqual(pw, config.adminPassword)) return fail(401, { error: 'Invalid password.' });
		await createAdminSession(cookies, config, url.protocol === 'https:');
		return { ok: true };
	},
	logout: async ({ cookies }) => {
		clearAdminSession(cookies);
		return { ok: true };
	}
};
