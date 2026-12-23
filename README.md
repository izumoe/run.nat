# run.nat

Minimal, zero-JS, SSR-first **Fitbit / Google Health API v4 + Apple Health** stats server inspired by `goeo.run` — built with **SvelteKit 3 + Svelte 5 + plain SQL**.

- **`/`** — sparse monospace `<pre>` HTML (public summary, 26-week heatmap, monthly strip, recent workouts without fake titles, recent daily stats; multiple devices are merged cleanly without exposing device tags or filters — zero JS, zero Tailwind, no sleep/vitals)
- **`curl https://run.nat.vg/`** (or **`/plain`**) — raw `text/plain; charset=utf-8`
- **`/dash`** — private cookie-locked **`shadcn-svelte`** + Tailwind v4 analytics dashboard (Overview, Sleep + interactive hypnogram, Vitals & Recovery, Workouts + per-workout HR/pace curves, zones, splits, and multi-source comparison)
- **`/api/v1/*`** — private JSON API (`summary`, `daily`, `sleep`, `workouts`, `workouts/:id`) protected by admin cookie or `API_SECRET` / `INGEST_SECRET` (`cache-control: private, no-store`, `x-robots-tag: noindex, nofollow`)
- **`/sync`** — cookie-locked page to connect Google Health once, inspect per-source counts, run sync/backfill, or seed/clear demo data
- **`POST /api/sync`** — bearer-protected (`CRON_SECRET`) Google Health sync endpoint (send `Content-Type: application/json`)
- **`POST /api/ingest`** — bearer / `X-API-Key` protected (`INGEST_SECRET`) push endpoint for Apple Shortcuts, SwiftUI apps, or Health Auto Export JSON v2 (activity, vitals, sleep, workout details)
- **`GET /healthz`** — healthcheck JSON

No ORM, no settings CMS on public routes. Just 6 SQLite tables (`daily_activity`, `workouts`, `daily_vitals`, `sleep_sessions`, `workout_details`, `kv`) in [`schema.sql`](schema.sql) storing each source (`fitbit`, `apple`, or custom) losslessly.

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
   - `https://www.googleapis.com/auth/googlehealth.sleep.readonly`
3. Add your personal Google email under Test Users, then publish to **In Production** (unverified is fine for personal use) so refresh tokens don't expire every 7 days.
4. Create a Web OAuth client with redirect URI `https://run.nat.vg/api/auth/google/callback` (and `http://localhost:5173/api/auth/google/callback` for dev).
5. Visit `/sync`, sign in with `ADMIN_PASSWORD`, and click **connect google**.

## Private API & Dashboard (`/api/v1/*`, `/dash`)

- **`/dash`** uses `ADMIN_PASSWORD` session cookies and loads `shadcn-svelte` + Tailwind v4 exclusively under `/dash` (public `/` stays zero-JS and zero-Tailwind).
- **`/api/v1/*`** accepts either the admin cookie or `Authorization: Bearer <API_SECRET>` / `X-API-Key: <API_SECRET>` (falls back to `INGEST_SECRET` if `API_SECRET` is unset).
  - `GET /api/v1/summary?range=90d&source=all&unit=km`
  - `GET /api/v1/daily?range=90d&source=all`
  - `GET /api/v1/sleep?range=30d&source=all`
  - `GET /api/v1/workouts?range=90d&type=run&source=all&limit=100`
  - `GET /api/v1/workouts/:id`

## Push Ingest (`POST /api/ingest`)

Push workouts, daily totals, vitals, and sleep from **Apple Shortcuts**, a **SwiftUI** app, or **Health Auto Export JSON v2** without writing back to Google Health:

- Set `INGEST_SECRET` in env and send `Authorization: Bearer <INGEST_SECRET>` (or `X-API-Key: <INGEST_SECRET>`).
- Pass `device` or `source` at the top level or per item (normalized into slugs like `apple-watch`, `airpods`, `fitbit`, `oura`, `garmin`, `pixel-watch`). Sources are stored independently in `daily_activity`, `daily_vitals`, `sleep_sessions`, and `workouts` — wearing Watch + AirPods + Fitbit preserves all three records individually.
- On `/` and `/plain`, multiple devices are merged automatically (`max` daily totals, cross-device workout deduplication with missing-field backfill) without displaying device tags or source filters; per-device filtering and comparisons stay on private `/dash` and `/api/v1/*`.

```json
{
  "device": "Apple Watch Ultra 2",
  "day": { "date": "2026-12-22", "steps": 9420, "distance_km": 7.1, "floors": 12, "exercise_minutes": 45, "resting_hr": 54, "hrv_ms": 66.2 },
  "sleep": { "device": "Oura Ring Gen 4", "start_time": "2026-12-21T23:10:00Z", "end_time": "2026-12-22T07:10:00Z", "deep_min": 80, "rem_min": 110, "light_min": 260, "awake_min": 30 },
  "workout": {
    "type": "run",
    "start_time": "2026-12-22T07:30:00Z",
    "duration_min": 30,
    "distance_km": 6,
    "avg_hr": 158,
    "sensor_tracks": [{ "device": "AirPods Pro 3", "max_hr": 173, "samples": [{ "t": 0, "hr": 134 }] }]
  }
}
```

Use arrays (`days`, `vitals`, `sleeps`, `workouts`) for batch uploads, or send a Health Auto Export JSON v2 payload directly (`data.metrics` / `data.workouts`) — per-sample `source` fields automatically split metrics, sleep, and workout `heartRateData` into separate device records. Partial `day` / `vitals` updates preserve omitted fields for that `(source, date)`.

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
