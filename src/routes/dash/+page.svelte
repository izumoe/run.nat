<script lang="ts">
	import BarChart from '#lib/components/dash/BarChart.svelte';
	import LineChart from '#lib/components/dash/LineChart.svelte';
	import SleepHypnogram from '#lib/components/dash/SleepHypnogram.svelte';
	import SleepStagesChart from '#lib/components/dash/SleepStagesChart.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { fmtClock, fmtDist, fmtPace } from '#lib/stats';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let selectedSleepDate = $state<string | null>(null);
	let workoutTypeFilter = $state<string>('all');

	const activeSleepNight = $derived.by(() => {
		if (!data.authed) return null;
		if (selectedSleepDate) {
			const match = data.sleep.sessions.find((s) => s.date === selectedSleepDate);
			if (match) return match;
		}
		return data.sleep.sessions[0] ?? null;
	});

	const filterHref = (overrides: Partial<{ range: string; unit: string; source: string; tab: string }>) => {
		if (!data.authed) return '/dash';
		const sp = new URLSearchParams();
		const tab = overrides.tab ?? data.tab;
		const range = overrides.range ?? data.query.range;
		const unit = overrides.unit ?? data.query.unit;
		const source = overrides.source ?? data.query.source;
		if (tab !== 'overview') sp.set('tab', tab);
		if (range !== '90d') sp.set('range', range);
		if (unit !== 'km') sp.set('unit', unit);
		if (source !== 'all') sp.set('source', source);
		const qs = sp.toString();
		return qs ? `/dash?${qs}` : '/dash';
	};

	const fmtDurationHM = (sec: number | null | undefined) => {
		if (!sec || sec <= 0) return '—';
		const h = Math.floor(sec / 3600);
		const m = Math.round((sec % 3600) / 60);
		return `${h}h ${m}m`;
	};

	const fmtUtcTime = (minUtc: number | null) => {
		if (minUtc === null) return '—';
		const norm = ((Math.round(minUtc) % 1440) + 1440) % 1440;
		return `${String(Math.floor(norm / 60)).padStart(2, '0')}:${String(norm % 60).padStart(2, '0')}`;
	};

	const fmtDelta = (val: number | null, suffix = '', invertGood = false) => {
		if (val === null || val === 0) return { text: 'flat vs 30d', cls: '' };
		const sign = val > 0 ? '+' : '';
		const good = invertGood ? val < 0 : val > 0;
		return {
			text: `${sign}${val}${suffix} vs 30d`,
			cls: good ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'font-medium text-destructive'
		};
	};

	const workoutTypes = $derived.by(() => {
		if (!data.authed) return ['all'];
		const set = new Set(data.workouts.workouts.map((w) => w.type));
		return ['all', ...[...set].sort()];
	});

	const filteredWorkouts = $derived.by(() => {
		if (!data.authed) return [];
		if (workoutTypeFilter === 'all') return data.workouts.workouts;
		return data.workouts.workouts.filter((w) => w.type === workoutTypeFilter);
	});

	const unit = $derived(data.authed ? data.query.unit : 'km');
	const dailyPts = $derived(data.authed ? data.daily.points : []);
	const dailyLabels = $derived(dailyPts.map((p) => p.date.slice(5)));
	const rhrDelta = $derived(data.authed ? fmtDelta(data.summary.vitals.rhr_delta, ' bpm', true) : { text: '', cls: '' });
	const hrvDelta = $derived(data.authed ? fmtDelta(data.summary.vitals.hrv_delta, ' ms', false) : { text: '', cls: '' });
	const sleepDelta = $derived(
		data.authed
			? fmtDelta(data.summary.sleep.sleep_delta_sec !== null ? Math.round(data.summary.sleep.sleep_delta_sec / 60) : null, 'm', false)
			: { text: '', cls: '' }
	);
</script>

