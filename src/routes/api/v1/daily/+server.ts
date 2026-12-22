import { getDailyAnalyticsSeries, parseAnalyticsQuery } from '#lib/server/analytics';
import { isPrivateApiAuthorized, privateJson } from '#lib/server/auth';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, cookies, url }) => {
	const config = getRuntimeConfig(url.origin);
	if (!(await isPrivateApiAuthorized(request, cookies, config))) {
		return privateJson({ ok: false, error: 'Unauthorized' }, 401);
	}
	const opts = parseAnalyticsQuery(url, config.defaultUnit);
	const data = await getDailyAnalyticsSeries(await getDb(), opts);
	return privateJson({ ok: true, ...data });
};
