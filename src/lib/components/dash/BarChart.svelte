<script lang="ts">
	import { niceScale, topRoundedBarPath } from './chart-utils';

	interface Datum {
		label: string;
		value: number;
		sub?: string;
	}

	let {
		data = [],
		height = 220,
		color = 'var(--chart-1)',
		unitLabel = '',
		formatValue = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 })
	}: {
		data: Datum[];
		height?: number;
		color?: string;
		unitLabel?: string;
		formatValue?: (v: number) => string;
	} = $props();

	let hoverIdx = $state<number | null>(null);

	const W = 640;
	const padL = 48;
	const padR = 12;
	const padT = 14;
	const padB = 28;
	const plotW = W - padL - padR;
	const plotH = $derived(height - padT - padB);

	const scale = $derived.by(() => {
		const rawMax = Math.max(0, ...data.map((d) => d.value));
		return niceScale(0, rawMax > 0 ? rawMax : 10, 4);
	});
	const tickDecimals = $derived(scale.step < 1 ? 1 : 0);

	const ticks = $derived(
		scale.ticks.map((v) => ({
			v,
			y: padT + plotH - (v / Math.max(1e-6, scale.max)) * plotH,
			label: v.toLocaleString('en-US', { maximumFractionDigits: tickDecimals })
		}))
	);
	const step = $derived(data.length > 0 ? plotW / data.length : plotW);
	const barW = $derived(Math.max(4, Math.min(28, step * 0.68)));
	const labelEvery = $derived(Math.max(1, Math.ceil(data.length / 8)));
	const bars = $derived(
		data.map((d, i) => {
			const bh = Math.max(d.value > 0 ? 2 : 0, (d.value / Math.max(1e-6, scale.max)) * plotH);
			const cx = padL + i * step + step / 2;
			const x = cx - barW / 2;
			const y = padT + plotH - bh;
			return {
				d,
				i,
				bh,
				cx,
				x,
				y,
				slotX: padL + i * step,
				path: bh > 0 ? topRoundedBarPath(x, y, barW, bh, 3.5) : ''
			};
		})
	);
	const hovered = $derived(hoverIdx !== null ? data[hoverIdx] ?? null : null);
	const hoverLeftPct = $derived(
		hoverIdx !== null ? Math.min(86, Math.max(14, ((padL + hoverIdx * step + step / 2) / W) * 100)) : 50
	);
</script>

{#if data.length === 0}
	<div class="py-8 text-center text-sm text-muted-foreground">No data in this range.</div>
{:else}
	<div class="relative w-full min-w-0" onmouseleave={() => (hoverIdx = null)} role="group" aria-label="Bar chart">
		<svg viewBox="0 0 {W} {height}" class="block h-auto w-full overflow-visible">
			{#each ticks as t}
				<line x1={padL} x2={W - padR} y1={t.y} y2={t.y} stroke="var(--border)" stroke-dasharray={t.v === 0 ? 'none' : '3 3'} />
				<text x={padL - 8} y={t.y + 4} text-anchor="end" font-size="11" fill="var(--muted-foreground)">
					{t.label}
				</text>
			{/each}

			{#each bars as b}
				<g onmouseenter={() => (hoverIdx = b.i)} role="img" aria-label="{b.d.label}: {formatValue(b.d.value)} {unitLabel}">
					<rect x={b.slotX} y={padT} width={step} height={plotH} fill="transparent" />
					{#if b.path}
						<path
							d={b.path}
							fill={color}
							opacity={hoverIdx === null || hoverIdx === b.i ? 0.94 : 0.35}
						/>
					{/if}
					{#if b.i % labelEvery === 0 || b.i === data.length - 1}
						<text x={b.cx} y={height - 8} text-anchor="middle" font-size="11" fill="var(--muted-foreground)">
							{b.d.label}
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
				<div class="font-semibold">{hovered.label}</div>
				<div>{formatValue(hovered.value)}{unitLabel ? ` ${unitLabel}` : ''}</div>
				{#if hovered.sub}
					<div class="text-muted-foreground">{hovered.sub}</div>
				{/if}
			</div>
		{/if}
	</div>
{/if}
