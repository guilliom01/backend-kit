<script lang="ts">
	import { Upload } from '@lucide/svelte';
	import type { Snippet } from 'svelte';

	let {
		accept,
		onfiles,
		hint
	}: {
		/** Only a hint for the file picker: the API decides what is accepted. */
		accept?: string;
		onfiles: (files: ReadonlyArray<File>) => void;
		hint: Snippet;
	} = $props();

	let dragging = $state(false);
	let input: HTMLInputElement;

	const take = (list: FileList | null | undefined) => {
		const files = Array.from(list ?? []);
		if (files.length > 0) onfiles(files);
	};
</script>

<div
	class={['zone', { dragging }]}
	role="presentation"
	ondragenter={(event) => {
		event.preventDefault();
		dragging = true;
	}}
	ondragover={(event) => event.preventDefault()}
	ondragleave={(event) => {
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dragging = false;
	}}
	ondrop={(event) => {
		event.preventDefault();
		dragging = false;
		take(event.dataTransfer?.files);
	}}
>
	<Upload size={22} aria-hidden="true" />
	<p class="lead">Drop files here or <button type="button" onclick={() => input.click()}>choose files</button></p>
	<p class="hint">{@render hint()}</p>
	<input
		bind:this={input}
		type="file"
		multiple
		{accept}
		hidden
		onchange={(event) => {
			take(event.currentTarget.files);
			event.currentTarget.value = '';
		}}
	/>
</div>

<style>
	.zone {
		display: grid;
		justify-items: center;
		gap: 0.375rem;
		padding: 2.25rem 1.5rem;
		text-align: center;
		color: var(--text-muted);
		background: var(--surface);
		border: 1.5px dashed var(--border-strong);
		border-radius: var(--radius);
		transition: border-color 150ms var(--ease-out), background-color 150ms var(--ease-out);
	}

	.zone.dragging {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent);
	}

	.lead {
		color: var(--text);
		font-weight: 500;
	}

	button {
		font: inherit;
		font-weight: 600;
		color: var(--accent);
		background: none;
		border: 0;
		padding: 0;
		cursor: pointer;
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}

	button:hover {
		color: var(--accent-hover);
	}

	.hint {
		font-size: 0.8125rem;
		text-wrap: balance;
	}
</style>
