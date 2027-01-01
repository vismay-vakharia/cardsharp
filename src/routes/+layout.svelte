<script lang="ts">
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	const links = [
		['/', 'Cards'],
		['/best', 'Best card'],
		['/log', 'Log'],
		['/rewards', 'Rewards'],
		['/redeem', 'Redeem'],
		['/txns', 'Transactions'],
		['/rules', 'Rules']
	];
</script>

<svelte:head>
	<title>Cardsharp</title>
	<link rel="icon" href="/icon.svg" />
	<link rel="manifest" href="/manifest.webmanifest" />
	<meta name="theme-color" content="#0f766e" />
</svelte:head>

<nav>
	{#each links as [href, label] (href)}
		<a {href} aria-current={page.url.pathname === href ? 'page' : undefined}>{label}</a>
	{/each}
</nav>
<main>{@render children()}</main>

<style>
	:global {
		:root {
			color-scheme: light dark;
			--accent: #0f766e;
			--muted: color-mix(in srgb, currentColor 60%, transparent);
			--line: color-mix(in srgb, currentColor 15%, transparent);
			--panel: color-mix(in srgb, currentColor 4%, transparent);
			font-family: system-ui, sans-serif;
			line-height: 1.45;
		}
		body {
			margin: 0;
		}
		main {
			max-width: 44rem;
			margin: 0 auto;
			padding: 0.5rem 1rem 3rem;
		}
		h1 {
			font-size: 1.4rem;
		}
		h2 {
			font-size: 1.05rem;
			margin: 0;
		}
		.panel {
			border: 1px solid var(--line);
			background: var(--panel);
			border-radius: 12px;
			padding: 0.8rem 1rem;
			margin: 0.75rem 0;
		}
		.panel > header {
			display: flex;
			justify-content: space-between;
			align-items: baseline;
			gap: 1rem;
		}
		.muted,
		small {
			color: var(--muted);
		}
		.warn {
			border-left: 4px solid #d97706;
			padding: 0.4rem 0.8rem;
			background: color-mix(in srgb, #d97706 12%, transparent);
			white-space: pre-wrap;
		}
		.row {
			display: flex;
			gap: 0.5rem;
			margin: 0.4rem 0;
			flex-wrap: wrap;
		}
		.row > * {
			flex: 1 1 8rem;
		}
		input,
		select,
		button,
		textarea {
			font: inherit;
			padding: 0.5rem 0.6rem;
			border: 1px solid var(--line);
			border-radius: 8px;
			background: transparent;
			color: inherit;
			min-width: 0;
		}
		button {
			background: var(--accent);
			color: white;
			border: 0;
			cursor: pointer;
		}
		button:disabled {
			opacity: 0.5;
		}
		label {
			display: grid;
			gap: 0.2rem;
			font-size: 0.9rem;
		}
		meter,
		progress {
			width: 100%;
			height: 0.6rem;
		}
		a {
			color: var(--accent);
		}
		ul {
			padding-left: 1.2rem;
			margin: 0.4rem 0;
		}
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		justify-content: center;
		position: sticky;
		top: 0;
		padding: 0.5rem;
		backdrop-filter: blur(8px);
		border-bottom: 1px solid var(--line);
	}
	nav a {
		padding: 0.4rem 0.7rem;
		border-radius: 999px;
		text-decoration: none;
	}
	nav a[aria-current='page'] {
		background: var(--accent);
		color: white;
	}
</style>
