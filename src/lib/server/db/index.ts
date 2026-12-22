import { ensureSchema, getDbClient } from '$db-driver';
import type { DbClient, DbKind } from './types';

export * from './types';

export async function getDb(): Promise<DbClient> {
	await ensureSchema();
	return getDbClient();
}

export async function pingDb(): Promise<{ ok: boolean; kind: DbKind }> {
	const db = await getDb();
	await db.query('SELECT 1 AS ok');
	return { ok: true, kind: db.kind };
}

export async function kvGet(db: DbClient, key: string): Promise<string | null> {
	const rows = await db.query<{ value: string }>('SELECT value FROM kv WHERE key = ? LIMIT 1', [key]);
	return rows[0]?.value ?? null;
}

export async function kvSet(db: DbClient, key: string, value: string): Promise<void> {
	const now = new Date().toISOString();
	await db.execute(
		'INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
		[key, value, now]
	);
}

export async function kvDelete(db: DbClient, key: string): Promise<void> {
	await db.execute('DELETE FROM kv WHERE key = ?', [key]);
}
