import { createClient } from '@libsql/client/web';
import { env as cfEnv } from 'cloudflare:workers';
import { DATABASE_URL, DATABASE_AUTH_TOKEN } from '$app/env/private';
import { SCHEMA_SQL } from './schema';
import type { DbClient, SqlArg } from './types';

interface D1StmtLike {
	bind(...values: SqlArg[]): D1StmtLike;
	all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
	run(): Promise<unknown>;
}

interface D1Like {
	prepare(query: string): D1StmtLike;
}

interface WorkerEnvLike {
	DB?: D1Like;
	DATABASE_URL?: string;
	DATABASE_AUTH_TOKEN?: string;
}

let cached: DbClient | null = null;
let cachedKey = '';
let initialized = false;

export function getDbClient(): DbClient {
	const workerEnv = (cfEnv ?? {}) as unknown as WorkerEnvLike;
	const remoteUrl = (workerEnv.DATABASE_URL ?? DATABASE_URL ?? '').trim();
	const isTurso =
		remoteUrl.startsWith('libsql://') ||
		remoteUrl.startsWith('https://') ||
		remoteUrl.startsWith('http://') ||
		remoteUrl.startsWith('wss://') ||
		remoteUrl.startsWith('ws://');

	if (isTurso) {
		const key = `turso:${remoteUrl}`;
		if (cached && cachedKey === key) return cached;

		const authToken = (workerEnv.DATABASE_AUTH_TOKEN ?? DATABASE_AUTH_TOKEN ?? '').trim() || undefined;
		const client = createClient({ url: remoteUrl, authToken });
		cachedKey = key;
		initialized = false;
		cached = {
			kind: 'turso',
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

	const d1 = workerEnv.DB;
	if (!d1) {
		throw new Error(
			'No database configured for Cloudflare Workers. Bind D1 as `DB` in cloudflare.config.ts or set Turso DATABASE_URL/DATABASE_AUTH_TOKEN.'
		);
	}

	const key = 'd1:DB';
	if (cached && cachedKey === key) return cached;

	cachedKey = key;
	initialized = false;
	cached = {
		kind: 'd1',
		async query<T = Record<string, unknown>>(sql: string, args: SqlArg[] = []): Promise<T[]> {
			const stmt = d1.prepare(sql);
			const res = await (args.length ? stmt.bind(...args) : stmt).all<T>();
			return res.results ?? [];
		},
		async execute(sql: string, args: SqlArg[] = []): Promise<void> {
			const stmt = d1.prepare(sql);
			await (args.length ? stmt.bind(...args) : stmt).run();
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
