import type { Cookies } from '@sveltejs/kit';
import { signSessionToken, verifySessionToken } from './crypto';
import type { RuntimeConfig } from './env-runtime';

export const ADMIN_COOKIE_NAME = 'run_nat_admin';
export const OAUTH_STATE_COOKIE = 'run_nat_oauth_state';
const SESSION_TTL_SEC = 60 * 60 * 24 * 14; // 14 days

export async function isRequestAdmin(cookies: Cookies, config: RuntimeConfig): Promise<boolean> {
	const token = cookies.get(ADMIN_COOKIE_NAME);
	const payload = await verifySessionToken(token, config.appSecret);
	return payload?.sub === 'admin';
}

export async function createAdminSession(
	cookies: Cookies,
	config: RuntimeConfig,
	isSecure: boolean
): Promise<void> {
	const nowSec = Math.floor(Date.now() / 1000);
	const token = await signSessionToken(
		{ sub: 'admin', iat: nowSec, exp: nowSec + SESSION_TTL_SEC },
		config.appSecret
	);
	cookies.set(ADMIN_COOKIE_NAME, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure,
		maxAge: SESSION_TTL_SEC
	});
}

export function clearAdminSession(cookies: Cookies): void {
	cookies.delete(ADMIN_COOKIE_NAME, { path: '/' });
}
