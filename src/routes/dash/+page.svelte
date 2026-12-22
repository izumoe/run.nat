<script lang="ts">
	import { goto } from '$app/navigation';
	import BarChart from '#lib/components/dash/BarChart.svelte';
	import { sourceChartColor } from '#lib/components/dash/chart-utils';
	import LineChart from '#lib/components/dash/LineChart.svelte';
	import SleepHypnogram from '#lib/components/dash/SleepHypnogram.svelte';
	import SleepStagesChart from '#lib/components/dash/SleepStagesChart.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { formatSourceLabel, sourceHrvScale } from '#lib/sources';
	import { fmtClock, fmtDist, fmtPace } from '#lib/stats';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type WorkoutSortCol =
		| 'date'
		| 'type'
		| 'distance_m'
		| 'duration_sec'
		| 'avg_pace_sec_per_km'
		| 'avg_hr'
		| 'elevation_m'
		| 'avg_cadence'
		| 'calories_kcal';
	type SleepSortCol =
		| 'date'
		| 'duration_sec'
		| 'deep_sec'
		| 'rem_sec'
		| 'light_sec'
		| 'awake_sec'
		| 'efficiency_pct';

	const WORKOUT_PAGE_SIZE = 25;
	const SLEEP_PAGE_SIZE = 14;

	let selectedSleepDate = $state<string | null>(null);
	let hiddenSleepSources = $state<string[]>([]);
	let hiddenVitalSources = $state<string[]>([]);
	let workoutTypeFilter = $state<string>('all');
	let workoutSortCol = $state<WorkoutSortCol>('date');
	let workoutSortDir = $state<'asc' | 'desc'>('desc');
	let workoutPage = $state(0);

	let sleepSortCol = $state<SleepSortCol>('date');
	let sleepSortDir = $state<'asc' | 'desc'>('desc');
	let sleepPage = $state(0);

	function selectSleepNight(date: string) {
		selectedSleepDate = date;
		hiddenSleepSources = [];
	}

	function toggleSleepSource(src: string) {
		hiddenSleepSources = hiddenSleepSources.includes(src)
			? hiddenSleepSources.filter((s) => s !== src)
			: [...hiddenSleepSources, src];
	}

	function toggleVitalSource(src: string) {
		hiddenVitalSources = hiddenVitalSources.includes(src)
			? hiddenVitalSources.filter((s) => s !== src)
			: [...hiddenVitalSources, src];
	}

	const querySource = $derived(data.authed ? data.query.source : '');
	$effect(() => {
		void querySource;
		hiddenVitalSources = [];
	});

	$effect(() => {
		if (data.authed && data.selectedNight) {
			selectedSleepDate = data.selectedNight;
			hiddenSleepSources = [];
		}
	});

	const activeSleepNight = $derived.by(() => {
		if (!data.authed) return null;
		const wanted = selectedSleepDate ?? data.selectedNight;
		if (wanted) {
			const match = data.sleep.sessions.find((s) => s.date === wanted);
			if (match) return match;
		}
		return data.sleep.sessions[0] ?? null;
	});

	const hypnogramOptions = $derived(
		activeSleepNight
			? [activeSleepNight, ...activeSleepNight.siblings]
					.sort((a, b) => a.source.localeCompare(b.source))
					.map((opt, idx) => ({ ...opt, color: sourceChartColor(opt.source, idx) }))
			: []
	);

	const visibleHypnogramSessions = $derived(
		hypnogramOptions.filter((o) => !hiddenSleepSources.includes(o.source))
	);

	const hypnogramWindowStartMs = $derived(
		visibleHypnogramSessions.length > 0
			? Math.min(...visibleHypnogramSessions.map((o) => Date.parse(o.start_time)))
			: undefined
	);

	const hypnogramWindowEndMs = $derived(
		visibleHypnogramSessions.length > 0
			? Math.max(...visibleHypnogramSessions.map((o) => Date.parse(o.end_time)))
			: undefined
	);

	const vitalOverlaySources = $derived.by(() => {
		if (!data.authed || data.query.source !== 'all') return [];
		const keys = Object.keys(data.daily.vitalsBySource);
		return keys.length > 1 ? keys.map((src, idx) => ({ source: src, color: sourceChartColor(src, idx) })) : [];
	});

	const rhrOverlaySeries = $derived.by(() => {
		if (!data.authed) return [];
		if (vitalOverlaySources.length > 1) {
			return vitalOverlaySources
				.filter((s) => data.daily.vitalsBySource[s.source]?.resting_hr.some((v) => v !== null))
				.filter((s) => !hiddenVitalSources.includes(s.source))
				.map((s) => ({
					key: `rhr-${s.source}`,
					label: formatSourceLabel(s.source),
					color: s.color,
					maxGap: 5,
					values: data.daily.vitalsBySource[s.source].resting_hr,
					tickFormat: (v: number) => String(Math.round(v)),
					format: (v: number) => `${Math.round(v)} bpm`
				}));
		}
		return [
			{
				key: 'rhr',
				label: 'RHR',
				color: 'var(--chart-5)',
				values: data.daily.points.map((p) => p.resting_hr),
				tickFormat: (v: number) => String(Math.round(v)),
				format: (v: number) => `${Math.round(v)} bpm`
			}
		];
	});

	const hrvOverlaySeries = $derived.by(() => {
		if (!data.authed) return [];
		if (vitalOverlaySources.length > 1) {
			return vitalOverlaySources
				.filter((s) => data.daily.vitalsBySource[s.source]?.hrv_ms.some((v) => v !== null))
				.filter((s) => !hiddenVitalSources.includes(s.source))
				.map((s) => {
					const scale = sourceHrvScale(s.source);
					const label = scale ? `${formatSourceLabel(s.source)} (${scale})` : formatSourceLabel(s.source);
					return {
						key: `hrv-${s.source}`,
						label,
						color: s.color,
						maxGap: 5,
						values: data.daily.vitalsBySource[s.source].hrv_ms,
						tickFormat: (v: number) => String(Math.round(v)),
						format: (v: number) => `${v.toFixed(1)} ms`
					};
				});
		}
		return [
			{
				key: 'hrv',
				label: 'HRV',
				color: 'var(--chart-2)',
				values: data.daily.points.map((p) => p.hrv_ms),
				tickFormat: (v: number) => String(Math.round(v)),
				format: (v: number) => `${v.toFixed(1)} ms`
			}
		];
	});

	const vo2OverlaySeries = $derived.by(() => {
		if (!data.authed) return [];
		if (vitalOverlaySources.length > 1) {
			return vitalOverlaySources
				.filter((s) => data.daily.vitalsBySource[s.source]?.vo2_max.some((v) => v !== null))
				.filter((s) => !hiddenVitalSources.includes(s.source))
				.map((s) => ({
					key: `vo2-${s.source}`,
					label: formatSourceLabel(s.source),
					color: s.color,
					maxGap: 5,
					values: data.daily.vitalsBySource[s.source].vo2_max,
					tickFormat: (v: number) => v.toFixed(1),
					format: (v: number) => v.toFixed(1)
				}));
		}
		return [
			{
				key: 'vo2',
				label: 'VO₂ max',
				color: 'var(--chart-3)',
				values: data.daily.points.map((p) => p.vo2_max),
				tickFormat: (v: number) => v.toFixed(1),
				format: (v: number) => v.toFixed(1)
			}
		];
	});

	const fmtUtcClock = (iso: string) => iso.slice(11, 16);

	const filterHref = (
		overrides: Partial<{ range: string; unit: string; source: string; tab: string; night: string }>
	) => {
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
		if (overrides.night) sp.set('night', overrides.night);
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
		if (val === null || val === 0) return { text: 'flat vs 30d', cls: 'text-muted-foreground' };
		const arrow = val > 0 ? '↑' : '↓';
		const sign = val > 0 ? '+' : '';
		const good = invertGood ? val < 0 : val > 0;
		return {
			text: `${arrow} ${sign}${val}${suffix} vs 30d`,
			cls: good ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'font-medium text-destructive'
		};
	};

	function compareNullable(a: number | string | null | undefined, b: number | string | null | undefined, dir: 'asc' | 'desc'): number {
		const aNull = a === null || a === undefined;
		const bNull = b === null || b === undefined;
		if (aNull && bNull) return 0;
		if (aNull) return 1;
		if (bNull) return -1;
		const cmp = typeof a === 'string' && typeof b === 'string' ? a.localeCompare(b) : Number(a) - Number(b);
		return dir === 'asc' ? cmp : -cmp;
	}

	function toggleWorkoutSort(col: WorkoutSortCol) {
		if (workoutSortCol === col) {
			workoutSortDir = workoutSortDir === 'asc' ? 'desc' : 'asc';
		} else {
			workoutSortCol = col;
			workoutSortDir = col === 'type' || col === 'avg_pace_sec_per_km' ? 'asc' : 'desc';
		}
		workoutPage = 0;
	}

	function toggleSleepSort(col: SleepSortCol) {
		if (sleepSortCol === col) {
			sleepSortDir = sleepSortDir === 'asc' ? 'desc' : 'asc';
		} else {
			sleepSortCol = col;
			sleepSortDir = 'desc';
		}
		sleepPage = 0;
	}

	const workoutSortArrow = (col: WorkoutSortCol) => (workoutSortCol === col ? (workoutSortDir === 'asc' ? ' ▲' : ' ▼') : '');
	const sleepSortArrow = (col: SleepSortCol) => (sleepSortCol === col ? (sleepSortDir === 'asc' ? ' ▲' : ' ▼') : '');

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

	const sortedWorkouts = $derived(
		[...filteredWorkouts].sort((a, b) => compareNullable(a[workoutSortCol], b[workoutSortCol], workoutSortDir))
	);
	const workoutTotalPages = $derived(Math.max(1, Math.ceil(sortedWorkouts.length / WORKOUT_PAGE_SIZE)));
	const pagedWorkouts = $derived(
		sortedWorkouts.slice(workoutPage * WORKOUT_PAGE_SIZE, (workoutPage + 1) * WORKOUT_PAGE_SIZE)
	);
	const workoutStartIdx = $derived(sortedWorkouts.length === 0 ? 0 : workoutPage * WORKOUT_PAGE_SIZE + 1);
	const workoutEndIdx = $derived(Math.min(sortedWorkouts.length, (workoutPage + 1) * WORKOUT_PAGE_SIZE));

	const sortedSleep = $derived.by(() => {
		if (!data.authed) return [];
		return [...data.sleep.sessions].sort((a, b) => compareNullable(a[sleepSortCol], b[sleepSortCol], sleepSortDir));
	});
	const sleepTotalPages = $derived(Math.max(1, Math.ceil(sortedSleep.length / SLEEP_PAGE_SIZE)));
	const pagedSleep = $derived(sortedSleep.slice(sleepPage * SLEEP_PAGE_SIZE, (sleepPage + 1) * SLEEP_PAGE_SIZE));
	const sleepStartIdx = $derived(sortedSleep.length === 0 ? 0 : sleepPage * SLEEP_PAGE_SIZE + 1);
	const sleepEndIdx = $derived(Math.min(sortedSleep.length, (sleepPage + 1) * SLEEP_PAGE_SIZE));

	const unit = $derived(data.authed ? data.query.unit : 'km');
	const dailyPts = $derived(data.authed ? data.daily.points : []);
	const dailyLabels = $derived(dailyPts.map((p) => p.date.slice(5)));
	const rhrDelta = $derived(data.authed ? fmtDelta(data.summary.vitals.rhr_delta, ' bpm', true) : { text: '', cls: '' });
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
			<p class="mt-0.5 text-xs text-muted-foreground tabular-nums">
				{data.summary.from} – {data.summary.to}
				{#if data.summary.source !== 'all'} · source: {formatSourceLabel(data.summary.source)}{/if}
				· {data.summary.totals.days} days
			</p>
		</div>

		<div class="no-print flex flex-wrap items-center gap-2">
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
						>{formatSourceLabel(src)}</a>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#if data.tab === 'overview'}
		<section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Distance &amp; Runs</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDist(data.summary.totals.distance_m, unit, 1)} <span class="text-sm font-medium text-muted-foreground">{unit}</span></p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.summary.totals.runs} runs · {data.summary.totals.workouts} workouts · streak {data.summary.consistency.streak}d</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Avg Daily Steps</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.totals.avg_daily_steps.toLocaleString('en-US')}</p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.summary.totals.avg_daily_azm} AZM/day · {(data.summary.totals.steps / 1000).toFixed(0)}k total</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Sleep Avg (7d)</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDurationHM(data.summary.sleep.sleep_7d_sec ?? data.summary.sleep.avg_duration_sec)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">
						{#if data.summary.sleep.avg_efficiency_pct !== null}{data.summary.sleep.avg_efficiency_pct}% eff · {/if}
						<span class={sleepDelta.cls}>{sleepDelta.text}</span>
					</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Resting HR (7d)</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">
						{data.summary.vitals.rhr_7d ?? data.summary.vitals.range_avg_rhr ?? '—'} <span class="text-sm font-medium text-muted-foreground">bpm</span>
					</p>
					<p class="text-xs text-muted-foreground tabular-nums">
						HRV {data.summary.vitals.hrv_7d ?? data.summary.vitals.range_avg_hrv ?? '—'} ms · <span class={rhrDelta.cls}>{rhrDelta.text}</span>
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
				<Card.Header>
					<Card.Title>Sleep Stages</Card.Title>
					<Card.Description>Recent 28 nights (dashed line = 8h target)</Card.Description>
					<Card.Action class="no-print">
						<Button variant="ghost" size="sm" href={filterHref({ tab: 'sleep' })}>View →</Button>
					</Card.Action>
				</Card.Header>
				<Card.Content>
					<div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-deep);"></span>Deep</span>
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-rem);"></span>REM</span>
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-light);"></span>Light</span>
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-awake);"></span>Awake</span>
					</div>
					<SleepStagesChart
						nights={data.sleep.sessions.slice(0, 28)}
						onSelect={(d) => {
							void goto(filterHref({ tab: 'sleep', night: d }));
						}}
					/>
				</Card.Content>
			</Card.Root>
		</section>

		<section class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header>
					<Card.Title>Recovery Trend</Card.Title>
					<Card.Description>Resting heart rate (left) vs HRV ms (right)</Card.Description>
					<Card.Action>
						<div class="flex items-center gap-3 text-xs text-muted-foreground">
							<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--chart-5);"></span>RHR</span>
							<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--chart-2);"></span>HRV</span>
						</div>
					</Card.Action>
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={[
							{
								key: 'rhr',
								label: 'RHR',
								color: 'var(--chart-5)',
								values: dailyPts.map((p) => p.resting_hr),
								axis: 'left',
								tickFormat: (v) => String(Math.round(v)),
								format: (v) => `${Math.round(v)} bpm`
							},
							{
								key: 'hrv',
								label: 'HRV',
								color: 'var(--chart-2)',
								values: dailyPts.map((p) => p.hrv_ms),
								axis: 'right',
								tickFormat: (v) => String(Math.round(v)),
								format: (v) => `${v.toFixed(1)} ms`
							}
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
							{
								key: 'vo2',
								label: 'VO₂ max',
								color: 'var(--chart-3)',
								values: dailyPts.map((p) => p.vo2_max),
								tickFormat: (v) => v.toFixed(1),
								format: (v) => v.toFixed(1)
							}
						]}
					/>
				</Card.Content>
			</Card.Root>
		</section>

		<Card.Root>
			<Card.Header>
				<Card.Title>Recent Workouts</Card.Title>
				<Card.Description>Click any row for splits, HR zones, and telemetry curves</Card.Description>
				<Card.Action class="no-print">
					<Button variant="ghost" size="sm" href={filterHref({ tab: 'workouts' })}>All {data.workouts.total} →</Button>
				</Card.Action>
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
											<Badge variant="outline">{formatSourceLabel(src)}</Badge>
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
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Avg Time Asleep</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDurationHM(data.sleep.summary.avg_duration_sec)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.sleep.summary.nights} nights tracked</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Avg Deep</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtDurationHM(data.sleep.summary.avg_deep_sec)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">REM {fmtDurationHM(data.sleep.summary.avg_rem_sec)} · Awake {fmtDurationHM(data.sleep.summary.avg_awake_sec)}</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Avg Efficiency</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.sleep.summary.avg_efficiency_pct ?? '—'}%</p>
					<p class="text-xs text-muted-foreground tabular-nums">Light avg {fmtDurationHM(data.sleep.summary.avg_light_sec)}</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Avg Bedtime (UTC)</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{fmtUtcTime(data.sleep.summary.avg_bedtime_min_utc)}</p>
					<p class="text-xs text-muted-foreground tabular-nums">Wake avg {fmtUtcTime(data.sleep.summary.avg_wake_min_utc)} UTC</p>
				</Card.Content>
			</Card.Root>
		</section>

		<Card.Root>
			<Card.Header>
				<Card.Title>Nightly Sleep Architecture</Card.Title>
				<Card.Description>Click any bar to inspect that night's hypnogram below</Card.Description>
				<Card.Action>
					<div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-deep);"></span>Deep</span>
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-rem);"></span>REM</span>
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-light);"></span>Light</span>
						<span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-[2px]" style="background:var(--sleep-awake);"></span>Awake</span>
					</div>
				</Card.Action>
			</Card.Header>
			<Card.Content>
				<SleepStagesChart
					nights={data.sleep.sessions.slice(0, 45)}
					selectedDate={activeSleepNight?.date ?? null}
					height={260}
					onSelect={(d) => {
						selectSleepNight(d);
					}}
				/>
			</Card.Content>
		</Card.Root>

		{#if activeSleepNight}
			<Card.Root>
				<Card.Header>
					<Card.Title>Hypnogram — {activeSleepNight.date}</Card.Title>
					<Card.Description>
						{#if visibleHypnogramSessions.length === 1}
							{fmtDurationHM(visibleHypnogramSessions[0].duration_sec)} asleep ·
							Deep {fmtDurationHM(visibleHypnogramSessions[0].deep_sec)} ·
							REM {fmtDurationHM(visibleHypnogramSessions[0].rem_sec)} ·
							Light {fmtDurationHM(visibleHypnogramSessions[0].light_sec)} ·
							Awake {fmtDurationHM(visibleHypnogramSessions[0].awake_sec)}
							{#if visibleHypnogramSessions[0].efficiency_pct !== null} · {visibleHypnogramSessions[0].efficiency_pct}% eff{/if}
						{:else if visibleHypnogramSessions.length > 1}
							{visibleHypnogramSessions.length} sources stacked on a shared UTC timeline · click chips to toggle
						{:else}
							Select a source chip to display its hypnogram
						{/if}
					</Card.Description>
					<Card.Action class="no-print">
						{#if hypnogramOptions.length > 1}
							<div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Toggle hypnogram sources">
								{#each hypnogramOptions as opt}
									<button
										type="button"
										aria-pressed={!hiddenSleepSources.includes(opt.source)}
										onclick={() => toggleSleepSource(opt.source)}
										class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors {!hiddenSleepSources.includes(opt.source) ? 'border-border bg-secondary text-secondary-foreground' : 'border-border/60 bg-transparent text-muted-foreground opacity-60 hover:opacity-90'}"
									>
										<span
											class="inline-block size-2 rounded-full"
											style={!hiddenSleepSources.includes(opt.source) ? `background:${opt.color};` : `border:1.5px solid ${opt.color};`}
										></span>
										<span>{formatSourceLabel(opt.source)}</span>
									</button>
								{/each}
							</div>
						{:else}
							<Badge variant="outline">{formatSourceLabel(activeSleepNight.source)}</Badge>
						{/if}
					</Card.Action>
				</Card.Header>
				<Card.Content class="space-y-4">
					{#if visibleHypnogramSessions.length === 0}
						<div class="py-8 text-center text-sm text-muted-foreground">Select a source chip above to show its hypnogram.</div>
					{:else}
						{#each visibleHypnogramSessions as ses}
							<div class="space-y-1.5">
								{#if visibleHypnogramSessions.length > 1}
									<div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
										<span class="inline-flex items-center gap-1.5 font-medium text-foreground">
											<span class="inline-block size-2 rounded-full" style="background:{ses.color};"></span>
											<span>{formatSourceLabel(ses.source)}</span>
										</span>
										<span>
											{fmtUtcClock(ses.start_time)}–{fmtUtcClock(ses.end_time)} UTC · {fmtDurationHM(ses.duration_sec)} asleep
											{#if ses.efficiency_pct !== null} · {ses.efficiency_pct}% eff{/if}
										</span>
									</div>
								{/if}
								<SleepHypnogram
									stages={ses.stages}
									startTime={ses.start_time}
									endTime={ses.end_time}
									windowStartMs={hypnogramWindowStartMs}
									windowEndMs={hypnogramWindowEndMs}
								/>
							</div>
						{/each}
					{/if}
				</Card.Content>
			</Card.Root>

			{#if activeSleepNight.siblings.length > 0}
				<Card.Root>
					<Card.Header>
						<Card.Title>Multi-Source Sleep Comparison</Card.Title>
						<Card.Description>Overlapping recordings for {activeSleepNight.date}; click a row to toggle its hypnogram track above</Card.Description>
					</Card.Header>
					<Card.Content>
						<Table.Root class="tabular-nums">
							<Table.Header>
								<Table.Row>
									<Table.Head>Source</Table.Head>
									<Table.Head>Window (UTC)</Table.Head>
									<Table.Head class="text-right">Asleep</Table.Head>
									<Table.Head class="text-right">Deep</Table.Head>
									<Table.Head class="text-right">REM</Table.Head>
									<Table.Head class="text-right">Light</Table.Head>
									<Table.Head class="text-right">Awake</Table.Head>
									<Table.Head class="text-right">Eff</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{#each hypnogramOptions as opt}
									<Table.Row
										class="cursor-pointer transition-opacity {!hiddenSleepSources.includes(opt.source) ? 'bg-muted/70' : 'opacity-65'}"
										onclick={() => toggleSleepSource(opt.source)}
									>
										<Table.Cell>
											<Badge variant={opt.source === activeSleepNight.source ? 'secondary' : 'outline'}>{formatSourceLabel(opt.source)}</Badge>
											{#if opt.source === activeSleepNight.source}
												<span class="ml-1 text-xs text-muted-foreground">(primary)</span>
											{/if}
										</Table.Cell>
										<Table.Cell>{fmtUtcClock(opt.start_time)}–{fmtUtcClock(opt.end_time)}</Table.Cell>
										<Table.Cell class="text-right">{fmtDurationHM(opt.duration_sec)}</Table.Cell>
										<Table.Cell class="text-right">{fmtDurationHM(opt.deep_sec)}</Table.Cell>
										<Table.Cell class="text-right">{fmtDurationHM(opt.rem_sec)}</Table.Cell>
										<Table.Cell class="text-right">{fmtDurationHM(opt.light_sec)}</Table.Cell>
										<Table.Cell class="text-right">{fmtDurationHM(opt.awake_sec)}</Table.Cell>
										<Table.Cell class="text-right">{opt.efficiency_pct !== null ? `${opt.efficiency_pct}%` : '—'}</Table.Cell>
									</Table.Row>
								{/each}
							</Table.Body>
						</Table.Root>
					</Card.Content>
				</Card.Root>
			{/if}
		{/if}

		<Card.Root>
			<Card.Header>
				<Card.Title>Sleep Log</Card.Title>
				<Card.Description>Click any column to sort or any row to inspect its hypnogram</Card.Description>
			</Card.Header>
			<Card.Content>
				<Table.Root class="tabular-nums">
					<Table.Header>
						<Table.Row>
							<Table.Head>
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleSleepSort('date')}>Date{sleepSortArrow('date')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleSleepSort('duration_sec')}>Asleep{sleepSortArrow('duration_sec')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleSleepSort('deep_sec')}>Deep{sleepSortArrow('deep_sec')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleSleepSort('rem_sec')}>REM{sleepSortArrow('rem_sec')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleSleepSort('light_sec')}>Light{sleepSortArrow('light_sec')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleSleepSort('awake_sec')}>Awake{sleepSortArrow('awake_sec')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleSleepSort('efficiency_pct')}>Eff{sleepSortArrow('efficiency_pct')}</button>
							</Table.Head>
							<Table.Head>Source</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each pagedSleep as n}
							<Table.Row
								class="cursor-pointer {activeSleepNight?.date === n.date ? 'bg-muted/70' : ''}"
								onclick={() => {
									selectSleepNight(n.date);
								}}
							>
								<Table.Cell class="font-medium">{n.date}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.duration_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.deep_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.rem_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.light_sec)}</Table.Cell>
								<Table.Cell class="text-right">{fmtDurationHM(n.awake_sec)}</Table.Cell>
								<Table.Cell class="text-right">{n.efficiency_pct !== null ? `${n.efficiency_pct}%` : '—'}</Table.Cell>
								<Table.Cell>
									<div class="flex flex-wrap gap-1">
										{#each n.sources as src}
											<Badge variant="outline">{formatSourceLabel(src)}</Badge>
										{/each}
									</div>
								</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>

				{#if sortedSleep.length > SLEEP_PAGE_SIZE}
					<div class="no-print flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground tabular-nums">
						<span>Showing {sleepStartIdx}–{sleepEndIdx} of {sortedSleep.length}</span>
						<div class="flex items-center gap-2">
							<Button variant="outline" size="sm" disabled={sleepPage === 0} onclick={() => (sleepPage = Math.max(0, sleepPage - 1))}>Previous</Button>
							<Button variant="outline" size="sm" disabled={sleepPage >= sleepTotalPages - 1} onclick={() => (sleepPage = Math.min(sleepTotalPages - 1, sleepPage + 1))}>Next</Button>
						</div>
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

	{:else if data.tab === 'vitals'}
		<section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Avg Resting HR</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.vitals.range_avg_rhr ?? '—'} <span class="text-sm font-medium text-muted-foreground">bpm</span></p>
					<p class="text-xs text-muted-foreground tabular-nums">7d avg: {data.summary.vitals.rhr_7d ?? '—'} bpm</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Avg HRV</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.vitals.range_avg_hrv ?? '—'} <span class="text-sm font-medium text-muted-foreground">ms</span></p>
					<p class="text-xs text-muted-foreground tabular-nums">7d avg: {data.summary.vitals.hrv_7d ?? '—'} ms</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">SpO₂ &amp; Resp Rate</p>
					<p class="text-2xl font-bold tracking-tight tabular-nums">{data.summary.vitals.range_avg_spo2 ?? '—'}%</p>
					<p class="text-xs text-muted-foreground tabular-nums">{data.summary.vitals.range_avg_resp_rate ?? '—'} br/min avg</p>
				</Card.Content>
			</Card.Root>
			<Card.Root size="sm">
				<Card.Content class="gap-1">
					<p class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">VO₂ Max &amp; Weight</p>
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
					<Card.Description>
						{vitalOverlaySources.length > 1 ? 'Beats per minute · click chips to toggle sensors' : 'Beats per minute'}
					</Card.Description>
					{#if vitalOverlaySources.length > 1}
						<Card.Action class="no-print">
							<div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Toggle vital sources">
								{#each vitalOverlaySources as vs}
									<button
										type="button"
										aria-pressed={!hiddenVitalSources.includes(vs.source)}
										onclick={() => toggleVitalSource(vs.source)}
										class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors {!hiddenVitalSources.includes(vs.source) ? 'border-border bg-secondary text-secondary-foreground' : 'border-border/60 bg-transparent text-muted-foreground opacity-60 hover:opacity-90'}"
									>
										<span
											class="inline-block size-2 rounded-full"
											style={!hiddenVitalSources.includes(vs.source) ? `background:${vs.color};` : `border:1.5px solid ${vs.color};`}
										></span>
										<span>{formatSourceLabel(vs.source)}</span>
									</button>
								{/each}
							</div>
						</Card.Action>
					{/if}
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={rhrOverlaySeries}
						emptyText={vitalOverlaySources.length > 1 ? 'Select a source chip above to show this curve.' : 'No data in this range.'}
					/>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header>
					<Card.Title>HRV (RMSSD / SDNN)</Card.Title>
					<Card.Description>
						{vitalOverlaySources.length > 1 ? 'Milliseconds · separate sensor scales overlaid' : 'Milliseconds'}
					</Card.Description>
					{#if vitalOverlaySources.length > 1}
						<Card.Action class="no-print">
							<div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Toggle HRV sources">
								{#each vitalOverlaySources as vs}
									<button
										type="button"
										aria-pressed={!hiddenVitalSources.includes(vs.source)}
										onclick={() => toggleVitalSource(vs.source)}
										class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors {!hiddenVitalSources.includes(vs.source) ? 'border-border bg-secondary text-secondary-foreground' : 'border-border/60 bg-transparent text-muted-foreground opacity-60 hover:opacity-90'}"
									>
										<span
											class="inline-block size-2 rounded-full"
											style={!hiddenVitalSources.includes(vs.source) ? `background:${vs.color};` : `border:1.5px solid ${vs.color};`}
										></span>
										<span>{formatSourceLabel(vs.source)}</span>
									</button>
								{/each}
							</div>
						</Card.Action>
					{/if}
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={hrvOverlaySeries}
						emptyText={vitalOverlaySources.length > 1 ? 'Select a source chip above to show this curve.' : 'No data in this range.'}
					/>
				</Card.Content>
			</Card.Root>
		</section>

		<section class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header>
					<Card.Title>VO₂ Max</Card.Title>
					<Card.Description>
						{vitalOverlaySources.length > 1 ? 'mL/kg/min estimate · click chips to toggle sensors' : 'mL/kg/min estimate'}
					</Card.Description>
					{#if vitalOverlaySources.length > 1}
						<Card.Action class="no-print">
							<div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Toggle VO2 max sources">
								{#each vitalOverlaySources as vs}
									<button
										type="button"
										aria-pressed={!hiddenVitalSources.includes(vs.source)}
										onclick={() => toggleVitalSource(vs.source)}
										class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors {!hiddenVitalSources.includes(vs.source) ? 'border-border bg-secondary text-secondary-foreground' : 'border-border/60 bg-transparent text-muted-foreground opacity-60 hover:opacity-90'}"
									>
										<span
											class="inline-block size-2 rounded-full"
											style={!hiddenVitalSources.includes(vs.source) ? `background:${vs.color};` : `border:1.5px solid ${vs.color};`}
										></span>
										<span>{formatSourceLabel(vs.source)}</span>
									</button>
								{/each}
							</div>
						</Card.Action>
					{/if}
				</Card.Header>
				<Card.Content>
					<LineChart
						labels={dailyLabels}
						series={vo2OverlaySeries}
						emptyText={vitalOverlaySources.length > 1 ? 'Select a source chip above to show this curve.' : 'No data in this range.'}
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
			<Card.Header>
				<Card.Title>All Workouts ({sortedWorkouts.length})</Card.Title>
				<Card.Description>Deduplicated across sources when viewing "all"; click a column to sort or a row for telemetry</Card.Description>
				<Card.Action class="no-print">
					<div class="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Filter by workout type">
						{#each workoutTypes as t}
							<button
								type="button"
								class="cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors {workoutTypeFilter === t ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}"
								onclick={() => {
									workoutTypeFilter = t;
									workoutPage = 0;
								}}
							>{t}</button>
						{/each}
					</div>
				</Card.Action>
			</Card.Header>
			<Card.Content>
				<Table.Root class="tabular-nums">
					<Table.Header>
						<Table.Row>
							<Table.Head>
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('date')}>Date{workoutSortArrow('date')}</button>
							</Table.Head>
							<Table.Head>
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('type')}>Type{workoutSortArrow('type')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('distance_m')}>Distance{workoutSortArrow('distance_m')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('duration_sec')}>Duration{workoutSortArrow('duration_sec')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('avg_pace_sec_per_km')}>Pace{workoutSortArrow('avg_pace_sec_per_km')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('avg_hr')}>Avg / Max HR{workoutSortArrow('avg_hr')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('elevation_m')}>Elev{workoutSortArrow('elevation_m')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('avg_cadence')}>Cadence{workoutSortArrow('avg_cadence')}</button>
							</Table.Head>
							<Table.Head class="text-right">
								<button type="button" class="cursor-pointer font-medium hover:text-foreground" onclick={() => toggleWorkoutSort('calories_kcal')}>kcal{workoutSortArrow('calories_kcal')}</button>
							</Table.Head>
							<Table.Head>Source</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each pagedWorkouts as w}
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
											<Badge variant="outline">{formatSourceLabel(src)}</Badge>
										{/each}
									</div>
								</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>

				{#if sortedWorkouts.length > WORKOUT_PAGE_SIZE}
					<div class="no-print flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground tabular-nums">
						<span>Showing {workoutStartIdx}–{workoutEndIdx} of {sortedWorkouts.length}</span>
						<div class="flex items-center gap-2">
							<Button variant="outline" size="sm" disabled={workoutPage === 0} onclick={() => (workoutPage = Math.max(0, workoutPage - 1))}>Previous</Button>
							<Button variant="outline" size="sm" disabled={workoutPage >= workoutTotalPages - 1} onclick={() => (workoutPage = Math.min(workoutTotalPages - 1, workoutPage + 1))}>Next</Button>
						</div>
					</div>
				{/if}
			</Card.Content>
		</Card.Root>
	{/if}
{/if}
