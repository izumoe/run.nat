<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { Monitor, Moon, Sun } from '@lucide/svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	let theme = $state<'system' | 'light' | 'dark'>('system');

	const currentTab = $derived(page.url.searchParams.get('tab') || 'overview');
	const isWorkoutDetail = $derived(page.url.pathname.startsWith('/dash/workouts/'));
	const loginError = $derived((page.form as { error?: string } | null)?.error ?? null);

	function applyTheme(mode: 'system' | 'light' | 'dark') {
		if (typeof document === 'undefined') return;
		const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
		const isDark = mode === 'dark' || (mode === 'system' && prefersDark);
		document.documentElement.classList.toggle('dark', isDark);
	}

	onMount(() => {
		applyTheme(theme);
		const mq = window.matchMedia('(prefers-color-scheme: dark)');
		const onChange = () => {
			if (theme === 'system') applyTheme('system');
		};
		mq.addEventListener('change', onChange);
		return () => {
			mq.removeEventListener('change', onChange);
			document.documentElement.classList.remove('dark');
		};
	});

	function cycleTheme() {
		theme = theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system';
		applyTheme(theme);
	}

	function tabHref(tab: string): string {
		const sp = new URLSearchParams();
		for (const key of ['range', 'unit', 'source']) {
			const val = page.url.searchParams.get(key);
			if (val) sp.set(key, val);
		}
		if (tab !== 'overview') sp.set('tab', tab);
		const qs = sp.toString();
		return qs ? `/dash?${qs}` : '/dash';
	}
</script>

<svelte:head>
	<title>dashboard — {data.siteTitle}</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="min-h-screen bg-background text-foreground antialiased">
	{#if !data.authed}
		<div class="flex min-h-screen items-center justify-center p-5">
			<Card.Root class="w-full max-w-sm">
				<Card.Header class="space-y-2">
					<div class="flex items-center gap-2 text-sm font-semibold tracking-tight">
						<span class="inline-block size-2 rounded-[2px] bg-orange-600"></span>
						<span>{data.siteTitle}</span>
						<Badge variant="secondary">private</Badge>
					</div>
					<Card.Title class="text-xl">Sign in to Dashboard</Card.Title>
					<Card.Description>Granular vitals, sleep stages, and workout telemetry stay private.</Card.Description>
				</Card.Header>

				<Card.Content class="space-y-4">
					{#if loginError}
						<div class="rounded-md border border-border border-l-[3px] border-l-destructive bg-muted/40 px-3 py-2 text-xs text-foreground">
							{loginError}
						</div>
					{/if}

					{#if !data.configured}
						<div class="rounded-md border border-border border-l-[3px] border-l-destructive bg-muted/40 px-3 py-2 text-xs text-foreground">
							Set <code class="font-mono">ADMIN_PASSWORD</code> in your environment to unlock <code class="font-mono">/dash</code>.
						</div>
					{/if}

					<form method="POST" action="/dash?/login" class="space-y-3">
						<label class="flex flex-col gap-1.5 text-xs font-medium">
							Admin password
							<Input type="password" name="password" placeholder="••••••••" required autocomplete="current-password" />
						</label>
						<Button type="submit" class="w-full">Sign in</Button>
					</form>

					<Separator />

					<div class="flex items-center justify-between text-xs text-muted-foreground">
						<a href="/" class="hover:text-foreground hover:underline">← public stats</a>
						<a href="/sync" class="hover:text-foreground hover:underline">/sync</a>
					</div>
				</Card.Content>
			</Card.Root>
		</div>
	{:else}
		<header class="sticky top-0 z-30 border-b border-border bg-background">
			<div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-2.5 sm:h-14 sm:flex-nowrap sm:py-0">
				<div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 sm:flex-nowrap">
					<a href="/dash" class="inline-flex shrink-0 items-center gap-2 text-sm font-semibold tracking-tight text-foreground no-underline">
						<span class="inline-block size-2 rounded-[2px] bg-orange-600"></span>
						<span>{data.siteTitle}</span>
						<Badge variant="secondary" class="text-[11px]">dash</Badge>
					</a>
					<nav class="flex flex-wrap items-center gap-1" aria-label="Dashboard sections">
						<a
							href={tabHref('overview')}
							class="whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors {(!isWorkoutDetail && currentTab === 'overview') ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'}"
						>Overview</a>
						<a
							href={tabHref('sleep')}
							class="whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors {(!isWorkoutDetail && currentTab === 'sleep') ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'}"
						>Sleep</a>
						<a
							href={tabHref('vitals')}
							class="whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors {(!isWorkoutDetail && currentTab === 'vitals') ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'}"
						>Vitals</a>
						<a
							href={tabHref('workouts')}
							class="whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors {(isWorkoutDetail || currentTab === 'workouts') ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'}"
						>Workouts</a>
					</nav>
				</div>

				<div class="flex items-center gap-1.5">
					<Button variant="ghost" size="sm" onclick={cycleTheme} title="Toggle theme ({theme})">
						{#if theme === 'dark'}
							<Moon class="size-3.5" />
						{:else if theme === 'light'}
							<Sun class="size-3.5" />
						{:else}
							<Monitor class="size-3.5" />
						{/if}
						<span class="hidden sm:inline">{theme === 'system' ? 'Auto' : theme === 'dark' ? 'Dark' : 'Light'}</span>
					</Button>
					<Button variant="ghost" size="sm" href="/">Public</Button>
					<Button variant="ghost" size="sm" href="/sync">Sync</Button>
					<form method="POST" action="/dash?/logout" class="m-0">
						<Button type="submit" variant="outline" size="sm">Sign out</Button>
					</form>
				</div>
			</div>
		</header>

		<main class="mx-auto flex max-w-6xl flex-col gap-5 px-5 pt-6 pb-16">
			{@render children()}
		</main>
	{/if}
</div>
