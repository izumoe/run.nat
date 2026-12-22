<script lang="ts">
	interface SeriesDef {
		key: string;
		label: string;
		color: string;
		values: Array<number | null>;
		axis?: 'left' | 'right';
		format?: (v: number) => string;
	}

	let {
		labels = [],
		series = [],
		height = 220,
		invertLeft = false,
		showArea = true
	}: {
		labels: string[];
		series: SeriesDef[];
		height?: number;
		invertLeft?: boolean;
		showArea?: boolean;
	} = $props();

	let hoverIdx = $state<number | null>(null);

	const W = 640;
	const hasRight = $derived(series.some((s) => s.axis === 'right'));
	const padL = 44;
	const padR = $derived(hasRight ? 42 : 14);
	const padT = 14;
	const padB = 28;
	const plotW = $derived(W - padL - padR);
	const plotH = $derived(height - padT - padB);

	function calcBounds(axis: 'left' | 'right'): [number, number] {
		const vals: number[] = [];
		for (const s of series) {
			if ((s.axis ?? 'left') !== axis) continue;
			for (const v of s.values) if (typeof v === 'number' && Number.isFinite(v)) vals.push(v);
		}
		if (vals.length === 0) return [0, 100];
		const min = Math.min(...vals);
		const max = Math.max(...vals);
		const span = max - min;
		const pad = span > 0 ? span * 0.14 : Math.max(1, Math.abs(min) * 0.1);
		return [min - pad, max + pad];
	}

	const leftBounds = $derived(calcBounds('left'));
	const rightBounds = $derived(calcBounds('right'));
	const labelEvery = $derived(Math.max(1, Math.ceil(labels.length / 7)));

	function xAt(i: number): number {
		if (labels.length <= 1) return padL + plotW / 2;
		return padL + (i / (labels.length - 1)) * plotW;
	}

	function yAt(v: number, axis: 'left' | 'right'): number {
		const [lo, hi] = axis === 'right' ? rightBounds : leftBounds;
		const norm = hi === lo ? 0.5 : (v - lo) / (hi - lo);
		const clamped = Math.max(0, Math.min(1, norm));
		if (axis === 'left' && invertLeft) return padT + clamped * plotH;
		return padT + plotH - clamped * plotH;
	}

	function linePath(s: SeriesDef): string {
		const axis = s.axis ?? 'left';
		let d = '';
		let open = false;
		for (let i = 0; i < s.values.length; i++) {
			const v = s.values[i];
			if (typeof v !== 'number' || !Number.isFinite(v)) {
				open = false;
				continue;
			}
			d += `${open ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(v, axis).toFixed(1)} `;
			open = true;
		}
		return d.trim();
	}

	function areaPath(s: SeriesDef): string {
		const pts: Array<[number, number]> = [];
		const axis = s.axis ?? 'left';
		for (let i = 0; i < s.values.length; i++) {
			const v = s.values[i];
			if (typeof v !== 'number' || !Number.isFinite(v)) continue;
			pts.push([xAt(i), yAt(v, axis)]);
		}
		if (pts.length < 2) return '';
		const baseY = padT + plotH;
		const top = pts.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
		return `${top} L${pts[pts.length - 1][0].toFixed(1)},${baseY} L${pts[0][0].toFixed(1)},${baseY} Z`;
	}

	const fmtAxis = (s: SeriesDef | undefined, v: number) => (s?.format ? s.format(v) : String(Math.round(v)));
	const primaryLeft = $derived(series.find((s) => (s.axis ?? 'left') === 'left'));
	const primaryRight = $derived(series.find((s) => s.axis === 'right'));

	const leftTicks = $derived(
		[0, 0.25, 0.5, 0.75, 1].map((t) => {
			const v = leftBounds[0] + t * (leftBounds[1] - leftBounds[0]);
			return { y: yAt(v, 'left'), label: fmtAxis(primaryLeft, v) };
		})
	);
	const rightTicks = $derived(
		[0, 0.5, 1].map((t) => {
			const v = rightBounds[0] + t * (rightBounds[1] - rightBounds[0]);
			return { y: yAt(v, 'right'), label: fmtAxis(primaryRight, v) };
		})
	);
	const renderedSeries = $derived(
		series.map((s) => ({
			...s,
			path: linePath(s)
		}))
	);
	const firstAreaPath = $derived(showArea && series.length === 1 ? areaPath(series[0]) : '');
	const hoverX = $derived(hoverIdx !== null ? xAt(hoverIdx) : 0);
	const hoverLeftPct = $derived(hoverIdx !== null ? Math.min(84, Math.max(16, (xAt(hoverIdx) / W) * 100)) : 50);
	const hoverDots = $derived(
		hoverIdx === null
			? []
			: series
					.map((s) => {
						const val = s.values[hoverIdx!];
						if (typeof val !== 'number' || !Number.isFinite(val)) return null;
						return { label: s.label, color: s.color, cy: yAt(val, s.axis ?? 'left'), text: s.format ? s.format(val) : String(val) };
					})
					.filter((d): d is NonNullable<typeof d> => d !== null)
	);

	function onPointerMove(e: MouseEvent) {
		if (labels.length === 0) return;
		const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
		const relX = ((e.clientX - rect.left) / rect.width) * W;
		const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
		hoverIdx = Math.round(ratio * Math.max(0, labels.length - 1));
	}
