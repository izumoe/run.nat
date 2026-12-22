<script lang="ts">
	import HrZonesBar from '#lib/components/dash/HrZonesBar.svelte';
	import LineChart from '#lib/components/dash/LineChart.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { fmtClock, fmtDist, fmtPace } from '#lib/stats';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const sampleLabels = $derived(
		data.authed ? data.details.samples.map((s) => fmtClock(s.t)) : []
	);
	const fastestPace = $derived.by(() => {
		if (!data.authed) return 300;
		const paces = data.details.splits.map((s) => s.avg_pace_sec_per_km).filter((p): p is number => typeof p === 'number' && p > 0);
		return paces.length ? Math.min(...paces) : 300;
	});
	const slowestPace = $derived.by(() => {
		if (!data.authed) return 360;
		const paces = data.details.splits.map((s) => s.avg_pace_sec_per_km).filter((p): p is number => typeof p === 'number' && p > 0);
		return paces.length ? Math.max(...paces) : 360;
	});
	const splitRows = $derived.by(() => {
		if (!data.authed) return [];
		const span = Math.max(1, slowestPace - fastestPace);
		return data.details.splits.map((sp) => ({
			...sp,
			isFastest: typeof sp.avg_pace_sec_per_km === 'number' && sp.avg_pace_sec_per_km > 0 && sp.avg_pace_sec_per_km === fastestPace,
			relPct: sp.avg_pace_sec_per_km
				? Math.max(15, Math.min(100, Math.round(100 - ((sp.avg_pace_sec_per_km - fastestPace) / span) * 65)))
				: 0
		}));
	});
</script>