{#if data.authed}
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<h1 class="text-2xl font-semibold tracking-tight">
				{#if data.tab === 'sleep'}Sleep
				{:else if data.tab === 'vitals'}Vitals &amp; Recovery
				{:else if data.tab === 'workouts'}Workouts
				{:else}Overview{/if}
			</h1>
			<p class="mt-0.5 text-xs text-muted-foreground">
				{data.summary.from} – {data.summary.to}
				{#if data.summary.source !== 'all'} · source: {data.summary.source}{/if}
				· {data.summary.totals.days} days
			</p>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<div class="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Time range">
				{#each ['30d', '90d', 'ytd', 'all'] as r}
					<a
						href={filterHref({ range: r })}
						class="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors {data.query.range === r ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}"
					>{r}</a>
				{/each}
			</div>

			<div class="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Units">
				<a
					href={filterHref({ unit: 'km' })}
					class="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors {unit === 'km' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}"
				>km</a>
				<a
					href={filterHref({ unit: 'mi' })}
					class="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors {unit === 'mi' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}"
				>mi</a>
			</div>

			{#if data.summary.availableSources.length > 1}
				<div class="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Data source">
					<a
						href={filterHref({ source: 'all' })}
						class="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors {data.query.source === 'all' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}"
					>all</a>
					{#each data.summary.availableSources as src}
						<a
							href={filterHref({ source: src })}
							class="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors {data.query.source === src ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}"
						>{src}</a>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#if data.tab === 'overview'}
		<section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Distance &amp; Runs</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDist(data.summary.totals.distance_m, unit, 1)} {unit}</p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.summary.totals.runs} runs · {data.summary.totals.workouts} workouts · streak {data.summary.consistency.streak}d</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Avg Daily Steps</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.totals.avg_daily_steps.toLocaleString('en-US')}</p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.summary.totals.avg_daily_azm} avg AZM/day · {(data.summary.totals.steps / 1000).toFixed(0)}k total</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Sleep Avg (7d)</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDurationHM(data.summary.sleep.sleep_7d_sec ?? data.summary.sleep.avg_duration_sec)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">
						{#if data.summary.sleep.avg_efficiency_pct !== null}{data.summary.sleep.avg_efficiency_pct}% eff · {/if}
						<span class={sleepDelta.cls}>{sleepDelta.text}</span>
					</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Resting HR &amp; HRV (7d)</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">
						{data.summary.vitals.rhr_7d ?? data.summary.vitals.range_avg_rhr ?? '—'} <span class="text-sm font-medium text-muted-foreground">bpm</span>
					</p>
					<p class="text-xs text-muted-foreground tabular-nums">
						<span class={rhrDelta.cls}>{rhrDelta.text}</span> · HRV {data.summary.vitals.hrv_7d ?? data.summary.vitals.range_avg_hrv ?? '—'} ms
						(<span class={hrvDelta.cls}>{hrvDelta.text}</span>)
					</p>
				</Card.Content>
			</Card.Root>
		</section>

		<section class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header>
					<Card.Title>Weekly Distance</Card.Title>
					<Card.Description>Total movement distance per week ({unit})</Card.Description>
				</Card.Header>
				<Card.Content>
					<BarChart
						data={data.summary.weekly.map((w) => ({
							label: w.week.slice(5),
							value: Number(fmtDist(w.distance_m, unit, 1).replace(/,/g, '')),
							sub: `${w.workouts} workouts · ${w.azm} azm`
						}))}
						color="var(--chart-1)"
						unitLabel={unit}
					/>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header class="flex flex-row items-start justify-between gap-2">
					<div class="space-y-1">
						<Card.Title>Sleep Stages</Card.Title>
						<Card.Description>Recent 28 nights (dashed line = 8h target)</Card.Description>
					</div>
					<Button variant="ghost" size="sm" href={filterHref({ tab: 'sleep' })}>View →</Button>
				</Card.Header>
				<Card.Content>
					<SleepStagesChart
						nights={data.sleep.sessions.slice(0, 28)}
						onSelect={(d) => {
							selectedSleepDate = d;
						}}
					/>
				</Card.Content>
			</Card.Root>
		</section>

		<section class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header class="flex flex-row items-start justify-between gap-2">
					<div class="space-y-1">
						<Card.Title>Recovery Trend</Card.Title>
						<Card.Description>Resting heart rate (left) vs HRV ms (right)</Card.Description>
					</div>
					<div class="flex items-center gap-3 text-xs text-muted-foreground">
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--chart-5);"></span>RHR</span>
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--chart-2);"></span>HRV</span>
					</div>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={[
							{ key: 'rhr', label: 'RHR', color: 'var(--chart-5)', values: dailyPts.map((p) => p.resting_hr), axis: 'left', format: (v) => `${Math.round(v)} bpm` },
							{ key: 'hrv', label: 'HRV', color: 'var(--chart-2)', values: dailyPts.map((p) => p.hrv_ms), axis: 'right', format: (v) => `${v.toFixed(1)} ms` }
						]}
					/>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header>
					<Card.Title>VO₂ Max Trend</Card.Title>
					<Card.Description>Cardiorespiratory fitness estimate (mL/kg/min)</Card.Description>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={[
							{ key: 'vo2', label: 'VO₂ max', color: 'var(--chart-3)', values: dailyPts.map((p) => p.vo2_max), format: (v) => v.toFixed(1) }
						]}
					/>
				</Card.Content>
			</Card.Root>
		</section>

		<Card.Root>
			<Card.Header class="flex flex-row items-start justify-between gap-2">
				<div class="space-y-1">
					<Card.Title>Recent Workouts</Card.Title>
					<Card.Description>Click any row for splits, HR zones, and telemetry curves</Card.Description>
				</div>
				<Button variant="ghost" size="sm" href={filterHref({ tab: 'workouts' })}>All {data.workouts.total} →</Button>
			</Card.Header>
			<Card.Content>
				<Table.Root class="tabular-nums">
					<Table.Header>
						<Table.Row>
							<Table.Head>Date</Table.Head>
							<Table.Head>Type</Table.Head>
							<Table.Head class="text-right">Distance</Table.Head>
							<Table.Head class="text-right">Time</Table.Head>
							<Table.Head class="text-right">Pace</Table.Head>
							<Table.Head class="text-right">Avg HR</Table.Head>
							<Table.Head class="text-right">Elev</Table.Head>
							<Table.Head>Source</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each data.workouts.workouts.slice(0, 10) as w}
							<Table.Row>
								<Table.Cell>
									<a href="/dash/workouts/{encodeURIComponent(w.id)}" class="font-medium text-foreground hover:underline">{w.date}</a>
								</Table.Cell>
								<Table.Cell><Badge variant="secondary">{w.type}</Badge></Table.Cell>
								<Table.Cell class="text-right">{w.distance_m > 0 ? `${fmtDist(w.distance_m, unit, 2)} ${unit}` : '—'}</Table.Cell>
								<Table.Cell class="text-right">{fmtClock(w.duration_sec)}</Table.Cell>
								<Table.Cell class="text-right">{w.distance_m >= 500 ? fmtPace(w.avg_pace_sec_per_km, unit) : '—'}</Table.Cell>
								<Table.Cell class="text-right">{w.avg_hr ? `${w.avg_hr} bpm` : '—'}</Table.Cell>
								<Table.Cell class="text-right">{w.elevation_m ? `${Math.round(w.elevation_m)} m` : '—'}</Table.Cell>
								<Table.Cell>
									<div class="flex flex-wrap gap-1">
										{#each w.sources as src}
											<Badge variant="outline">{src}</Badge>
										{/each}
									</div>
								</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</Card.Content>
		</Card.Root>

	{:else if data.tab === 'sleep'}
		<section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Avg Time Asleep</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDurationHM(data.sleep.summary.avg_duration_sec)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.sleep.summary.nights} nights tracked</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Avg Deep</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDurationHM(data.sleep.summary.avg_deep_sec)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">REM {fmtDurationHM(data.sleep.summary.avg_rem_sec)} · Awake {fmtDurationHM(data.sleep.summary.avg_awake_sec)}</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Avg Efficiency</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.sleep.summary.avg_efficiency_pct ?? '—'}%</p>
					<p class="text-xs text-muted-foreground tabular-nums">Light avg {fmtDurationHM(data.sleep.summary.avg_light_sec)}</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Avg Bedtime (UTC)</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtUtcTime(data.sleep.summary.avg_bedtime_min_utc)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">Wake avg {fmtUtcTime(data.sleep.summary.avg_wake_min_utc)} UTC</p>
				</Card.Content>
			</Card.Root>
		</section>

		<Card.Root>
			<Card.Header class="flex flex-wrap items-start justify-between gap-2 sm:flex-row">
				<div class="space-y-1">
					<Card.Title>Nightly Sleep Architecture</Card.Title>
					<Card.Description>Click any bar to inspect that night's hypnogram below</Card.Description>
				</div>
				<div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
					<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-deep);"></span>Deep</span>
					<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-rem);"></span>REM</span>
					<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-light);"></span>Light</span>
					<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-awake);"></span>Awake</span>
				</div>
			</Card.Header>
			<Card.Content>
				<SleepStagesChart
					nights={data.sleep.sessions.slice(0, 45)}
					selectedDate={activeSleepNight?.date ?? null}
					height={260}
					onSelect={(d) => {
						selectedSleepDate = d;
					}}
				/>
			</Card.Content>
		</Card.Root>

		{#if activeSleepNight}
			<Card.Root>
				<Card.Header class="flex flex-row items-start justify-between gap-2">
					<div class="space-y-1">
						<Card.Title>Hypnogram — {activeSleepNight.date}</Card.Title>
						<Card.Description>
							{fmtDurationHM(activeSleepNight.duration_sec)} asleep ·
							Deep {fmtDurationHM(activeSleepNight.deep_sec)} ·
							REM {fmtDurationHM(activeSleepNight.rem_sec)} ·
							Light {fmtDurationHM(activeSleepNight.light_sec)} ·
							Awake {fmtDurationHM(activeSleepNight.awake_sec)}
							{#if activeSleepNight.efficiency_pct !== null} · {activeSleepNight.efficiency_pct}% eff{/if}
						</Card.Description>
					</div>
					<Badge variant="outline">{activeSleepNight.source}</Badge>
				</Card.Header>
				<Card.Content>
					<SleepHypnogram
						stages={activeSleepNight.stages}
						startTime={activeSleepNight.start_time}
						endTime={activeSleepNight.end_time}
					/>
				</Card.Content>
			</Card.Root>
		{/if}

		<Card.Root>
			<Card.Header>
				<Card.Title>Sleep Log</Card.Title>
			</Card.Header>
			<Card.Content>
				<Table.Root class="tabular-nums">
					<Table.Header>
						<Table.Row>
							<Table.Head>Date</Table.Head>
							<Table.Head class="text-right">Asleep</Table.Head>
							<Table.Head class="text-right">Deep</Table.Head>
							<Table.Head class="text-right">REM</Table.Head>
							<Table.Head class="text-right">Light</Table.Head>
							<Table.Head class="text-right">Awake</Table.Head>
							<Table.Head class="text-right">Eff</Table.Head>
							<Table.Head>Source</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each data.sleep.sessions.slice(0, 21) as n}
							<Table.Row
								class="cursor-pointer {activeSleepNight?.date === n.date ? 'bg-muted/70' : ''}"
								onclick={() => {
									selectedSleepDate = n.date;
								}}
							>
								<Table.Cell class="font-medium">{n.date}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.duration_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.deep_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.rem_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.light_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.awake_sec)}</Table.Cell>
								<Table.Cell class="text-right">{n.efficiency_pct !== null ? `${n.efficiency_pct}%` : '—'}</Table.Cell>
								<Table.Cell><Badge variant="outline">{n.source}</Badge></Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</Card.Content>
		</Card.Root>

	{:else if data.tab === 'vitals'}
		<section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Avg Resting HR</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.vitals.range_avg_rhr ?? '—'} <span class="text-sm font-medium text-muted-foreground">bpm</span></p>
					<p class="text-xs text-muted-foreground tabular-nums">7d avg: {data.summary.vitals.rhr_7d ?? '—'} bpm</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">Avg HRV</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.vitals.range_avg_hrv ?? '—'} <span class="text-sm font-medium text-muted-foreground">ms</span></p>
					<p class="text-xs text-muted-foreground tabular-nums">7d avg: {data.summary.vitals.hrv_7d ?? '—'} ms</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">SpO₂ &amp; Resp Rate</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.vitals.range_avg_spo2 ?? '—'}%</p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.summary.vitals.range_avg_resp_rate ?? '—'} br/min avg</p>
				</Card.Content>
			</Card.Root>
			<Card.Root>
				<Card.Content class="space-y-1">
					<p class="text-xs font-medium text-muted-foreground">VO₂ Max &amp; Weight</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.vitals.range_avg_vo2 ?? '—'}</p>
					<p class="text-xs text-muted-foreground tabular-nums">
						{#if data.summary.vitals.latest_weight_kg !== null}{data.summary.vitals.latest_weight_kg} kg latest{:else}No weight logged{/if}
					</p>
				</Card.Content>
			</Card.Root>
		</section>

		<section class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header>
					<Card.Title>Resting Heart Rate</Card.Title>
					<Card.Description>Beats per minute</Card.Description>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={[{ key: 'rhr', label: 'RHR', color: 'var(--chart-5)', values: dailyPts.map((p) => p.resting_hr), format: (v) => `${Math.round(v)} bpm` }]}
					/>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header>
					<Card.Title>HRV (RMSSD / SDNN)</Card.Title>
					<Card.Description>Milliseconds</Card.Description>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={[{ key: 'hrv', label: 'HRV', color: 'var(--chart-2)', values: dailyPts.map((p) => p.hrv_ms), format: (v) => `${v.toFixed(1)} ms` }]}
					/>
				</Card.Content>
			</Card.Root>
		</section>

		<section class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header>
					<Card.Title>VO₂ Max</Card.Title>
					<Card.Description>mL/kg/min estimate</Card.Description>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={[{ key: 'vo2', label: 'VO₂ max', color: 'var(--chart-3)', values: dailyPts.map((p) => p.vo2_max), format: (v) => v.toFixed(1) }]}
					/>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header>
					<Card.Title>Active Calories</Card.Title>
					<Card.Description>Daily kcal burn (last 30d)</Card.Description>
				</Card.Header>
				<Card.Content>
					<BarChart
						data={dailyPts.slice(-30).map((p) => ({
							label: p.date.slice(5),
							value: p.active_kcal ?? 0,
							sub: p.total_kcal ? `${p.total_kcal.toLocaleString('en-US')} total kcal` : undefined
						}))}
						color="var(--chart-4)"
						unitLabel="kcal"
					/>
				</Card.Content>
			</Card.Root>
		</section>

	{:else if data.tab === 'workouts'}
		<Card.Root>
			<Card.Header class="flex flex-wrap items-start justify-between gap-3 sm:flex-row">
				<div class="space-y-1">
					<Card.Title>All Workouts ({filteredWorkouts.length})</Card.Title>
					<Card.Description>Deduplicated across sources when viewing "all"; click a workout to compare sensors</Card.Description>
				</div>
				<div class="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Filter by workout type">
					{#each workoutTypes as t}
						<button
							type="button"
							class="cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors {workoutTypeFilter === t ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}"
							onclick={() => (workoutTypeFilter = t)}
						>{t}</button>
					{/each}
				</div>
			</Card.Header>
			<Card.Content>
				<Table.Root class="tabular-nums">
					<Table.Header>
						<Table.Row>
							<Table.Head>Date</Table.Head>
							<Table.Head>Type</Table.Head>
							<Table.Head class="text-right">Distance</Table.Head>
							<Table.Head class="text-right">Duration</Table.Head>
							<Table.Head class="text-right">Pace</Table.Head>
							<Table.Head class="text-right">Avg / Max HR</Table.Head>
							<Table.Head class="text-right">Elev</Table.Head>
							<Table.Head class="text-right">Cadence</Table.Head>
							<Table.Head class="text-right">kcal</Table.Head>
							<Table.Head>Source</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each filteredWorkouts as w}
							<Table.Row>
								<Table.Cell>
									<a href="/dash/workouts/{encodeURIComponent(w.id)}" class="font-medium text-foreground hover:underline">{w.date}</a>
								</Table.Cell>
								<Table.Cell><Badge variant="secondary">{w.type}</Badge></Table.Cell>
								<Table.Cell class="text-right">{w.distance_m > 0 ? `${fmtDist(w.distance_m, unit, 2)} ${unit}` : '—'}</Table.Cell>
								<Table.Cell class="text-right">{fmtClock(w.duration_sec)}</Table.Cell>
								<Table.Cell class="text-right">{w.distance_m >= 500 ? fmtPace(w.avg_pace_sec_per_km, unit) : '—'}</Table.Cell>
								<Table.Cell class="text-right">{w.avg_hr ? `${w.avg_hr}` : '—'}{w.max_hr ? ` / ${w.max_hr}` : ''}</Table.Cell>
								<Table.Cell class="text-right">{w.elevation_m ? `${Math.round(w.elevation_m)} m` : '—'}</Table.Cell>
								<Table.Cell class="text-right">{w.avg_cadence ? `${w.avg_cadence} spm` : '—'}</Table.Cell>
								<Table.Cell class="text-right">{w.calories_kcal ?? '—'}</Table.Cell>
								<Table.Cell>
									<div class="flex flex-wrap gap-1">
										{#each w.sources as src}
											<Badge variant="outline">{src}</Badge>
										{/each}
									</div>
								</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</Card.Content>
		</Card.Root>
	{/if}
{/if}
