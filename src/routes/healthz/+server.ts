import { json } from '@sveltejs/kit';
import { getDb, kvGet, pingDb } from '#lib/server/db';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	try {
		const ping = await pingDb();
		const db = await getDb();
		const lastSync = await kvGet(db, 'last_sync_at');
		return json({ ok: true, db: 'ok', driver: ping.kind, lastSync });
	} catch (err) {
		return json({ ok: false, db: 'error', error: err instanceof Error ? err.message : String(err) }, { status: 503 });
	}
};
