import { error, redirect } from '@sveltejs/kit';
import { isRequestAdmin, OAUTH_STATE_COOKIE } from '#lib/server/auth';
import { randomToken } from '#lib/server/crypto';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import { buildGoogleAuthUrl } from '#lib/server/health';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const config = getRuntimeConfig(url.origin);
	if (!(await isRequestAdmin(cookies, config))) error(401, 'Sign in at /sync first');
	if (!config.googleClientId || !config.googleClientSecret) {
		redirect(303, '/sync?error=missing_oauth_env');
	}

	const state = randomToken(24);
	cookies.set(OAUTH_STATE_COOKIE, state, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: 600
	});
	redirect(302, buildGoogleAuthUrl(config, state));
};
