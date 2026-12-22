import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { DATABASE_URL, DATABASE_AUTH_TOKEN } from '$app/env/private';
import { SCHEMA_SQL } from './schema';
import type { DbClient, SqlArg } from './types';

let cached: DbClient | null = null;
let cachedUrl = '';
let initialized = false;

function ensureParentDir(url: string): void {
	if (!url.startsWith('file:')) return;
	const raw = url.slice('file:'.length);
	if (!raw || raw === ':memory:') return;
	fs.mkdirSync(path.dirname(path.resolve(raw)), { recursive: true });
}

export function getDbClient(): DbClient {
	const url = DATABASE_URL || 'file:./data/health.db';
	if (cached && cachedUrl === url) return cached;

	ensureParentDir(url);
	const client: Client = createClient({
		url,
		authToken: DATABASE_AUTH_TOKEN || undefined
	});

	cachedUrl = url;
	initialized = false;
	cached = {
		kind: url.startsWith('file:') ? 'sqlite-file' : 'turso',
		async query<T = Record<string, unknown>>(sql: string, args: SqlArg[] = []): Promise<T[]> {
			const res = await client.execute({ sql, args });
			return res.rows as unknown as T[];
		},
		async execute(sql: string, args: SqlArg[] = []): Promise<void> {
			await client.execute({ sql, args });
		}
	};
	return cached;
}

export async function ensureSchema(): Promise<void> {
	const db = getDbClient();
	if (initialized) return;
	for (const stmt of SCHEMA_SQL) {
		await db.execute(stmt);
	}
	initialized = true;
}
