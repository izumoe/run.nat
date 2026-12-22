import type { Handle } from '@sveltejs/kit/hooks';
import { isRequestAdmin } from '#lib/server/auth';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import { getConnectionInfo, runSync } from '#lib/server/health';
import { loadStats } from '#lib/server/stats-load';
import { renderPreText } from '#lib/stats';

let pollerStarted = false;

function maybeStartPoller(origin: string): void {
	if (pollerStarted) return;
	const isNode =
		typeof process !== 'undefined' &&
		typeof process.versions?.node === 'string' &&
		process.env.DEPLOY_TARGET !== 'cloudflare';
	if (!isNode) return;

	const config = getRuntimeConfig(origin);
	if (!config.enableInternalPoll) return;

	pollerStarted = true;
	const timer = setInterval(async () => {
		try {
			const db = await getDb();
			const conn = await getConnectionInfo(db);
			if (!conn.connected) return;
			const res = await runSync(db, config, { days: 3 });
			console.log(`[run.nat] sync ok=${res.ok} days=${res.daysSynced} workouts=${res.workoutsSynced}`);
		} catch (err) {
			console.warn('[run.nat] sync error:', err);
		}
	}, Math.max(5, config.pollIntervalMinutes) * 60_000);
	if (typeof timer === 'object' && 'unref' in timer && typeof timer.unref === 'function') timer.unref();
}

function wantsPlainText(request: Request, url: URL): boolean {
	if (url.pathname !== '/') return false;
	if (url.searchParams.get('format') === 'txt' || url.searchParams.get('format') === 'plain') return true;
	const accept = (request.headers.get('accept') ?? '').toLowerCase();
	if (accept.includes('text/plain') && !accept.includes('text/html')) return true;
	const ua = (request.headers.get('user-agent') ?? '').toLowerCase();
	return (
		(ua.startsWith('curl/') || ua.startsWith('wget/') || ua.startsWith('httpie/') || ua.startsWith('lynx/')) &&
		!accept.includes('text/html')
	);
}

export const handle: Handle = async ({ event, resolve }) => {
	const config = getRuntimeConfig(event.url.origin);
	maybeStartPoller(event.url.origin);

	if (event.request.method === 'GET' && wantsPlainText(event.request, event.url)) {
		const { vm } = await loadStats(event.url);
		return new Response(renderPreText(vm), {
			status: 200,
			headers: {
				'content-type': 'text/plain; charset=utf-8',
				'cache-control': 'public, max-age=60',
				vary: 'Accept, User-Agent'
			}
		});
	}

	event.locals.isAdmin = await isRequestAdmin(event.cookies, config);
	return resolve(event);
};
