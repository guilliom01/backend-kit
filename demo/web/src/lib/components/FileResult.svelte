<script lang="ts">
	import { ExternalLink } from '@lucide/svelte';
	import type { StoredFile } from '#lib/api/uploads.ts';
	import { formatBytes } from '#lib/format.ts';

	let { file }: { file: StoredFile } = $props();
</script>

<dl>
	<dt>Key</dt>
	<dd class="mono key">{file.key}</dd>
	<dt>Type</dt>
	<dd class="mono">{file.contentType}</dd>
	<dt>Stored</dt>
	<dd class="mono">{formatBytes({ bytes: file.size })}</dd>
</dl>
<a href={file.url} target="_blank" rel="noreferrer">Open from the bucket <ExternalLink size={14} aria-hidden="true" /></a>

<style>
	dl {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 0.25rem 1rem;
		margin: 0;
		padding: 0.625rem 0.75rem;
		background: var(--surface-sunken);
		border-radius: var(--radius-sm);
	}

	dt {
		font-size: 0.8125rem;
		color: var(--text-muted);
	}

	dd {
		margin: 0;
	}

	.key {
		overflow-wrap: anywhere;
	}

	a {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.875rem;
		font-weight: 500;
		justify-self: start;
	}
</style>
