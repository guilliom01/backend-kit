<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const modules = [
		{ href: '/files', label: 'File upload' },
		{ href: '/images', label: 'Image upload' }
	];
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<header>
	<div class="bar">
		<a class="brand" href="/files">backend-kit <span>uploads</span></a>
		<nav aria-label="Modules">
			{#each modules as module (module.href)}
				<a href={module.href} aria-current={page.url.pathname === module.href ? 'page' : undefined}>
					{module.label}
				</a>
			{/each}
		</nav>
	</div>
</header>

<main>
	{@render children()}
</main>

<style>
	header {
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	.bar {
		max-width: 72rem;
		margin: 0 auto;
		padding: 0 1.5rem;
		display: flex;
		align-items: center;
		gap: 2rem;
		height: 3.5rem;
	}

	.brand {
		font-weight: 600;
		color: var(--text);
		text-decoration: none;
		letter-spacing: -0.01em;
	}

	.brand span {
		color: var(--text-muted);
		font-weight: 400;
	}

	nav {
		display: flex;
		gap: 0.25rem;
		height: 100%;
	}

	nav a {
		display: flex;
		align-items: center;
		padding: 0 0.75rem;
		color: var(--text-muted);
		text-decoration: none;
		font-weight: 500;
		border-bottom: 2px solid transparent;
		margin-bottom: -1px;
		transition: color 150ms var(--ease-out), border-color 150ms var(--ease-out);
	}

	nav a:hover {
		color: var(--text);
	}

	nav a[aria-current='page'] {
		color: var(--text);
		border-bottom-color: var(--accent);
	}

	main {
		max-width: 72rem;
		margin: 0 auto;
		padding: 2.5rem 1.5rem 4rem;
	}

	@media (max-width: 40rem) {
		.bar {
			gap: 1rem;
			padding: 0 1rem;
		}

		.brand span {
			display: none;
		}

		main {
			padding: 1.75rem 1rem 3rem;
		}
	}
</style>
