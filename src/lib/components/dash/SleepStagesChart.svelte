<script lang="ts">
	import { topRoundedBarPath } from './chart-utils';

	interface Night {
		date: string;
		duration_sec: number;
		deep_sec: number;
		rem_sec: number;
		light_sec: number;
		awake_sec: number;
		efficiency_pct: number | null;
	}

	let {
		nights = [],
		selectedDate = null,
		height = 230,
		onSelect = (_date: string) => {}
	}: {
		nights: Night[];
		selectedDate?: string | null;
		height?: number;
		onSelect?: (date: string) => void;
	} = $props();

	const uid = $props.id();
	let hoverIdx = $state<number | null>(null);

	const ordered = $derived([...nights].sort((a, b) => a.date.localeCompare(b.date)));
	const W = 640;
	const padL = 36;
	const padR = 12;
	const padT = 14;
	const padB = 28;
	const plotW = W - padL - padR;
	const plotH = $derived(height - padT - padB);

	const maxHours = $derived.by(() => {
		const m = Math.max(9, ...ordered.map((n) => (n.deep_sec + n.rem_sec + n.light_sec + n.awake_sec) / 3600));
		return Math.ceil(m);
	});
	const step = $derived(ordered.length > 0 ? plotW / ordered.length : plotW);
	const barW = $derived(Math.max(4, Math.min(26, step * 0.72)));
	const labelEvery = $derived(Math.max(1, Math.ceil(ordered.length / 8)));
	const fmtH = (sec: number) => `${Math.floor(sec / 3600)}h ${Math.round((sec % 3600) / 60)}m`;

	const guideLines = $derived(
		[0, 4, 8, maxHours]
			.filter((v, idx, arr) => v <= maxHours && arr.indexOf(v) === idx)
			.map((h) => ({ h, y: padT + plotH - (h / maxHours) * plotH }))
	);

	const bars = $derived(
		ordered.map((n, i) => {
			const cx = padL + i * step + step / 2;
			const x = cx - barW / 2;
			const deepH = (n.deep_sec / 3600 / maxHours) * plotH;
			const remH = (n.rem_sec / 3600 / maxHours) * plotH;
			const lightH = (n.light_sec / 3600 / maxHours) * plotH;
			const awakeH = (n.awake_sec / 3600 / maxHours) * plotH;
			const yDeep = padT + plotH - deepH;
			const yRem = yDeep - remH;
			const yLight = yRem - lightH;
			const yAwake = yLight - awakeH;
			const totalH = deepH + remH + lightH + awakeH;
			return {
				n,
				i,
				slotX: padL + i * step,
				cx,
				x,
				deepH,
				remH,
				lightH,
				awakeH,
				totalH,
				yDeep,
				yRem,
				yLight,
				yAwake,
				clipId: `sc-${uid}-${i}`,
				clipPathD: topRoundedBarPath(x, yAwake, barW, totalH, 3),
				isSel: selectedDate === n.date
			};
		})
	);
	const hovered = $derived(hoverIdx !== null ? ordered[hoverIdx] ?? null : null);
	const hoverLeftPct = $derived(
		hoverIdx !== null ? Math.min(84, Math.max(16, ((padL + hoverIdx * step + step / 2) / W) * 100)) : 50
	);
</script>

{#if ordered.length === 0}
	<div class="py-8 text-center text-sm text-muted-foreground">No sleep sessions recorded yet.</div>
{:else}
	<div class="relative w-full min-w-0" onmouseleave={() => (hoverIdx = null)} role="group" aria-label="Sleep stages chart">
		<svg viewBox="0 0 {W} {height}" class="block h-auto w-full overflow-visible">
			<defs>
				{#each bars as b}
					{#if b.clipPathD}
						<clipPath id={b.clipId}>
							<path d={b.clipPathD} />
						</clipPath>
					{/if}
				{/each}
			</defs>

			{#each guideLines as g}
				<line
					x1={padL}
					x2={W - padR}
					y1={g.y}
					y2={g.y}
					stroke={g.h === 8 ? 'var(--foreground)' : 'var(--border)'}
					stroke-opacity={g.h === 8 ? 0.45 : 1}
					stroke-dasharray={g.h === 0 ? 'none' : g.h === 8 ? '5 4' : '3 3'}
				/>
				<text x={padL - 8} y={g.y + 4} text-anchor="end" font-size="11" fill="var(--muted-foreground)">{g.h}h</text>
			{/each}

			{#each bars as b}
				<g
					class="cursor-pointer"
					onmouseenter={() => (hoverIdx = b.i)}
					onclick={() => onSelect(b.n.date)}
					onkeydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							onSelect(b.n.date);
						}
					}}
					tabindex="0"
					role="button"
					aria-label="Sleep {b.n.date}: {fmtH(b.n.duration_sec)}"
				>
					<rect x={b.slotX} y={padT} width={step} height={plotH} fill="transparent" />
					<g clip-path={b.clipPathD ? `url(#${b.clipId})` : undefined} opacity={hoverIdx !== null && hoverIdx !== b.i ? 0.35 : 1}>
						<rect x={b.x} y={b.yDeep} width={barW} height={b.deepH} fill="var(--sleep-deep)" />
						<rect x={b.x} y={b.yRem} width={barW} height={b.remH} fill="var(--sleep-rem)" />
						<rect x={b.x} y={b.yLight} width={barW} height={b.lightH} fill="var(--sleep-light)" />
						<rect x={b.x} y={b.yAwake} width={barW} height={b.awakeH} fill="var(--sleep-awake)" />
					</g>
					{#if b.isSel && b.clipPathD}
						<path d={topRoundedBarPath(b.x - 1.5, b.yAwake - 1.5, barW + 3, b.totalH + 3, 4)} fill="none" stroke="var(--foreground)" stroke-width="1.5" />
					{/if}
					{#if b.i % labelEvery === 0 || b.i === ordered.length - 1}
						<text x={b.cx} y={height - 8} text-anchor="middle" font-size="11" fill="var(--muted-foreground)">
							{b.n.date.slice(5)}
						</text>
					{/if}
				</g>
			{/each}
		</svg>

		{#if hovered}
			<div
				class="pointer-events-none absolute top-1.5 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-2 text-xs leading-snug text-popover-foreground tabular-nums shadow-md"
				style="left:{hoverLeftPct}%;"
			>
				<div class="mb-0.5 font-semibold">{hovered.date} · {fmtH(hovered.duration_sec)}</div>
				<div class="text-muted-foreground">Deep {fmtH(hovered.deep_sec)} · REM {fmtH(hovered.rem_sec)}</div>
				<div class="text-muted-foreground">Light {fmtH(hovered.light_sec)} · Awake {fmtH(hovered.awake_sec)}</div>
				{#if hovered.efficiency_pct !== null}
					<div class="mt-0.5">Efficiency {hovered.efficiency_pct}%</div>
				{/if}
			</div>
		{/if}
	</div>
{/if}
