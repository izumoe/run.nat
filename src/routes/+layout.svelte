<script lang="ts">
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link
		rel="icon"
		href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='4' fill='%23141414'/%3E%3Crect x='6' y='19' width='4' height='7' fill='%23ff4d00'/%3E%3Crect x='14' y='13' width='4' height='13' fill='%23e8e6e1'/%3E%3Crect x='22' y='7' width='4' height='19' fill='%23e8e6e1'/%3E%3C/svg%3E"
	/>
</svelte:head>

{@render children()}
