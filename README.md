# run.nat (`run.nat.vg`)

Minimal, zero-JS, SSR-first **Fitbit / Google Health API v4** stats server inspired by `goeo.run` — built with **SvelteKit 3 + Svelte 5 + plain SQL**.

- **`/`** — sparse monospace `<pre>` HTML (summary line, 26-week heatmap, monthly strip, recent workouts without fake titles, recent daily Fitbit stats)
- **`curl https://run.nat.vg/`** (or **`/plain`**) — raw `text/plain; charset=utf-8`
- **`/sync`** — cookie-locked page to connect Google Health once, run sync/backfill, or seed/clear demo data
- **`POST /api/sync`** — bearer-protected (`CRON_SECRET`) sync endpoint (send `Content-Type: application/json`)
- **`GET /healthz`** — healthcheck JSON

No ORM, no settings CMS, no client JS. Just 3 SQLite tables (`daily_activity`, `workouts`, `kv`) in [`schema.sql`](schema.sql).

## Quickstart

```bash
pnpm install
cp .env.example .env
pnpm db:seed
pnpm dev
```

## Google Health API v4 OAuth

Google shut down the legacy Fitbit Web API on November 2, 2026.

1. Create a Google Cloud project and enable **Google Health API**.
2. Set OAuth consent screen to **External** and add scopes:
   - `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly`
   - `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly`
3. Add your personal Google email under Test Users, then publish to **In Production** (unverified is fine for personal use) so refresh tokens don't expire every 7 days.
4. Create a Web OAuth client with redirect URI `https://run.nat.vg/api/auth/google/callback` (and `http://localhost:5173/api/auth/google/callback` for dev).
5. Visit `/sync`, sign in with `ADMIN_PASSWORD`, and click **connect google**.

## Deployment

- **SQLite / Turso / D1:** Local `file:./data/health.db`, remote Turso (`DATABASE_URL=libsql://...` + `DATABASE_AUTH_TOKEN`), or Cloudflare D1 (`DB` binding in `cloudflare.config.ts`). Schema applies automatically on startup, or apply `schema.sql` directly (`wrangler d1 execute run-nat-db --file=schema.sql --remote`).
- **Docker / Koyeb:** Deploy from `Dockerfile` (`PORT=3000`, healthcheck `/healthz`). Use Turso on Koyeb's free tier, or mount a volume at `/data` for SQLite.
- **Cloudflare Workers:** Run `pnpm run build:cf` (outputs `.cloudflare/output/v1/`). Deploy `cron-worker/` for the 30-minute Cron Trigger calling `POST /api/sync`.

## Scripts

- `pnpm dev` — local dev server
- `pnpm build` — Node/Docker/Koyeb build
- `pnpm build:cf` — Cloudflare Workers build
- `pnpm check` — `svelte-check`
- `pnpm test` — Vitest unit tests
- `pnpm db:seed` — seed 365 days of demo data