</script>

{#if labels.length === 0 || series.every((s) => s.values.every((v) => v === null))}
	<div class="py-8 text-center text-sm text-muted-foreground">No data in this range.</div>
{:else}
	<div class="relative w-full min-w-0" onmouseleave={() => (hoverIdx = null)} role="group" aria-label="Line chart">
		<svg
			viewBox="0 0 {W} {height}"
			class="block h-auto w-full overflow-visible"
			onmousemove={onPointerMove}
			role="img"
			aria-label="Trend line chart"
		>
			{#each leftTicks as t}
				<line x1={padL} x2={W - padR} y1={t.y} y2={t.y} stroke="var(--border)" stroke-dasharray="3 3" />
				<text x={padL - 8} y={t.y + 4} text-anchor="end" font-size="11" fill="var(--muted-foreground)">
					{t.label}
				</text>
			{/each}

			{#if hasRight}
				{#each rightTicks as t}
					<text x={W - padR + 8} y={t.y + 4} text-anchor="start" font-size="11" fill="var(--muted-foreground)">
						{t.label}
					</text>
				{/each}
			{/if}

			{#if firstAreaPath}
				<path d={firstAreaPath} fill={series[0].color} opacity="0.12" />
			{/if}

			{#each renderedSeries as s}
				{#if s.path}
					<path d={s.path} fill="none" stroke={s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
				{/if}
			{/each}

			{#each labels as lbl, i}
				{#if i % labelEvery === 0 || i === labels.length - 1}
					<text x={xAt(i)} y={height - 8} text-anchor="middle" font-size="11" fill="var(--muted-foreground)">
						{lbl}
					</text>
				{/if}
			{/each}

			{#if hoverIdx !== null}
				<line x1={hoverX} x2={hoverX} y1={padT} y2={padT + plotH} stroke="var(--border)" stroke-width="1" />
				{#each hoverDots as dot}
					<circle cx={hoverX} cy={dot.cy} r="4" fill={dot.color} stroke="var(--card)" stroke-width="1.5" />
				{/each}
			{/if}
		</svg>

		{#if hoverIdx !== null && labels[hoverIdx]}
			<div
				class="pointer-events-none absolute top-1.5 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-2 text-xs leading-snug text-popover-foreground tabular-nums shadow-md"
				style="left:{hoverLeftPct}%;"
			>
				<div class="mb-0.5 font-semibold">{labels[hoverIdx]}</div>
				{#each hoverDots as dot}
					<div class="flex items-center gap-1.5">
						<span class="inline-block size-2 rounded-full" style="background:{dot.color};"></span>
						<span class="text-muted-foreground">{dot.label}:</span>
						<span class="font-medium">{dot.text}</span>
					</div>
				{/each}
			</div>
		{/if}
	</div>
{/if}
