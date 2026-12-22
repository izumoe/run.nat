<script lang="ts">
	import type { SleepStageInterval, SleepStageType } from '#lib/server/db/types';

	let {
		stages = [],
		startTime,
		endTime,
		windowStartMs,
		windowEndMs
	}: {
		stages: SleepStageInterval[];
		startTime: string;
		endTime: string;
		windowStartMs?: number;
		windowEndMs?: number;
	} = $props();

	let hoverIdx = $state<number | null>(null);

	const W = 640;
	const H = 164;
	const padL = 52;
	const padR = 14;
	const padT = 14;
	const padB = 26;
	const plotW = W - padL - padR;

	const lanes: Array<{ type: SleepStageType; label: string; y: number; color: string }> = [
		{ type: 'awake', label: 'Awake', y: padT + 6, color: 'var(--sleep-awake)' },
		{ type: 'rem', label: 'REM', y: padT + 38, color: 'var(--sleep-rem)' },
		{ type: 'light', label: 'Light', y: padT + 70, color: 'var(--sleep-light)' },
		{ type: 'deep', label: 'Deep', y: padT + 102, color: 'var(--sleep-deep)' }
	];
	const laneMap = new Map(lanes.map((l) => [l.type, l]));

	const t0 = $derived(typeof windowStartMs === 'number' && Number.isFinite(windowStartMs) ? windowStartMs : Date.parse(startTime));
	const t1 = $derived(typeof windowEndMs === 'number' && Number.isFinite(windowEndMs) ? windowEndMs : Date.parse(endTime));
	const span = $derived(Math.max(1, t1 - t0));
	const fmtClockUtc = (isoOrMs: string | number) => {
		const d = new Date(typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs));
		return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
	};

	const segments = $derived(
		stages
			.map((seg, i) => {
				const lane = laneMap.get(seg.stage);
				if (!lane) return null;
				const sMs = Date.parse(seg.start_time);
				const eMs = Date.parse(seg.end_time);
				const x = padL + ((sMs - t0) / span) * plotW;
				const w = Math.max(2, ((eMs - sMs) / span) * plotW);
				const nextLane = i < stages.length - 1 ? laneMap.get(stages[i + 1].stage) : undefined;
				const connector =
					nextLane && nextLane.type !== lane.type
						? { x: x + w, y1: Math.min(lane.y, nextLane.y) + 11, y2: Math.max(lane.y, nextLane.y) + 11 }
						: null;
				return {
					idx: i,
					x,
					cx: x + w / 2,
					y: lane.y,
					w,
					label: lane.label,
					color: lane.color,
					rangeText: `${fmtClockUtc(sMs)}–${fmtClockUtc(eMs)} UTC`,
					durationMin: Math.max(1, Math.round(seg.duration_sec / 60)),
					connector
				};
			})
			.filter((s): s is NonNullable<typeof s> => s !== null)
	);

	const hovered = $derived(hoverIdx !== null ? segments.find((s) => s.idx === hoverIdx) ?? null : null);
	const hoverLeftPct = $derived(
		hovered ? Math.min(82, Math.max(18, (hovered.cx / W) * 100)) : 50
	);
</script>

{#if stages.length === 0}
	<div class="py-8 text-center text-sm text-muted-foreground">No stage intervals recorded for this night.</div>
{:else}
	<div class="relative w-full min-w-0" onmouseleave={() => (hoverIdx = null)} role="group" aria-label="Sleep hypnogram">
		<svg viewBox="0 0 {W} {H}" class="block h-auto w-full overflow-visible" role="img" aria-label="Sleep hypnogram">
			{#each lanes as lane}
				<line x1={padL} x2={W - padR} y1={lane.y + 11} y2={lane.y + 11} stroke="var(--border)" stroke-dasharray="2 4" />
				<text x={padL - 8} y={lane.y + 15} text-anchor="end" font-size="11" fill="var(--muted-foreground)">
					{lane.label}
				</text>
			{/each}

			{#each segments as seg}
				<rect
					x={seg.x}
					y={seg.y}
					width={seg.w}
					height="22"
					rx="3"
					fill={seg.color}
					opacity={hoverIdx === null || hoverIdx === seg.idx ? 1 : 0.45}
					class="cursor-pointer transition-opacity"
					onmouseenter={() => (hoverIdx = seg.idx)}
					role="img"
					aria-label="{seg.label}: {seg.rangeText} ({seg.durationMin}m)"
				/>
				{#if seg.connector}
					<line
						x1={seg.connector.x}
						x2={seg.connector.x}
						y1={seg.connector.y1}
						y2={seg.connector.y2}
						stroke="var(--border)"
						stroke-width="1"
						opacity={hoverIdx === null ? 1 : 0.45}
					/>
				{/if}
			{/each}

			{#each [0, 0.25, 0.5, 0.75, 1] as frac}
				<text
					x={padL + frac * plotW}
					y={H - 6}
					text-anchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
					font-size="11"
					fill="var(--muted-foreground)"
				>
					{fmtClockUtc(t0 + frac * span)}
				</text>
			{/each}
		</svg>

		{#if hovered}
			<div
				class="pointer-events-none absolute top-1 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-2 text-xs leading-snug text-popover-foreground tabular-nums shadow-md"
				style="left:{hoverLeftPct}%;"
			>
				<div class="flex items-center gap-1.5 font-semibold">
					<span class="inline-block size-2 rounded-full" style="background:{hovered.color};"></span>
					<span>{hovered.label}</span>
				</div>
				<div class="text-muted-foreground">{hovered.rangeText}</div>
				<div>{hovered.durationMin} min</div>
			</div>
		{/if}
	</div>
{/if}
