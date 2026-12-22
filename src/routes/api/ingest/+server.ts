import { json } from '@sveltejs/kit';
import { constantTimeEqual } from '#lib/server/crypto';
import { getDb } from '#lib/server/db';
import { getRuntimeConfig } from '#lib/server/env-runtime';
import { applyIngest, IngestValidationError, parseIngestPayload } from '#lib/server/ingest';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url }) => {
	const config = getRuntimeConfig(url.origin);
	if (!config.ingestSecret) {
		return json({ ok: false, error: 'INGEST_SECRET is not configured' }, { status: 503 });
	}

	const authHeader = request.headers.get('authorization') ?? '';
	const apiKeyHeader = request.headers.get('x-api-key') ?? '';
	const authorized =
		(authHeader.length > 0 && constantTimeEqual(authHeader, `Bearer ${config.ingestSecret}`)) ||
		(apiKeyHeader.length > 0 && constantTimeEqual(apiKeyHeader, config.ingestSecret));

	if (!authorized) {
		return json({ ok: false, error: 'Unauthorized' }, { status: 401 });
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
	}

	try {
		const parsed = parseIngestPayload(body, url.searchParams.get('device') ?? url.searchParams.get('source') ?? undefined);
		const db = await getDb();
		const result = await applyIngest(db, parsed);
		return json({ ok: true, ...result }, { status: 200 });
	} catch (err) {
		if (err instanceof IngestValidationError) {
			return json({ ok: false, error: err.message }, { status: 400 });
		}
		return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
