<script lang="ts">
	import '#lib/pre.css';
	import { queryHref } from '#lib/stats';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const href = (
		overrides: Partial<{
			range: typeof data.range;
			unit: typeof data.unit;
			metric: typeof data.metric;
			source: typeof data.source;
		}>
	) =>
		`/${queryHref({
			range: overrides.range ?? data.range,
			unit: overrides.unit ?? data.unit,
			metric: overrides.metric ?? data.metric,
			source: overrides.source ?? data.source,
			defaultUnit: data.defaultUnit
		})}`;
	const txtHref = $derived(
		`/plain${queryHref({
			range: data.range,
			unit: data.unit,
			metric: data.metric,
			source: data.source,
			defaultUnit: data.defaultUnit
		})}`
	);
</script>

<svelte:head>
	<title>{data.title}</title>
	<meta name="description" content="{data.title} personal running and activity stats." />
</svelte:head>

<main class="wrap">
	<h1 class="sr-only">{data.title}</h1>
	<pre class="stats">{data.text}</pre>

	<nav class="bar" aria-label="View filters">
		<span class="grp">
			<a href={href({ range: '90d' })} class={{ active: data.range === '90d' }}>90d</a>
			<a href={href({ range: 'ytd' })} class={{ active: data.range === 'ytd' }}>ytd</a>
			<a href={href({ range: 'all' })} class={{ active: data.range === 'all' }}>all</a>
		</span>
		<span class="grp">
			<a href={href({ unit: 'km' })} class={{ active: data.unit === 'km' }}>km</a>
			<a href={href({ unit: 'mi' })} class={{ active: data.unit === 'mi' }}>mi</a>
		</span>
		<span class="grp">
			<a href={href({ metric: 'distance' })} class={{ active: data.metric === 'distance' }}>dist</a>
			<a href={href({ metric: 'steps' })} class={{ active: data.metric === 'steps' }}>steps</a>
		</span>
		{#if data.availableSources.length > 1}
			<span class="grp">
				<a href={href({ source: 'all' })} class={{ active: data.source === 'all' }}>all</a>
				{#each data.availableSources as src}
					<a href={href({ source: src })} class={{ active: data.source === src }}>{src}</a>
				{/each}
			</span>
		{/if}
		<span class="grp">
			<a href={txtHref}>txt</a>
		</span>
	</nav>
</main>
