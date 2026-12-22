import { bindings, defineConfig } from '@cloudflare/config/public';

export default defineConfig({
	worker: {
		name: 'run-nat',
		compatibilityDate: '2026-12-21',
		env: {
			// Cloudflare D1 binding (optional if you use Turso via DATABASE_URL + DATABASE_AUTH_TOKEN).
			// Create with: wrangler d1 create run-nat-db (or cf d1 create --name run-nat-db)
			DB: bindings.d1({
				name: 'run-nat-db'
			})
		}
	}
});
