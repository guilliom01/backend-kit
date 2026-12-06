<script lang="ts">
	import { CloudUpload, Server } from '@lucide/svelte';
	import type { Mode } from '#lib/api/uploads.ts';

	let { mode = $bindable() }: { mode: Mode } = $props();

	const modes = [
		{
			value: 'server',
			label: 'Through the server',
			icon: Server,
			detail: 'The API streams the body to the bucket, checking it on the way and cutting it off at the limit.'
		},
		{
			value: 'direct',
			label: 'Direct to the bucket',
			icon: CloudUpload,
			detail: 'The API signs a short-lived URL, the browser PUTs to the bucket, then the API verifies the object.'
		}
	] as const;
</script>

<fieldset>
	<legend>Upload mode</legend>
	<div class="options">
		{#each modes as option (option.value)}
			<label class={{ selected: mode === option.value }}>
				<input type="radio" name="mode" value={option.value} bind:group={mode} />
				<span class="title"><option.icon size={16} aria-hidden="true" />{option.label}</span>
				<span class="detail">{option.detail}</span>
			</label>
		{/each}
	</div>
</fieldset>

<style>
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
	}

	legend {
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--text-muted);
		margin-bottom: 0.5rem;
		padding: 0;
	}

	.options {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.75rem;
	}

	label {
		position: relative;
		display: grid;
		gap: 0.25rem;
		padding: 0.875rem 1rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		cursor: pointer;
		transition: border-color 150ms var(--ease-out), background-color 150ms var(--ease-out);
	}

	label:hover {
		border-color: var(--border-strong);
	}

	label.selected {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	label:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}

	.title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 600;
	}

	.selected .title {
		color: var(--accent);
	}

	.detail {
		font-size: 0.8125rem;
		color: var(--text-muted);
		text-wrap: pretty;
	}

	@media (max-width: 40rem) {
		.options {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
