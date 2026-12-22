import { loadStats } from '#lib/server/stats-load';
import { renderPreText } from '#lib/stats';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	const { vm } = await loadStats(url);
	return new Response(renderPreText(vm), {
		status: 200,
		headers: {
			'content-type': 'text/plain; charset=utf-8',
			'cache-control': 'public, max-age=60',
			vary: 'Accept, User-Agent'
		}
	});
};
