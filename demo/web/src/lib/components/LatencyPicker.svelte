<script lang="ts">
	import { Timer } from '@lucide/svelte';
	import { latency, latencyOptions } from '#lib/latency.svelte.ts';
</script>

<fieldset>
	<legend><Timer size={14} aria-hidden="true" />Simulated latency</legend>
	<div class="options">
		{#each latencyOptions as option (option.ms)}
			<label class={{ selected: latency.ms === option.ms }}>
				<input type="radio" name="latency" value={option.ms} checked={latency.ms === option.ms} onchange={() => latency.set(option.ms)} />
				{option.label}
			</label>
		{/each}
	</div>
	<p>Demo only: every step waits this long, in the browser and in the API, so you can watch them one by one.</p>
</fieldset>

<style>
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
	}

	legend {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--text-muted);
		margin-bottom: 0.5rem;
		padding: 0;
	}

	.options {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	label {
		position: relative;
		padding: 0.375rem 0.875rem;
		font-size: 0.875rem;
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
		color: var(--accent);
		font-weight: 600;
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

	p {
		margin-top: 0.375rem;
		font-size: 0.75rem;
		color: var(--text-muted);
	}
</style>
