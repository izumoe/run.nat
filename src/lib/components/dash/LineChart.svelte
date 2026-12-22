<script lang="ts">
	import { evenTickIndices, monotoneAreaPath, monotonePath, niceScale } from './chart-utils';

	interface SeriesDef {
		key: string;
		label: string;
		color: string;
		values: Array<number | null>;
		axis?: 'left' | 'right';
		maxGap?: number;
		format?: (v: number) => string;
		tickFormat?: (v: number) => string;
	}

	let {
		labels = [],
		series = [],
		height = 220,
		invertLeft = false,
		showArea = true,
		emptyText = 'No data in this range.'
	}: {
		labels: string[];
		series: SeriesDef[];
		height?: number;
		invertLeft?: boolean;
		showArea?: boolean;
		emptyText?: string;
	} = $props();

	const uid = $props.id();
	let hoverIdx = $state<number | null>(null);

	const MAX_POINTS = 240;
	const sampled = $derived.by(() => {
		const n = labels.length;
		if (n <= MAX_POINTS) return { labels, series };
		const idxs: number[] = [];
		for (let i = 0; i < MAX_POINTS; i++) {
			idxs.push(Math.round((i * (n - 1)) / (MAX_POINTS - 1)));
		}
		return {
			labels: idxs.map((i) => labels[i]),
			series: series.map((s) => ({ ...s, values: idxs.map((i) => s.values[i] ?? null) }))
		};
	});

	const W = 640;
	const hasRight = $derived(sampled.series.some((s) => s.axis === 'right'));
	const padL = 48;
	const padR = $derived(hasRight ? 48 : 14);
	const padT = 14;
	const padB = 28;
	const plotW = $derived(W - padL - padR);
	const plotH = $derived(height - padT - padB);

	function calcScale(axis: 'left' | 'right') {
		const vals: number[] = [];
		for (const s of sampled.series) {
			if ((s.axis ?? 'left') !== axis) continue;
			for (const v of s.values) if (typeof v === 'number' && Number.isFinite(v)) vals.push(v);
		}
		if (vals.length === 0) return niceScale(0, 100, 4);
		return niceScale(Math.min(...vals), Math.max(...vals), 4);
	}

	const leftScale = $derived(calcScale('left'));
	const rightScale = $derived(calcScale('right'));
	const tickIndices = $derived(evenTickIndices(sampled.labels.length, 6));

	function xAt(i: number): number {
		if (sampled.labels.length <= 1) return padL + plotW / 2;
		return padL + (i / (sampled.labels.length - 1)) * plotW;
	}

	function yAt(v: number, axis: 'left' | 'right'): number {
		const sc = axis === 'right' ? rightScale : leftScale;
		const norm = sc.max === sc.min ? 0.5 : (v - sc.min) / (sc.max - sc.min);
		const clamped = Math.max(0, Math.min(1, norm));
		if (axis === 'left' && invertLeft) return padT + clamped * plotH;
		return padT + plotH - clamped * plotH;
	}

	function contiguousSegments(s: SeriesDef): Array<Array<[number, number]>> {
		const axis = s.axis ?? 'left';
		const maxGap = Math.max(0, Math.floor(s.maxGap ?? 0));
		const runs: Array<Array<[number, number]>> = [];
		let current: Array<[number, number]> = [];
		let nullCount = 0;
		for (let i = 0; i < s.values.length; i++) {
			const v = s.values[i];
			if (typeof v !== 'number' || !Number.isFinite(v)) {
				if (current.length > 0) {
					nullCount++;
					if (nullCount > maxGap) {
						runs.push(current);
						current = [];
						nullCount = 0;
					}
				}
				continue;
			}
			nullCount = 0;
			current.push([xAt(i), yAt(v, axis)]);
		}
		if (current.length > 0) runs.push(current);
		return runs;
	}

	function defaultTickFormat(v: number, step: number): string {
		const dec = step < 1 ? 1 : 0;
		return v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
	}

	const primaryLeft = $derived(sampled.series.find((s) => (s.axis ?? 'left') === 'left'));
	const primaryRight = $derived(sampled.series.find((s) => s.axis === 'right'));

	const leftTicks = $derived(
		leftScale.ticks.map((v) => ({
			y: yAt(v, 'left'),
			label: primaryLeft?.tickFormat ? primaryLeft.tickFormat(v) : defaultTickFormat(v, leftScale.step)
		}))
	);
	const rightTicks = $derived(
		rightScale.ticks
			.filter((_, i, arr) => arr.length <= 4 || i % 2 === 0 || i === arr.length - 1)
			.map((v) => ({
				y: yAt(v, 'right'),
				label: primaryRight?.tickFormat ? primaryRight.tickFormat(v) : defaultTickFormat(v, rightScale.step)
			}))
	);

	const renderedSeries = $derived(
		sampled.series.map((s) => {
			const runs = contiguousSegments(s);
			return {
				...s,
				paths: runs.filter((run) => run.length >= 2).map((run) => monotonePath(run)).filter(Boolean),
				singletons: runs.filter((run) => run.length === 1).map((run) => run[0])
			};
		})
	);

	const firstAreaPaths = $derived.by(() => {
		if (!showArea || sampled.series.length !== 1) return [];
		const baseY = padT + plotH;
		return contiguousSegments(sampled.series[0])
			.filter((run) => run.length >= 2)
			.map((run) => monotoneAreaPath(run, baseY))
			.filter(Boolean);
	});

	const gradientId = $derived(`area-${uid}`);
	const hoverX = $derived(hoverIdx !== null ? xAt(hoverIdx) : 0);
	const hoverLeftPct = $derived(hoverIdx !== null ? Math.min(84, Math.max(16, (xAt(hoverIdx) / W) * 100)) : 50);
	const hoverDots = $derived(
		hoverIdx === null
			? []
			: sampled.series
					.map((s) => {
						const val = s.values[hoverIdx!];
						if (typeof val !== 'number' || !Number.isFinite(val)) return null;
						return {
							label: s.label,
							color: s.color,
							cy: yAt(val, s.axis ?? 'left'),
							text: s.format ? s.format(val) : String(val)
						};
					})
					.filter((d): d is NonNullable<typeof d> => d !== null)
	);

	function updateHoverFromClientX(el: SVGSVGElement, clientX: number) {
		if (sampled.labels.length === 0) return;
		const rect = el.getBoundingClientRect();
		if (rect.width <= 0) return;
		const relX = ((clientX - rect.left) / rect.width) * W;
		const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
		hoverIdx = Math.round(ratio * Math.max(0, sampled.labels.length - 1));
	}

	function onPointerMove(e: MouseEvent) {
		updateHoverFromClientX(e.currentTarget as SVGSVGElement, e.clientX);
	}

	function onTouchScrub(e: TouchEvent) {
		const touch = e.touches[0];
		if (touch) updateHoverFromClientX(e.currentTarget as SVGSVGElement, touch.clientX);
	}
