import { decryptSecret, encryptSecret } from './crypto';
import type { DbClient, WorkoutRow } from './db/types';
import type { RuntimeConfig } from './env-runtime';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_HEALTH_BASE = 'https://health.googleapis.com/v4';

export const HEALTH_SCOPES = [
	'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
	'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly'
] as const;

export type RollupType = 'steps' | 'distance' | 'floors' | 'active-zone-minutes';

interface StoredTokens {
	accessTokenEnc: string;
	refreshTokenEnc: string;
	expiresAt: number;
	scopes: string;
	healthUserId: string | null;
	updatedAt: string;
}

export interface TokenResponse {
	access_token: string;
	expires_in: number;
	refresh_token?: string;
	scope?: string;
}

export interface ConnectionInfo {
	connected: boolean;
	healthUserId: string | null;
	scopes: string[];
	hasRefreshToken: boolean;
	updatedAt: string | null;
}

export interface RequestOptions {
	fetchFn?: typeof fetch;
	maxRetries?: number;
	baseDelayMs?: number;
	sleepFn?: (ms: number) => Promise<void>;
	randomFn?: () => number;
}

export interface SyncResult {
	ok: boolean;
	startDate: string;
	endDate: string;
	daysSynced: number;
	workoutsSynced: number;
	warnings: string[];
}

class HealthApiError extends Error {
	status: number;
	constructor(status: number, body: string) {
		super(`Google Health API error ${status}: ${body.slice(0, 200)}`);
		this.status = status;
	}
}

