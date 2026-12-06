<script lang="ts">
	import { checkImageRules, fetchImageRules, uploadImage, type Mode, type Variants } from '#lib/api/uploads.ts';
	import DropZone from '#lib/components/DropZone.svelte';
	import ImageResult from '#lib/components/ImageResult.svelte';
	import LatencyPicker from '#lib/components/LatencyPicker.svelte';
	import ModePicker from '#lib/components/ModePicker.svelte';
	import SamplesPanel from '#lib/components/SamplesPanel.svelte';
	import UploadList from '#lib/components/UploadList.svelte';
	import { formatBytes } from '#lib/format.ts';
	import { imageSamples } from '#lib/samples.ts';
	import { UploadQueue } from '#lib/uploads.svelte.ts';

	let mode = $state<Mode>('server');
	const queue = new UploadQueue<Variants>(uploadImage);
	const rules = fetchImageRules();
	void rules.then((loaded) => (queue.check = checkImageRules({ rules: loaded })), () => undefined);
</script>

<svelte:head>
	<title>Image upload · backend-kit</title>
</svelte:head>

<div class="intro">
	<h1>Image upload</h1>
	<p>
		Every image becomes <code>thumbnail</code>, <code>sm</code>, <code>md</code> and <code>lg</code> in webp, plus the
		untouched <code>original</code>. The real format is read from the bytes, never from the file name.
	</p>
</div>

<div class="layout">
	<div class="controls">
		<ModePicker bind:mode />
		<LatencyPicker />
		<DropZone accept="image/jpeg,image/png,image/webp" onfiles={(files) => queue.add({ files, mode })}>
			{#snippet hint()}JPEG, PNG or WebP up to 150 KB in this demo. Direct uploads land in <code>staging/</code> until the API
				confirms them.{/snippet}
		</DropZone>

		<section aria-labelledby="rules-title" class="rules">
			<h2 id="rules-title">Rules in this demo</h2>
			{#await rules}
				<p class="muted">Loading the API rules…</p>
			{:then { types, maxBytes }}
				<p class="muted">
					Allowed formats: {types.join(', ')}. Limit: {formatBytes({ bytes: maxBytes })} per image. The limit is small
					on purpose, so the sample that breaks it stays light.
				</p>
			{:catch error}
				<p class="error">Could not load the rules: {error.message}. Is the API running on :3000?</p>
			{/await}
		</section>

		<SamplesPanel samples={imageSamples} onload={(file) => queue.add({ files: [file], mode })} />
	</div>

	<UploadList {queue} empty="Nothing uploaded yet. Load a sample image: every step of the upload will appear here as it happens.">
		{#snippet result(variants)}<ImageResult {variants} />{/snippet}
	</UploadList>
</div>

<style>
	.intro {
		display: grid;
		gap: 0.5rem;
		margin-bottom: 2rem;
		max-width: 65ch;
	}

	h1 {
		font-size: 1.625rem;
		font-weight: 600;
		letter-spacing: -0.02em;
	}

	.intro p {
		color: var(--text-muted);
		text-wrap: pretty;
	}

	.layout {
		display: grid;
		grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
		gap: 2rem;
		align-items: start;
	}

	.controls {
		display: grid;
		gap: 1.25rem;
	}

	.rules h2 {
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--text-muted);
		margin-bottom: 0.25rem;
	}

	.muted {
		font-size: 0.875rem;
		color: var(--text-muted);
	}

	.error {
		font-size: 0.875rem;
		color: var(--danger);
	}

	@media (max-width: 56rem) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
