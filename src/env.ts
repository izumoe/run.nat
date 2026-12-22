import { defineEnvVars } from '@sveltejs/kit/env';

const optionalString = (value: string | undefined): string | undefined => {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
};

const optionalDefault =
	(fallback: string) =>
	(value: string | undefined): string => {
		const trimmed = value?.trim();
		return trimmed ? trimmed : fallback;
	};

const optionalBool =
	(fallback: boolean) =>
	(value: string | undefined): boolean => {
		if (!value) return fallback;
		return value.trim().toLowerCase() === 'true' || value.trim() === '1';
	};

const optionalInt =
	(fallback: number) =>
	(value: string | undefined): number => {
		if (!value || !value.trim()) return fallback;
		const parsed = Number.parseInt(value.trim(), 10);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
	};

const optionalUnit = (value: string | undefined): 'km' | 'mi' =>
	value?.trim().toLowerCase() === 'mi' ? 'mi' : 'km';

export const variables = defineEnvVars({
	DATABASE_URL: { schema: optionalDefault('file:./data/health.db') },
	DATABASE_AUTH_TOKEN: { schema: optionalString },
	APP_SECRET: { schema: optionalString },
	ADMIN_PASSWORD: { schema: optionalString },
	CRON_SECRET: { schema: optionalString },
	INGEST_SECRET: { schema: optionalString },
	API_SECRET: { schema: optionalString },
	GOOGLE_CLIENT_ID: { schema: optionalString },
	GOOGLE_CLIENT_SECRET: { schema: optionalString },
	GOOGLE_REDIRECT_URI: { schema: optionalString },
	PUBLIC_ORIGIN: { schema: optionalDefault('http://localhost:5173') },
	SITE_TITLE: { schema: optionalDefault('run.nat') },
	DEFAULT_UNIT: { schema: optionalUnit },
	DATA_SOURCE_FAMILY: { schema: optionalDefault('users/me/dataSourceFamilies/all-sources') },
	ENABLE_INTERNAL_POLL: { schema: optionalBool(false) },
	POLL_INTERVAL_MINUTES: { schema: optionalInt(30) }
});
