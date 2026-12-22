import { redirect } from '@sveltejs/kit';
import { isRequestAdmin, OAUTH_STATE_COOKIE } from '#lib/server/auth';
import { constantTimeEqual } from '#lib/server/crypto';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import { exchangeCodeForTokens, runSync, saveTokens, verifyHealthIdentity } from '#lib/server/health';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const config = getRuntimeConfig(url.origin);
	if (!(await isRequestAdmin(cookies, config))) redirect(303, '/sync?error=login_required');

	const oauthErr = url.searchParams.get('error');
	if (oauthErr) {
		cookies.delete(OAUTH_STATE_COOKIE, { path: '/' });
		redirect(303, `/sync?error=${encodeURIComponent(oauthErr)}`);
	}

	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const expectedState = cookies.get(OAUTH_STATE_COOKIE);
	cookies.delete(OAUTH_STATE_COOKIE, { path: '/' });

	if (!code || !state || !expectedState || !constantTimeEqual(state, expectedState)) {
		redirect(303, '/sync?error=invalid_oauth_state');
	}

	try {
		const tokens = await exchangeCodeForTokens(code, config);
		const healthUserId = await verifyHealthIdentity(tokens.access_token);
		const db = await getDb();
		await saveTokens(db, tokens, healthUserId, config);
		try {
			await runSync(db, config, { days: 90 });
		} catch (syncErr) {
			console.warn('[run.nat] Initial sync warning:', syncErr);
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : 'OAuth callback failed';
		redirect(303, `/sync?error=${encodeURIComponent(msg.slice(0, 180))}`);
	}

	redirect(303, '/sync?connected=1');
};
