import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { applySchema } from '../src/lib/server/db/schema';
import type { DbClient, SqlArg } from '../src/lib/server/db/types';
import { clearHealthData, seedDemoData } from '../src/lib/server/seed';

async function main() {
	const url = process.env.DATABASE_URL ?? 'file:./data/health.db';
	if (url.startsWith('file:')) {
		const raw = url.slice('file:'.length);
		if (raw && raw !== ':memory:') {
			fs.mkdirSync(path.dirname(path.resolve(raw)), { recursive: true });
		}
	}

	const rawClient = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
	const db: DbClient = {
		kind: url.startsWith('file:') ? 'sqlite-file' : 'turso',
		async query<T = Record<string, unknown>>(sql: string, args: SqlArg[] = []): Promise<T[]> {
			return (await rawClient.execute({ sql, args })).rows as unknown as T[];
		},
		async execute(sql: string, args: SqlArg[] = []): Promise<void> {
			await rawClient.execute({ sql, args });
		}
	};

	await applySchema(db);
	await clearHealthData(db);
	const result = await seedDemoData(db, { days: 365 });
	rawClient.close();
	console.log(`[run.nat] Seeded ${result.dailyRows} days and ${result.workoutRows} workouts (${result.startDate}..${result.endDate})`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
