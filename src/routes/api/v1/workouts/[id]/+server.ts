import { getWorkoutByIdAnalytics } from '#lib/server/analytics';
import { isPrivateApiAuthorized, privateJson } from '#lib/server/auth';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, request, cookies, url }) => {
	const config = getRuntimeConfig(url.origin);
	if (!(await isPrivateApiAuthorized(request, cookies, config))) {
		return privateJson({ ok: false, error: 'Unauthorized' }, 401);
	}
	const data = await getWorkoutByIdAnalytics(await getDb(), params.id);
	if (!data) {
		return privateJson({ ok: false, error: 'Workout not found' }, 404);
	}
	return privateJson({ ok: true, ...data });
};