{#if data.authed}
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<div class="no-print mb-2">
				<Button variant="ghost" size="sm" href="/dash?tab=workouts" class="-ml-2">← Workouts</Button>
			</div>
			<h1 class="flex flex-wrap items-center gap-2.5 text-2xl font-semibold tracking-tight">
				<span>{data.workout.date}</span>
				<Badge variant="secondary">{data.workout.type}</Badge>
				{#each data.workout.sources as src}
					<Badge variant="outline">{src}</Badge>
				{/each}
			</h1>
			<p class="mt-0.5 text-xs text-muted-foreground">
				Started {data.workout.start_time.replace('T', ' ').slice(0, 19)} UTC · id: <code class="font-mono">{data.workout.id}</code>
			</p>
		</div>

		<div class="no-print inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Units">
			<a href="?unit=km" class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors {data.unit === 'km' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}">km</a>
			<a href="?unit=mi" class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors {data.unit === 'mi' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}">mi</a>
		</div>
	</div>

	<section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
		<Card.Root size="sm">
			<Card.Content class="gap-1">
				<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Distance</p>
				<p class="text-2xl font-bold tracking-tight tabular-nums">{data.workout.distance_m > 0 ? `${fmtDist(data.workout.distance_m, data.unit, 2)} ${data.unit}` : '—'}</p>
				<p class="text-xs text-muted-foreground tabular-nums">Duration {fmtClock(data.workout.duration_sec)}</p>
			</Card.Content>
		</Card.Root>
		<Card.Root size="sm">
			<Card.Content class="gap-1">
				<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Average Pace</p>
				<p class="text-2xl font-bold tracking-tight tabular-nums">
					{data.workout.distance_m >= 500 ? `${fmtPace(data.workout.avg_pace_sec_per_km, data.unit)}` : '—'}
					<span class="text-sm font-medium text-muted-foreground">/{data.unit}</span>
				</p>
				<p class="text-xs text-muted-foreground tabular-nums">
					{#if data.details.avg_cadence}{data.details.avg_cadence} spm{/if}
					{#if data.details.avg_stride_m} · {data.details.avg_stride_m} m stride{/if}
				</p>
			</Card.Content>
		</Card.Root>
		<Card.Root size="sm">
			<Card.Content class="gap-1">
				<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Heart Rate</p>
				<p class="text-2xl font-bold tracking-tight tabular-nums">
					{data.workout.avg_hr ?? '—'} <span class="text-sm font-medium text-muted-foreground">bpm</span>
				</p>
				<p class="text-xs text-muted-foreground tabular-nums">Max {data.details.max_hr ? `${data.details.max_hr} bpm` : '—'} · {data.workout.active_zone_minutes} azm</p>
			</Card.Content>
		</Card.Root>
		<Card.Root size="sm">
			<Card.Content class="gap-1">
				<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Energy &amp; Elevation</p>
				<p class="text-2xl font-bold tracking-tight tabular-nums">
					{data.details.calories_kcal ?? '—'} <span class="text-sm font-medium text-muted-foreground">kcal</span>
				</p>
				<p class="text-xs text-muted-foreground tabular-nums">Gain {data.details.elevation_m !== null ? `${Math.round(data.details.elevation_m)} m` : '—'}</p>
			</Card.Content>
		</Card.Root>
	</section>

	<Card.Root>
		<Card.Header>
			<Card.Title>Heart Rate Zones</Card.Title>
			<Card.Description>Time spent across intensity zones Z1–Z5</Card.Description>
		</Card.Header>
		<Card.Content>
			<HrZonesBar zones={data.details.hr_zones} />
		</Card.Content>
	</Card.Root>

	{#if data.details.samples.length > 0}
		<section class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header>
					<Card.Title>Heart Rate Curve</Card.Title>
					<Card.Description>Sampled BPM across workout duration</Card.Description>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={sampleLabels}
						series={[
							{
								key: 'hr',
								label: 'HR',
								color: 'var(--chart-5)',
								values: data.details.samples.map((s) => s.hr),
								tickFormat: (v) => String(Math.round(v)),
								format: (v) => `${Math.round(v)} bpm`
							}
						]}
					/>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header>
					<Card.Title>Pace Curve</Card.Title>
					<Card.Description>Faster upward (min/{data.unit})</Card.Description>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={sampleLabels}
						invertLeft={true}
						series={[
							{
								key: 'pace',
								label: 'Pace',
								color: 'var(--chart-2)',
								values: data.details.samples.map((s) => s.pace_sec_per_km),
								tickFormat: (v) => fmtPace(v, data.unit),
								format: (v) => `${fmtPace(v, data.unit)}/${data.unit}`
							}
						]}
					/>
				</Card.Content>
			</Card.Root>
		</section>
	{/if}

	{#if splitRows.length > 0}
		<Card.Root>
			<Card.Header>
				<Card.Title>Splits</Card.Title>
				<Card.Description>Per-kilometer intervals with relative pace bar</Card.Description>
			</Card.Header>
			<Card.Content>
				<Table.Root class="tabular-nums">
					<Table.Header>
						<Table.Row>
							<Table.Head>Split</Table.Head>
							<Table.Head class="text-right">Distance</Table.Head>
							<Table.Head class="text-right">Time</Table.Head>
							<Table.Head class="text-right">Pace</Table.Head>
							<Table.Head>Rel</Table.Head>
							<Table.Head class="text-right">Avg HR</Table.Head>
							<Table.Head class="text-right">Elev</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each splitRows as sp}
							<Table.Row>
								<Table.Cell class="font-semibold">#{sp.index}</Table.Cell>
								<Table.Cell class="text-right">{fmtDist(sp.distance_m, data.unit, 2)} {data.unit}</Table.Cell>
								<Table.Cell class="text-right">{fmtClock(sp.duration_sec)}</Table.Cell>
								<Table.Cell class="text-right {sp.isFastest ? 'font-medium text-emerald-600 dark:text-emerald-400' : ''}">{fmtPace(sp.avg_pace_sec_per_km, data.unit)}</Table.Cell>
								<Table.Cell>
									<span class="inline-block h-2 w-28 overflow-hidden rounded-full bg-muted align-middle">
										<span class="block h-full rounded-full" style="width:{sp.relPct}%;background:var(--chart-2);"></span>
									</span>
								</Table.Cell>
								<Table.Cell class="text-right">{sp.avg_hr ? `${sp.avg_hr} bpm` : '—'}</Table.Cell>
								<Table.Cell class="text-right">{sp.elevation_m !== null ? `${Math.round(sp.elevation_m)} m` : '—'}</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</Card.Content>
		</Card.Root>
	{/if}

	{#if data.siblings.length > 0}
		<Card.Root>
			<Card.Header>
				<Card.Title>Multi-Source Sensor Comparison</Card.Title>
				<Card.Description>Overlapping raw recordings kept side-by-side</Card.Description>
			</Card.Header>
			<Card.Content>
				<Table.Root class="tabular-nums">
					<Table.Header>
						<Table.Row>
							<Table.Head>Source</Table.Head>
							<Table.Head class="text-right">Distance</Table.Head>
							<Table.Head class="text-right">Duration</Table.Head>
							<Table.Head class="text-right">Pace</Table.Head>
							<Table.Head class="text-right">Avg / Max HR</Table.Head>
							<Table.Head class="text-right">AZM</Table.Head>
							<Table.Head class="text-right">kcal</Table.Head>
							<Table.Head class="text-right">Elev</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						<Table.Row>
							<Table.Cell><Badge variant="secondary">{data.workout.source}</Badge> <span class="ml-1 text-xs text-muted-foreground">(selected)</span></Table.Cell>
							<Table.Cell class="text-right">{fmtDist(data.workout.distance_m, data.unit, 2)} {data.unit}</Table.Cell>
							<Table.Cell class="text-right">{fmtClock(data.workout.duration_sec)}</Table.Cell>
							<Table.Cell class="text-right">{fmtPace(data.workout.avg_pace_sec_per_km, data.unit)}</Table.Cell>
							<Table.Cell class="text-right">{data.workout.avg_hr ?? '—'}{data.details.max_hr ? ` / ${data.details.max_hr}` : ''}</Table.Cell>
							<Table.Cell class="text-right">{data.workout.active_zone_minutes}</Table.Cell>
							<Table.Cell class="text-right">{data.details.calories_kcal ?? '—'}</Table.Cell>
							<Table.Cell class="text-right">{data.details.elevation_m ?? '—'}</Table.Cell>
						</Table.Row>
						{#each data.siblings as sib}
							<Table.Row>
								<Table.Cell>
									<a href="/dash/workouts/{encodeURIComponent(sib.id)}" class="no-underline hover:underline">
										<Badge variant="outline">{sib.source}</Badge>
									</a>
								</Table.Cell>
								<Table.Cell class="text-right">{fmtDist(sib.distance_m, data.unit, 2)} {data.unit}</Table.Cell>
								<Table.Cell class="text-right">{fmtClock(sib.duration_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtPace(sib.avg_pace_sec_per_km, data.unit)}</Table.Cell>
								<Table.Cell class="text-right">{sib.avg_hr ?? '—'}{sib.max_hr ? ` / ${sib.max_hr}` : ''}</Table.Cell>
								<Table.Cell class="text-right">{sib.active_zone_minutes}</Table.Cell>
								<Table.Cell class="text-right">{sib.calories_kcal ?? '—'}</Table.Cell>
								<Table.Cell class="text-right">{sib.elevation_m ?? '—'}</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</Card.Content>
		</Card.Root>
	{/if}
{/if}
