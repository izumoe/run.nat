import { error } from '@sveltejs/kit';
import { getWorkoutByIdAnalytics } from '#lib/server/analytics';
import { isRequestAdmin } from '#lib/server/auth';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, cookies, url }) => {
	const config = getRuntimeConfig(url.origin);
	const authed = await isRequestAdmin(cookies, config);
	if (!authed) {
		return { authed: false as const };
	}

	const unit = url.searchParams.get('unit') === 'mi' ? 'mi' : url.searchParams.get('unit') === 'km' ? 'km' : config.defaultUnit;
	const detail = await getWorkoutByIdAnalytics(await getDb(), params.id);
	if (!detail) {
		throw error(404, 'Workout not found');
	}

	return {
		authed: true as const,
		unit: unit as 'km' | 'mi',
		...detail
	};
};
