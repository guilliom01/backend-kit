<script lang="ts">
	import { Download, Play } from '@lucide/svelte';
	import { loadSample, sampleName, type Sample } from '#lib/samples.ts';

	let {
		samples,
		onload
	}: { samples: ReadonlyArray<Sample>; onload: (file: File) => void } = $props();

	let failure = $state<string>();

	const pick = async (sample: Sample) => {
		try {
			failure = undefined;
			onload(await loadSample({ sample }));
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error);
		}
	};
</script>

<section aria-labelledby="samples-title">
	<h2 id="samples-title">Sample files</h2>
	<p class="lead">Real photos from Unsplash (stored locally, see CREDITS.md), all under 300 KB. Upload one with the current mode, or download it to use your own picker.</p>
	<ul>
		{#each samples as sample (sample.path)}
			<li>
				<div class="info">
					<span class="name mono">{sampleName(sample)}</span>
					<span class="verdict {sample.expected}">{sample.expected === 'accepted' ? 'Accepted' : 'Refused'}</span>
					<p>{sample.note}</p>
					{#if sample.credit}
						<p class="credit">Photo by <a href={sample.credit.url} target="_blank" rel="noreferrer">{sample.credit.author}</a> · Unsplash License</p>
					{/if}
				</div>
				<div class="actions">
					<button type="button" onclick={() => pick(sample)}><Play size={14} aria-hidden="true" />Upload</button>
					<a href="/samples/{sample.path}" download={sampleName(sample)} aria-label="Download {sampleName(sample)}">
						<Download size={14} aria-hidden="true" />
					</a>
				</div>
			</li>
		{/each}
	</ul>
	{#if failure !== undefined}<p class="failure" role="alert">{failure}</p>{/if}
</section>

<style>
	h2 {
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--text-muted);
		margin-bottom: 0.25rem;
	}

	.lead {
		font-size: 0.8125rem;
		color: var(--text-muted);
		margin-bottom: 0.5rem;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		max-height: 22rem;
		overflow-y: auto;
	}

	li {
		display: flex;
		gap: 0.75rem;
		align-items: flex-start;
		justify-content: space-between;
		padding: 0.625rem 0.875rem;
		border-bottom: 1px solid var(--border);
	}

	li:last-child {
		border-bottom: 0;
	}

	.info {
		min-width: 0;
		display: grid;
		gap: 0.125rem;
	}

	.name {
		font-size: 0.8125rem;
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.verdict {
		justify-self: start;
		font-size: 0.6875rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.02em;
	}

	.verdict.accepted {
		color: var(--success);
	}

	.verdict.refused {
		color: var(--danger);
	}

	.credit {
		font-size: 0.75rem;
		color: var(--text-muted);
	}

	.credit a {
		color: var(--accent);
	}

	p {
		font-size: 0.8125rem;
		color: var(--text-muted);
		text-wrap: pretty;
	}

	.actions {
		display: flex;
		gap: 0.375rem;
		flex: none;
	}

	button,
	.actions a {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font: inherit;
		font-size: 0.8125rem;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-sm);
		padding: 0.25rem 0.625rem;
		cursor: pointer;
		text-decoration: none;
	}

	button:hover,
	.actions a:hover {
		background: var(--surface-sunken);
	}

	.failure {
		color: var(--danger);
		margin-top: 0.5rem;
	}
</style>