</script>

{#if sampled.labels.length === 0 || sampled.series.every((s) => s.values.every((v) => v === null))}
	<div class="py-8 text-center text-sm text-muted-foreground">{emptyText}</div>
{:else}
	<div class="relative w-full min-w-0" onmouseleave={() => (hoverIdx = null)} role="group" aria-label="Line chart">
		<svg
			viewBox="0 0 {W} {height}"
			class="block h-auto w-full overflow-visible"
			onmousemove={onPointerMove}
			ontouchstart={onTouchScrub}
			ontouchmove={onTouchScrub}
			ontouchend={() => (hoverIdx = null)}
			role="img"
			aria-label="Trend line chart"
		>
			{#if firstAreaPaths.length > 0}
				<defs>
					<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stop-color={sampled.series[0].color} stop-opacity="0.22" />
						<stop offset="100%" stop-color={sampled.series[0].color} stop-opacity="0" />
					</linearGradient>
				</defs>
			{/if}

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

			{#each firstAreaPaths as areaD}
				<path d={areaD} fill="url(#{gradientId})" />
			{/each}

			{#each renderedSeries as s}
				{#each s.paths as d}
					<path {d} fill="none" stroke={s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
				{/each}
				{#each s.singletons as pt}
					<circle cx={pt[0]} cy={pt[1]} r="2.75" fill={s.color} />
				{/each}
			{/each}

			{#each tickIndices as i}
				<text
					x={xAt(i)}
					y={height - 8}
					text-anchor={i === 0 ? 'start' : !hasRight && i === sampled.labels.length - 1 ? 'end' : 'middle'}
					font-size="11"
					fill="var(--muted-foreground)"
				>
					{sampled.labels[i]}
				</text>
			{/each}

			{#if hoverIdx !== null}
				<line x1={hoverX} x2={hoverX} y1={padT} y2={padT + plotH} stroke="var(--border)" stroke-width="1" />
				{#each hoverDots as dot}
					<circle cx={hoverX} cy={dot.cy} r="4" fill={dot.color} stroke="var(--card)" stroke-width="1.5" />
				{/each}
			{/if}
		</svg>

		{#if hoverIdx !== null && sampled.labels[hoverIdx]}
			<div
				class="pointer-events-none absolute top-1.5 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-2 text-xs leading-snug text-popover-foreground tabular-nums shadow-md"
				style="left:{hoverLeftPct}%;"
			>
				<div class="mb-0.5 font-semibold">{sampled.labels[hoverIdx]}</div>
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

