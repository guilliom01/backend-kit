<script lang="ts">
	import { checkFileRules, fetchFileRules, uploadFile, type Mode, type StoredFile } from '#lib/api/uploads.ts';
	import DropZone from '#lib/components/DropZone.svelte';
	import FileResult from '#lib/components/FileResult.svelte';
	import LatencyPicker from '#lib/components/LatencyPicker.svelte';
	import ModePicker from '#lib/components/ModePicker.svelte';
	import SamplesPanel from '#lib/components/SamplesPanel.svelte';
	import UploadList from '#lib/components/UploadList.svelte';
	import { formatBytes } from '#lib/format.ts';
	import { fileSamples } from '#lib/samples.ts';
	import { UploadQueue } from '#lib/uploads.svelte.ts';

	let mode = $state<Mode>('server');
	const queue = new UploadQueue<StoredFile>(uploadFile);
	const rules = fetchFileRules();
	void rules.then((loaded) => (queue.check = checkFileRules({ rules: loaded })), () => undefined);
</script>

<svelte:head>
	<title>File upload · backend-kit</title>
</svelte:head>

<div class="intro">
	<h1>File upload</h1>
	<p>
		Any file the whitelist accepts, up to its type's limit. Types with a known signature are checked against their
		first bytes, so a renamed file is rejected.
	</p>
</div>

<div class="layout">
	<div class="controls">
		<ModePicker bind:mode />
		<LatencyPicker />
		<DropZone onfiles={(files) => queue.add({ files, mode })}>
			{#snippet hint()}Files go to <code>files/&lt;uuid&gt;/&lt;name&gt;</code> in the bucket.{/snippet}
		</DropZone>

		<section aria-labelledby="rules-title" class="rules">
			<h2 id="rules-title">Rules in this demo</h2>
			{#await rules}
				<p class="muted">Loading the API rules…</p>
			{:then { types, maxBytes }}
				<table>
					<thead>
						<tr><th scope="col">Type</th><th scope="col" class="num">Limit</th></tr>
					</thead>
					<tbody>
						{#each Object.entries(types) as [type, rule] (type)}
							<tr>
								<td class="mono">{type}</td>
								<td class="mono num">
									{formatBytes({ bytes: rule.maxBytes ?? maxBytes })}
									{#if rule.maxBytes === undefined}<span class="muted">default</span>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{:catch error}
				<p class="error">Could not load the rules: {error.message}. Is the API running on :3000?</p>
			{/await}
			<p class="note">
				Limits are small on purpose, so the sample files that break them stay light. The API reports each type's limit
				in <code>GET /api/files/rules</code>.
			</p>
		</section>

		<SamplesPanel samples={fileSamples} onload={(file) => queue.add({ files: [file], mode })} />
	</div>

	<UploadList {queue} empty="Nothing uploaded yet. Load a sample file: every step of the upload will appear here as it happens.">
		{#snippet result(file)}<FileResult {file} />{/snippet}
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
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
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
		margin-bottom: 0.5rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem 0.875rem;
		border-bottom: 1px solid var(--border);
	}

	tbody tr:last-child td {
		border-bottom: 0;
	}

	th {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--text-muted);
		background: var(--surface-sunken);
	}

	.num {
		text-align: right;
		white-space: nowrap;
	}

	.muted {
		color: var(--text-muted);
		font-size: 0.75rem;
		font-family: var(--font-sans);
		margin-left: 0.375rem;
	}

	.note {
		margin-top: 0.5rem;
		font-size: 0.8125rem;
		color: var(--text-muted);
	}

	p.muted {
		margin: 0;
		font-size: 0.875rem;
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
