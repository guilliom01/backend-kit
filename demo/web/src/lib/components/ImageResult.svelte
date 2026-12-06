<script lang="ts">
	import type { Variants } from '#lib/api/uploads.ts';

	let { variants }: { variants: Variants } = $props();

	// Smallest first, original last: the order a srcset reads in.
	const ordered = $derived(
		Object.entries(variants).sort(([a, va], [b, vb]) =>
			a === 'original' ? 1 : b === 'original' ? -1 : va.width - vb.width
		)
	);
</script>

<ul>
	{#each ordered as [name, variant] (name)}
		<li>
			<a href={variant.url} target="_blank" rel="noreferrer" aria-label="Open {name} ({variant.width}×{variant.height})">
				<img src={variant.url} alt="" width={variant.width} height={variant.height} loading="lazy" />
			</a>
			<div class="caption">
				<span class="name">{name}</span>
				<span class="mono">{variant.width}×{variant.height}</span>
			</div>
			<span class="mono type">{variant.contentType}</span>
		</li>
	{/each}
</ul>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
		gap: 0.75rem;
	}

	li {
		display: grid;
		gap: 0.25rem;
		min-width: 0;
	}

	a {
		display: block;
		aspect-ratio: 4 / 3;
		background: var(--surface-sunken);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		overflow: hidden;
		transition: border-color 150ms var(--ease-out);
	}

	a:hover {
		border-color: var(--accent);
	}

	img {
		width: 100%;
		height: 100%;
		object-fit: contain;
		display: block;
	}

	.caption {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.8125rem;
	}

	.name {
		font-weight: 600;
	}

	.type {
		font-size: 0.75rem;
		color: var(--text-muted);
	}
</style>
