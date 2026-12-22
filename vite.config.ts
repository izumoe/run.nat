import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import adapterNode from '@sveltejs/adapter-node';
import adapterCloudflare from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isCloudflare = process.env.DEPLOY_TARGET === 'cloudflare';

const dbDriverPath = path.resolve(
	__dirname,
	isCloudflare
		? './src/lib/server/db/driver.cloudflare.ts'
		: './src/lib/server/db/driver.node.ts'
);

export default defineConfig({
	resolve: {
		alias: {
			'#lib': path.resolve(__dirname, './src/lib'),
			'$db-driver': dbDriverPath
		}
	},
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: isCloudflare ? adapterCloudflare() : adapterNode(),
			...(process.env.PUBLIC_ORIGIN ? { csrf: { trustedOrigins: [process.env.PUBLIC_ORIGIN] } } : {})
		})
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
