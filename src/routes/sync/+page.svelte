<script lang="ts">
	import '#lib/pre.css';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head>
	<title>sync — run.nat</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main class="wrap">
	<h1 class="sync-h">run.nat / sync</h1>

	{#if form?.error}
		<div class="sync-msg err">{form.error}</div>
	{:else if form?.message}
		<div class="sync-msg">{form.message}</div>
	{:else if data.notice}
		<div class={['sync-msg', { err: data.notice.err }]}>{data.notice.text}</div>
	{/if}

	{#if !data.authed}
		{#if !data.configured}
			<p class="sync-note">set <code>ADMIN_PASSWORD</code> in env to unlock.</p>
		{/if}
		<form method="POST" action="?/login" class="sync-row">
			<input class="sync-input" type="password" name="password" placeholder="password" required autocomplete="current-password" />
			<button class="sync-btn primary" type="submit">sign in</button>
		</form>
	{:else}
		<pre class="stats">google health   {data.conn.connected ? `connected (${data.conn.healthUserId ?? 'me'})` : 'not connected'}
oauth env       {data.oauthReady ? 'ok' : 'missing GOOGLE_CLIENT_ID / SECRET'}
ingest api      {data.ingestReady ? 'ok (POST /api/ingest)' : 'missing INGEST_SECRET'}
private api     {data.apiReady ? 'ok (GET /api/v1/*)' : 'cookie only (set API_SECRET for bearer)'}
redirect uri    {data.redirectUri}
database        {data.dbKind} ({data.days}d, {data.workouts}w, {data.vitalsCount} vitals, {data.sleepCount} sleep)
sources         {data.sources.length ? data.sources.map((s) => `${s.source}:${s.days}d/${s.workouts}w`).join('  ') : 'none'}
last sync       {data.lastSync ? data.lastSync.slice(0, 19).replace('T', ' ') : 'never'}
last ingest     {data.lastIngest ? data.lastIngest.slice(0, 19).replace('T', ' ') : 'never'}</pre>

		<div class="sync-row">
			<a class="sync-btn primary" href="/api/auth/google">
				{data.conn.connected ? 'reconnect google' : 'connect google'}
			</a>
			<form method="POST" action="?/sync">
				<input type="hidden" name="days" value="3" />
				<button class="sync-btn" type="submit">sync 3d</button>
			</form>
			<form method="POST" action="?/sync">
				<input type="hidden" name="days" value="90" />
				<button class="sync-btn" type="submit">backfill 90d</button>
			</form>
			<form method="POST" action="?/sync">
				<input type="hidden" name="days" value="365" />
				<button class="sync-btn" type="submit">backfill 365d</button>
			</form>
		</div>

		<div class="sync-row">
			<form method="POST" action="?/seed">
				<button class="sync-btn" type="submit">seed demo</button>
			</form>
			<form method="POST" action="?/clear">
				<button class="sync-btn" type="submit">clear data</button>
			</form>
			{#if data.conn.connected}
				<form method="POST" action="?/disconnect">
					<button class="sync-btn" type="submit">disconnect</button>
				</form>
			{/if}
			<form method="POST" action="?/logout">
				<button class="sync-btn" type="submit">sign out</button>
			</form>
		</div>

		<p class="sync-note">
			tip: publish your Google Cloud OAuth consent screen to External → In Production (unverified is fine for personal use) so refresh tokens do not expire every 7 days.
		</p>
	{/if}

	<nav class="bar">
		<span class="grp">
			<a href="/">← stats</a>
		</span>
		{#if data.authed}
			<span class="grp">
				<a href="/dash">dash →</a>
			</span>
		{/if}
	</nav>
</main>
