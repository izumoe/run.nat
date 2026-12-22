import { isRequestAdmin } from '#lib/server/auth';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ cookies, url, setHeaders }) => {
	setHeaders({
		'cache-control': 'private, no-store',
		'x-robots-tag': 'noindex, nofollow'
	});
	const config = getRuntimeConfig(url.origin);
	const authed = await isRequestAdmin(cookies, config);
	return {
		authed,
		configured: Boolean(config.adminPassword),
		siteTitle: config.siteTitle,
		defaultUnit: config.defaultUnit
	};
};
