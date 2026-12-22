import {
	APP_SECRET,
	ADMIN_PASSWORD,
	CRON_SECRET,
	INGEST_SECRET,
	API_SECRET,
	GOOGLE_CLIENT_ID,
	GOOGLE_CLIENT_SECRET,
	GOOGLE_REDIRECT_URI,
	PUBLIC_ORIGIN,
	SITE_TITLE,
	DEFAULT_UNIT,
	DATA_SOURCE_FAMILY,
	ENABLE_INTERNAL_POLL,
	POLL_INTERVAL_MINUTES
} from '$app/env/private';

let warnedMissingSecret = false;

export interface RuntimeConfig {
	appSecret: string;
	appSecretIsFallback: boolean;
	adminPassword: string | undefined;
	cronSecret: string | undefined;
	ingestSecret: string | undefined;
	apiSecret: string | undefined;
	googleClientId: string | undefined;
	googleClientSecret: string | undefined;
	googleRedirectUri: string;
	publicOrigin: string;
	siteTitle: string;
	defaultUnit: 'km' | 'mi';
	dataSourceFamily: string;
	enableInternalPoll: boolean;
	pollIntervalMinutes: number;
}

export function getRuntimeConfig(originOverride?: string): RuntimeConfig {
	const appSecretIsFallback = !APP_SECRET;
	if (appSecretIsFallback && !warnedMissingSecret) {
		warnedMissingSecret = true;
		console.warn('[run.nat] APP_SECRET is not set; using an insecure dev fallback.');
	}

	const origin = (PUBLIC_ORIGIN || originOverride || 'http://localhost:5173').replace(/\/+$/, '');

	return {
		appSecret: APP_SECRET ?? 'dev-insecure-run-nat-secret-change-me-immediately',
		appSecretIsFallback,
		adminPassword: ADMIN_PASSWORD,
		cronSecret: CRON_SECRET,
		ingestSecret: INGEST_SECRET,
		apiSecret: API_SECRET,
		googleClientId: GOOGLE_CLIENT_ID,
		googleClientSecret: GOOGLE_CLIENT_SECRET,
		googleRedirectUri: GOOGLE_REDIRECT_URI ?? `${origin}/api/auth/google/callback`,
		publicOrigin: origin,
		siteTitle: SITE_TITLE || 'run.nat',
		defaultUnit: DEFAULT_UNIT === 'mi' ? 'mi' : 'km',
		dataSourceFamily: DATA_SOURCE_FAMILY || 'users/me/dataSourceFamilies/all-sources',
		enableInternalPoll: ENABLE_INTERNAL_POLL,
		pollIntervalMinutes: POLL_INTERVAL_MINUTES
	};
}
