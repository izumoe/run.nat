<script lang="ts">
	import type { HrZones } from '#lib/server/db/types';

	let { zones }: { zones: HrZones | null } = $props();

	const items = $derived.by(() => {
		if (!zones) return [];
		const list = [
			{ key: 'Z1', label: 'Recovery', sec: zones.z1_sec, cls: 'bg-slate-400' },
			{ key: 'Z2', label: 'Easy', sec: zones.z2_sec, cls: 'bg-sky-400' },
			{ key: 'Z3', label: 'Aerobic', sec: zones.z3_sec, cls: 'bg-emerald-500' },
			{ key: 'Z4', label: 'Threshold', sec: zones.z4_sec, cls: 'bg-amber-500' },
			{ key: 'Z5', label: 'VO2 Max', sec: zones.z5_sec, cls: 'bg-rose-500' }
		];
		const total = Math.max(1, list.reduce((a, b) => a + b.sec, 0));
		return list.map((z) => ({ ...z, pct: Math.round((z.sec / total) * 100) }));
	});

	const fmtMin = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
</script>

{#if !zones || items.every((i) => i.sec === 0)}
	<div class="py-8 text-center text-sm text-muted-foreground">No HR zone breakdown recorded.</div>
{:else}
	<div class="flex flex-col gap-3.5">
		<div class="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
			{#each items as z}
				{#if z.sec > 0}
					<div class="min-w-1 {z.cls}" style="width:{z.pct}%;" title="{z.key} {z.label}: {fmtMin(z.sec)} ({z.pct}%)"></div>
				{/if}
			{/each}
		</div>

		<div class="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2.5 text-xs">
			{#each items as z}
				<div class="flex items-center justify-between rounded-md border border-border px-2.5 py-2">
					<span class="inline-flex items-center gap-1.5">
						<span class="inline-block size-2.5 rounded-full {z.cls}"></span>
						<span class="font-semibold">{z.key}</span>
						<span class="text-muted-foreground">{z.label}</span>
					</span>
					<span class="tabular-nums">{fmtMin(z.sec)} <span class="text-muted-foreground">· {z.pct}%</span></span>
				</div>
			{/each}
		</div>
	</div>
{/if}
