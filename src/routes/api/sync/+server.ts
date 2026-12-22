import { json } from '@sveltejs/kit';
import { constantTimeEqual } from '#lib/server/crypto';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import { runSync } from '#lib/server/health';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url }) => {
	const config = getRuntimeConfig(url.origin);
	if (!config.cronSecret) {
		return json({ ok: false, error: 'CRON_SECRET is not configured' }, { status: 503 });
	}
	const authHeader = request.headers.get('authorization') ?? '';
	if (!constantTimeEqual(authHeader, `Bearer ${config.cronSecret}`)) {
		return json({ ok: false, error: 'Unauthorized' }, { status: 401 });
	}
	try {
		const db = await getDb();
		const daysParam = Number.parseInt(url.searchParams.get('days') ?? '', 10);
		const result = await runSync(db, config, {
			days: Number.isFinite(daysParam) && daysParam > 0 ? daysParam : 3
		});
		return json(result, { status: result.ok ? 200 : 207 });
	} catch (err) {
		return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
