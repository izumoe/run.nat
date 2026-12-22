# run.nat (`run.nat.vg`)

Minimal, zero-JS, SSR-first **Fitbit / Google Health API v4 + Apple Health** stats server inspired by `goeo.run` — built with **SvelteKit 3 + Svelte 5 + plain SQL**.

- **`/`** — sparse monospace `<pre>` HTML (summary line, 26-week heatmap, monthly strip, recent workouts without fake titles, recent daily stats, optional `?source=` filter when multiple sources exist)
- **`curl https://run.nat.vg/`** (or **`/plain`**) — raw `text/plain; charset=utf-8`
- **`/sync`** — cookie-locked page to connect Google Health once, inspect per-source counts, run sync/backfill, or seed/clear demo data
- **`POST /api/sync`** — bearer-protected (`CRON_SECRET`) Google Health sync endpoint (send `Content-Type: application/json`)
- **`POST /api/ingest`** — bearer / `X-API-Key` protected (`INGEST_SECRET`) push endpoint for Apple Shortcuts, SwiftUI apps, or Health Auto Export JSON v2
- **`GET /healthz`** — healthcheck JSON

No ORM, no settings CMS, no client JS. Just 3 SQLite tables (`daily_activity`, `workouts`, `kv`) in [`schema.sql`](schema.sql) storing each source (`fitbit`, `apple`, or custom) losslessly.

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

## Push Ingest (`POST /api/ingest`)

Push workouts and daily totals from **Apple Shortcuts**, a **SwiftUI** app, or **Health Auto Export JSON v2** without writing back to Google Health:

- Set `INGEST_SECRET` in env and send `Authorization: Bearer <INGEST_SECRET>` (or `X-API-Key: <INGEST_SECRET>`).
- Pass `source` in the JSON body or `?source=apple` (default `apple`). Sources are stored independently in `daily_activity` and `workouts` — wearing both Apple Watch and Fitbit preserves both records.
- On `/` and `/plain`, multiple sources are merged automatically (`max` daily totals, cross-source workout deduplication with missing-field backfill) with compact source tags (`apple`, `fitbit`, `apple+fitbit`) and a `?source=` filter once >1 source exists.

```json
{
  "source": "apple",
  "day": { "date": "2026-12-21", "steps": 9420, "distance_km": 7.1, "floors": 12, "exercise_minutes": 45 },
  "workout": { "type": "run", "start_time": "2026-12-21T07:30:00Z", "duration_min": 30, "distance_km": 6, "avg_hr": 158 }
}
```

Use arrays (`days`, `workouts`) for batch uploads, or send a Health Auto Export JSON v2 payload directly (`data.metrics` / `data.workouts`). Partial `day` updates preserve omitted fields for that `(source, date)`.

## Deployment

- **SQLite / Turso / D1:** Local `file:./data/health.db`, remote Turso (`DATABASE_URL=libsql://...` + `DATABASE_AUTH_TOKEN`), or Cloudflare D1 (`DB` binding in `cloudflare.config.ts`). Schema applies and migrates automatically on startup, or apply `schema.sql` directly (`wrangler d1 execute run-nat-db --file=schema.sql --remote`).
- **Docker / Koyeb:** Deploy from `Dockerfile` (`PORT=3000`, healthcheck `/healthz`). Use Turso on Koyeb's free tier, or mount a volume at `/data` for SQLite.
- **Cloudflare Workers:** Run `pnpm run build:cf` (outputs `.cloudflare/output/v1/`). Deploy `cron-worker/` for the 30-minute Cron Trigger calling `POST /api/sync`.

## Scripts

- `pnpm dev` — local dev server
- `pnpm build` — Node/Docker/Koyeb build
- `pnpm build:cf` — Cloudflare Workers build
- `pnpm check` — `svelte-check`
- `pnpm test` — Vitest unit tests
- `pnpm db:seed` — seed 365 days of demo data