export function addDaysIso(dateIso: string, delta: number): string {
	const [y, m, d] = dateIso.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

export function chunkDateRanges(
	startDate: string,
	endDate: string,
	maxDays = 90
): Array<{ start: string; end: string }> {
	const chunks: Array<{ start: string; end: string }> = [];
	let cursor = startDate;
	while (cursor <= endDate) {
		const candidate = addDaysIso(cursor, maxDays - 1);
		const end = candidate <= endDate ? candidate : endDate;
		chunks.push({ start: cursor, end });
		cursor = addDaysIso(end, 1);
	}
	return chunks;
}

function toCivilParts(dateIso: string) {
	const [year, month, day] = dateIso.split('-').map(Number);
	return { year, month, day };
}

function formatCivilDate(obj: unknown): string | null {
	if (!obj || typeof obj !== 'object') return null;
	const c = obj as { date?: { year?: number; month?: number; day?: number }; year?: number; month?: number; day?: number };
	const d = c.date ?? c;
	if (typeof d.year !== 'number' || typeof d.month !== 'number' || typeof d.day !== 'number') return null;
	return `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

function num(raw: unknown): number {
	if (typeof raw === 'number') return raw;
	if (typeof raw === 'string') return Number.parseFloat(raw) || 0;
	return 0;
}

export function normalizeWorkoutType(activityType: string): string {
	const t = activityType.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
	if (t.includes('RUN') || t.includes('JOG') || t.includes('TREADMILL')) return 'run';
	if (t.includes('WALK')) return 'walk';
	if (t.includes('HIK')) return 'hike';
	if (t.includes('CYCL') || t.includes('BIKE') || t.includes('SPIN')) return 'ride';
	if (t.includes('SWIM')) return 'swim';
	if (t.includes('STRENGTH') || t.includes('WEIGHT') || t.includes('LIFT') || t.includes('FUNCTIONAL')) return 'lift';
	if (t.includes('YOGA') || t.includes('PILATES')) return 'yoga';
	return t.toLowerCase().replace(/_/g, ' ').trim().slice(0, 6) || 'act';
}

async function kvRead(db: DbClient, key: string): Promise<string | null> {
	const rows = await db.query<{ value: string }>('SELECT value FROM kv WHERE key = ? LIMIT 1', [key]);
	return rows[0]?.value ?? null;
}

async function kvWrite(db: DbClient, key: string, value: string): Promise<void> {
	await db.execute(
		'INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
		[key, value, new Date().toISOString()]
	);
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function healthFetchJson<T>(
	url: string,
	accessToken: string,
	init: RequestInit = {},
	opts: RequestOptions = {}
): Promise<T> {
	const fetchFn = opts.fetchFn ?? fetch;
	const maxRetries = opts.maxRetries ?? 3;
	const baseDelayMs = opts.baseDelayMs ?? 300;
	const sleepFn = opts.sleepFn ?? defaultSleep;
	const randomFn = opts.randomFn ?? Math.random;

	for (let attempt = 0; ; attempt++) {
		const res = await fetchFn(url, {
			...init,
			headers: {
				authorization: `Bearer ${accessToken}`,
				accept: 'application/json',
				...(init.body ? { 'content-type': 'application/json' } : {}),
				...(init.headers ?? {})
			}
		});
		if (res.ok) return (await res.json()) as T;

		const retryable = res.status === 429 || res.status === 503 || res.status === 504;
		if (!retryable || attempt >= maxRetries) {
			throw new HealthApiError(res.status, await res.text());
		}
		await sleepFn(baseDelayMs * 2 ** attempt + Math.round(randomFn() * baseDelayMs));
	}
}

// --- OAuth helpers ---

export function buildGoogleAuthUrl(config: RuntimeConfig, state: string): string {
	if (!config.googleClientId) throw new Error('GOOGLE_CLIENT_ID is not configured.');
	const params = new URLSearchParams({
		client_id: config.googleClientId,
		redirect_uri: config.googleRedirectUri,
		response_type: 'code',
		scope: HEALTH_SCOPES.join(' '),
		access_type: 'offline',
		prompt: 'consent',
		include_granted_scopes: 'true',
		state
	});
	return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForTokens(
	code: string,
	config: RuntimeConfig,
	fetchFn: typeof fetch = fetch
): Promise<TokenResponse> {
	if (!config.googleClientId || !config.googleClientSecret) {
		throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set.');
	}
	const res = await fetchFn(GOOGLE_TOKEN_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			code,
			client_id: config.googleClientId,
			client_secret: config.googleClientSecret,
			redirect_uri: config.googleRedirectUri,
			grant_type: 'authorization_code'
		})
	});
	if (!res.ok) throw new Error(`OAuth exchange failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
	return (await res.json()) as TokenResponse;
}

export async function refreshAccessToken(
	refreshToken: string,
	config: RuntimeConfig,
	fetchFn: typeof fetch = fetch
): Promise<TokenResponse> {
	if (!config.googleClientId || !config.googleClientSecret) {
		throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set.');
	}
	const res = await fetchFn(GOOGLE_TOKEN_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			refresh_token: refreshToken,
			client_id: config.googleClientId,
			client_secret: config.googleClientSecret,
			grant_type: 'refresh_token'
		})
	});
	if (!res.ok) throw new Error(`OAuth refresh failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
	return (await res.json()) as TokenResponse;
}

export async function verifyHealthIdentity(
	accessToken: string,
	fetchFn: typeof fetch = fetch
): Promise<string> {
	const res = await fetchFn(`${GOOGLE_HEALTH_BASE}/users/me/identity`, {
		headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' }
	});
	if (!res.ok) {
		const text = await res.text();
		if (res.status === 400 && text.includes('ACCOUNT_NOT_LINKED')) {
			throw new Error('Google Account is not linked to Google Health / Fitbit yet.');
		}
		throw new Error(`Identity check failed (${res.status}): ${text.slice(0, 200)}`);
	}
	const data = (await res.json()) as { healthUserId?: string; health_user_id?: string; name?: string };
	return String(data.healthUserId ?? data.health_user_id ?? data.name ?? 'me');
}

export async function saveTokens(
	db: DbClient,
	tokens: TokenResponse,
	healthUserId: string | null,
	config: RuntimeConfig
): Promise<void> {
	const rawExisting = await kvRead(db, 'oauth_tokens');
	const existing = rawExisting ? (JSON.parse(rawExisting) as StoredTokens) : null;
	const refreshPlain =
		tokens.refresh_token ||
		(existing?.refreshTokenEnc ? await decryptSecret(existing.refreshTokenEnc, config.appSecret) : '');

	const payload: StoredTokens = {
		accessTokenEnc: await encryptSecret(tokens.access_token, config.appSecret),
		refreshTokenEnc: refreshPlain ? await encryptSecret(refreshPlain, config.appSecret) : '',
		expiresAt: Math.floor(Date.now() / 1000) + Math.max(60, tokens.expires_in || 3600),
		scopes: tokens.scope ?? existing?.scopes ?? HEALTH_SCOPES.join(' '),
		healthUserId: healthUserId ?? existing?.healthUserId ?? null,
		updatedAt: new Date().toISOString()
	};
	await kvWrite(db, 'oauth_tokens', JSON.stringify(payload));
}

export async function getConnectionInfo(db: DbClient): Promise<ConnectionInfo> {
	const raw = await kvRead(db, 'oauth_tokens');
	if (!raw) {
		return { connected: false, healthUserId: null, scopes: [], hasRefreshToken: false, updatedAt: null };
	}
	const parsed = JSON.parse(raw) as StoredTokens;
	return {
		connected: true,
		healthUserId: parsed.healthUserId ?? null,
		scopes: parsed.scopes.split(/\s+/).filter(Boolean),
		hasRefreshToken: Boolean(parsed.refreshTokenEnc),
		updatedAt: parsed.updatedAt ?? null
	};
}

export async function disconnectOAuth(db: DbClient): Promise<void> {
	await db.execute('DELETE FROM kv WHERE key = ?', ['oauth_tokens']);
}

export async function getValidAccessToken(
	db: DbClient,
	config: RuntimeConfig,
	fetchFn: typeof fetch = fetch
): Promise<string> {
	const raw = await kvRead(db, 'oauth_tokens');
	if (!raw) throw new Error('Google Health is not connected. Open /sync to link your account.');
	const stored = JSON.parse(raw) as StoredTokens;
	if (stored.expiresAt > Math.floor(Date.now() / 1000) + 300) {
		return decryptSecret(stored.accessTokenEnc, config.appSecret);
	}
	if (!stored.refreshTokenEnc) throw new Error('Refresh token missing. Reconnect in /sync.');
	const refreshed = await refreshAccessToken(
		await decryptSecret(stored.refreshTokenEnc, config.appSecret),
		config,
		fetchFn
	);
	await saveTokens(db, refreshed, stored.healthUserId, config);
	return refreshed.access_token;
}

// --- Rollup & Workout fetchers ---

function extractRollup(dataType: RollupType, point: Record<string, unknown>): { present: boolean; value: number } {
	const pick = (keys: string[]) => {
		for (const k of keys) {
			const v = point[k];
			if (v && typeof v === 'object') return v as Record<string, unknown>;
		}
		return null;
	};
	switch (dataType) {
		case 'steps': {
			const o = pick(['steps']);
			return o ? { present: true, value: Math.round(num(o.countSum ?? o.count)) } : { present: false, value: 0 };
		}
		case 'distance': {
			const o = pick(['distance']);
			if (!o) return { present: false, value: 0 };
			const meters = o.millimetersSum !== undefined ? num(o.millimetersSum) / 1000 : num(o.metersSum ?? o.meters);
			return { present: true, value: Math.round(meters * 100) / 100 };
		}
		case 'floors': {
			const o = pick(['floors']);
			return o ? { present: true, value: Math.round(num(o.countSum ?? o.count) * 10) / 10 } : { present: false, value: 0 };
		}
		case 'active-zone-minutes': {
			const o = pick(['activeZoneMinutes', 'active_zone_minutes']);
			return o
				? { present: true, value: Math.round(num(o.totalMinutesSum ?? o.sum ?? o.countSum ?? o.minutesSum)) }
				: { present: false, value: 0 };
		}
	}
}

export async function fetchDailyRollup(
	accessToken: string,
	dataType: RollupType,
	startDate: string,
	endDate: string,
	dataSourceFamily = 'users/me/dataSourceFamilies/all-sources',
	opts: RequestOptions = {}
): Promise<Array<{ date: string; present: boolean; value: number }>> {
	const out: Array<{ date: string; present: boolean; value: number }> = [];
	for (const chunk of chunkDateRanges(startDate, endDate, 90)) {
		const exclusiveEnd = addDaysIso(chunk.end, 1);
		let pageToken: string | undefined;
		do {
			const body: Record<string, unknown> = {
				range: {
					start: { date: toCivilParts(chunk.start), time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } },
					end: { date: toCivilParts(exclusiveEnd), time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } }
				},
				windowSizeDays: 1,
				pageSize: 90,
				dataSourceFamily
			};
			if (pageToken) body.pageToken = pageToken;

			const resp = await healthFetchJson<{
				rollupDataPoints?: Array<Record<string, unknown>>;
				dailyRollupDataPoints?: Array<Record<string, unknown>>;
				nextPageToken?: string;
			}>(
				`${GOOGLE_HEALTH_BASE}/users/me/dataTypes/${dataType}/dataPoints:dailyRollUp`,
				accessToken,
				{ method: 'POST', body: JSON.stringify(body) },
				opts
			);

			for (const pt of resp.rollupDataPoints ?? resp.dailyRollupDataPoints ?? []) {
				const rangeObj = (pt.range ?? pt.civilTimeInterval) as { start?: unknown } | undefined;
				const date = formatCivilDate(pt.startTime) ?? formatCivilDate(rangeObj?.start) ?? formatCivilDate(pt.date);
				if (!date) continue;
				out.push({ date, ...extractRollup(dataType, pt) });
			}
			pageToken = resp.nextPageToken || undefined;
		} while (pageToken);
	}
	return out;
}

interface RawExercisePoint {
	name?: string;
	dataPointName?: string;
	exercise?: {
		exerciseType?: string;
		interval?: { startTime?: string; endTime?: string; civilStartTime?: unknown };
		metricsSummary?: {
			distanceMillimeters?: number | string;
			averageHeartRateBeatsPerMinute?: number | string;
			activeZoneMinutes?: number | string;
			averagePaceSecondsPerMeter?: number | string;
		};
	};
}

export async function fetchExercises(
	accessToken: string,
	startDate: string,
	endDate: string,
	dataSourceFamily = 'users/me/dataSourceFamilies/all-sources',
	opts: RequestOptions = {}
): Promise<Omit<WorkoutRow, 'synced_at'>[]> {
	const exclusiveEnd = addDaysIso(endDate, 1);
	const filter = `exercise.interval.civil_start_time >= "${startDate}T00:00:00" AND exercise.interval.civil_start_time < "${exclusiveEnd}T00:00:00"`;
	const out: Omit<WorkoutRow, 'synced_at'>[] = [];
	let pageToken: string | undefined;

	do {
		const sp = new URLSearchParams({ filter, dataSourceFamily, pageSize: '100' });
		if (pageToken) sp.set('pageToken', pageToken);

		const resp = await healthFetchJson<{
			reconciledDataPoints?: RawExercisePoint[];
			dataPoints?: RawExercisePoint[];
			nextPageToken?: string;
		}>(`${GOOGLE_HEALTH_BASE}/users/me/dataTypes/exercise/dataPoints:reconcile?${sp.toString()}`, accessToken, {}, opts);

		for (const dp of resp.reconciledDataPoints ?? resp.dataPoints ?? []) {
			const ex = dp.exercise;
			if (!ex) continue;
			const date = formatCivilDate(ex.interval?.civilStartTime) ?? ex.interval?.startTime?.slice(0, 10);
			if (!date) continue;

			const startTime = ex.interval?.startTime ?? `${date}T00:00:00Z`;
			const endTime = ex.interval?.endTime ?? startTime;
			const durationSec = Math.max(0, Math.round((Date.parse(endTime) - Date.parse(startTime)) / 1000) || 0);
			const m = ex.metricsSummary ?? {};
			const distanceM = Math.round(num(m.distanceMillimeters) / 10) / 100;
			const pace =
				m.averagePaceSecondsPerMeter !== undefined
					? Math.round(num(m.averagePaceSecondsPerMeter) * 1000)
					: distanceM >= 100 && durationSec > 0
						? Math.round(durationSec / (distanceM / 1000))
						: null;

			const rawName = dp.dataPointName ?? dp.name ?? '';
			const id =
				rawName.split('/').filter(Boolean).at(-1) ||
				`ex-${ex.exerciseType ?? 'act'}-${startTime}`.replace(/[^a-zA-Z0-9_-]/g, '_');

			out.push({
				id,
				source: 'fitbit',
				type: normalizeWorkoutType(ex.exerciseType ?? 'act'),
				date,
				start_time: startTime,
				duration_sec: durationSec,
				distance_m: distanceM,
				avg_hr: m.averageHeartRateBeatsPerMinute ? Math.round(num(m.averageHeartRateBeatsPerMinute)) : null,
				active_zone_minutes: Math.round(num(m.activeZoneMinutes)),
				avg_pace_sec_per_km: pace
			});
		}
		pageToken = resp.nextPageToken || undefined;
	} while (pageToken);

	return out;
}

const DAILY_TYPES: RollupType[] = ['steps', 'distance', 'floors', 'active-zone-minutes'];

export async function runSync(
	db: DbClient,
	config: RuntimeConfig,
	options: { days?: number; endDate?: string; requestOpts?: RequestOptions } = {}
): Promise<SyncResult> {
	const days = Math.max(1, Math.min(options.days ?? 3, 730));
	const endDate = options.endDate ?? new Date().toISOString().slice(0, 10);
	const startDate = addDaysIso(endDate, -(days - 1));
	const nowIso = new Date().toISOString();
	const token = await getValidAccessToken(db, config, options.requestOpts?.fetchFn);

	const warnings: string[] = [];
	const byDate = new Map<string, { steps: number; distance_m: number; floors: number; azm: number; worn: number }>();
	const ensure = (date: string) => {
		let entry = byDate.get(date);
		if (!entry) {
			entry = { steps: 0, distance_m: 0, floors: 0, azm: 0, worn: 0 };
			byDate.set(date, entry);
		}
		return entry;
	};

	for (const stream of DAILY_TYPES) {
		try {
			const pts = await fetchDailyRollup(token, stream, startDate, endDate, config.dataSourceFamily, options.requestOpts);
			for (const p of pts) {
				const d = ensure(p.date);
				if (p.present) d.worn = 1;
				if (stream === 'steps') d.steps = Math.round(p.value);
				else if (stream === 'distance') d.distance_m = p.value;
				else if (stream === 'floors') d.floors = p.value;
				else if (stream === 'active-zone-minutes') d.azm = Math.round(p.value);
			}
		} catch (err) {
			if (err instanceof HealthApiError && err.status === 403) {
				warnings.push(`${stream}: missing OAuth scope`);
				continue;
			}
			warnings.push(`${stream}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	for (const [date, d] of byDate.entries()) {
		await db.execute(
			`INSERT INTO daily_activity (source, date, steps, distance_m, floors, active_zone_minutes, worn, synced_at)
			 VALUES ('fitbit', ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(source, date) DO UPDATE SET
			   steps = excluded.steps,
			   distance_m = excluded.distance_m,
			   floors = excluded.floors,
			   active_zone_minutes = excluded.active_zone_minutes,
			   worn = excluded.worn,
			   synced_at = excluded.synced_at`,
			[date, d.steps, d.distance_m, d.floors, d.azm, d.worn, nowIso]
		);
	}

	let workoutsSynced = 0;
	try {
		const list = await fetchExercises(token, startDate, endDate, config.dataSourceFamily, options.requestOpts);
		for (const w of list) {
			await db.execute(
				`INSERT INTO workouts (id, source, type, date, start_time, duration_sec, distance_m, avg_hr, active_zone_minutes, avg_pace_sec_per_km, synced_at)
				 VALUES (?, 'fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
				   source = 'fitbit',
				   type = excluded.type,
				   date = excluded.date,
				   start_time = excluded.start_time,
				   duration_sec = excluded.duration_sec,
				   distance_m = excluded.distance_m,
				   avg_hr = excluded.avg_hr,
				   active_zone_minutes = excluded.active_zone_minutes,
				   avg_pace_sec_per_km = excluded.avg_pace_sec_per_km,
				   synced_at = excluded.synced_at`,
				[w.id, w.type, w.date, w.start_time, w.duration_sec, w.distance_m, w.avg_hr, w.active_zone_minutes, w.avg_pace_sec_per_km, nowIso]
			);
			workoutsSynced++;
		}
	} catch (err) {
		warnings.push(`exercise: ${err instanceof Error ? err.message : String(err)}`);
	}

	await kvWrite(db, 'last_sync_at', nowIso);
	await kvWrite(db, 'demo_mode', 'false');

	return { ok: warnings.length === 0, startDate, endDate, daysSynced: byDate.size, workoutsSynced, warnings };
}
