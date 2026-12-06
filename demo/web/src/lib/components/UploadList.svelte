<script lang="ts" generics="R">
	import { CircleAlert, CircleCheck, CloudUpload, LoaderCircle, Server, TriangleAlert } from '@lucide/svelte';
	import type { Snippet } from 'svelte';
	import { formatBytes } from '#lib/format.ts';
	import type { UploadQueue } from '#lib/uploads.svelte.ts';

	let { queue, result, empty }: { queue: UploadQueue<R>; result: Snippet<[R]>; empty: string } =
		$props();

	const percent = (loaded: number, total: number) =>
		total === 0 ? 0 : Math.min(100, Math.round((loaded / total) * 100));

	const settled = $derived(queue.items.filter((item) => item.status !== 'running').length);

	const sources = { browser: 'Browser', api: 'API', bucket: 'Bucket' } as const;

	/** 0.4 -> "<1 ms", 83.2 -> "83 ms", 1530 -> "1.53 s" */
	const duration = (ms: number) => (ms < 1 ? '<1 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);
</script>

<section aria-labelledby="uploads-title">
	<div class="head">
		<h2 id="uploads-title">Live log</h2>
		{#if settled > 0}
			<button type="button" onclick={queue.clear}>Clear log</button>
		{/if}
	</div>

	{#if queue.items.length === 0}
		<p class="empty">{empty}</p>
	{:else}
		<ol class="uploads">
			{#each queue.items as item (item.id)}
				<li class={item.status}>
					<div class="row">
						<span class="status" aria-hidden="true">
							{#if item.status === 'done'}
								<CircleCheck size={18} />
							{:else if item.status === 'failed'}
								<CircleAlert size={18} />
							{:else}
								<LoaderCircle size={18} class="spin" />
							{/if}
						</span>
						<span class="name" title={item.name}>{item.name}</span>
						<span class="meta mono">{formatBytes({ bytes: item.size })}</span>
						<span class="mode" title={item.mode === 'server' ? 'Through the server' : 'Direct to the bucket'}>
							{#if item.mode === 'server'}<Server size={14} aria-hidden="true" />Server{:else}<CloudUpload
									size={14}
									aria-hidden="true"
								/>Direct{/if}
						</span>
						<span class="meta mono total" aria-label="Total time">
							{item.totalMs === undefined ? 'running' : duration(item.totalMs)}
						</span>
					</div>

					<ol class="steps">
						{#each item.steps as step, index (index)}
							<li class={[step.status, { nested: step.depth === 1, warn: step.warn }]}>
								<span class="marker" aria-hidden="true">
									{#if step.status === 'running'}
										<LoaderCircle size={14} class="spin" />
									{:else if step.status === 'failed'}
										<CircleAlert size={14} />
									{:else if step.warn}
										<TriangleAlert size={14} />
									{:else}
										<CircleCheck size={14} />
									{/if}
								</span>
								<div class="body">
									<div class="line">
										<span class="label">{step.label}</span>
										<span class="source {step.source}">{sources[step.source]}</span>
										<span class="time mono">
											<span title="When the step started">+{duration(step.at)}</span>
											<span title="How long it took">{step.ms === undefined ? '…' : duration(step.ms)}</span>
										</span>
									</div>
									<p class="explain">{step.explain}</p>
									{#if step.progress !== undefined}
										{@const done = percent(step.progress.loaded, step.progress.total)}
										<div class="progress" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={100} aria-label="Upload progress">
											<div style:width="{done}%"></div>
										</div>
										<p class="detail mono">
											{formatBytes({ bytes: step.progress.loaded })} of {formatBytes({ bytes: step.progress.total })} · {done}%
										</p>
									{:else if step.status === 'running'}
										<div class="progress indeterminate" aria-hidden="true"><div></div></div>
									{/if}
									{#if step.detail !== undefined}
										<p class={['detail', { bad: step.status === 'failed' }]}>{step.detail}</p>
									{/if}
								</div>
							</li>
						{/each}
					</ol>

					{#if item.status === 'failed'}
						<p class="error" role="alert">Failed: {item.error}</p>
					{:else if item.status === 'done' && item.result !== undefined}
						{@render result(item.result)}
					{/if}
				</li>
			{/each}
		</ol>
	{/if}
</section>

<style>
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		margin-bottom: 0.75rem;
	}

	h2 {
		font-size: 1rem;
		font-weight: 600;
	}

	.head button {
		font: inherit;
		font-size: 0.8125rem;
		color: var(--text-muted);
		background: none;
		border: 0;
		padding: 0.25rem 0;
		cursor: pointer;
	}

	.head button:hover {
		color: var(--text);
	}

	.empty {
		padding: 2rem 1rem;
		text-align: center;
		font-size: 0.875rem;
		color: var(--text-muted);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-sunken);
		text-wrap: balance;
	}

	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
	}

	li {
		display: grid;
		gap: 0.625rem;
		padding: 0.875rem 1rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}

	.row {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		min-width: 0;
	}

	.status {
		display: flex;
		color: var(--accent);
	}

	.done .status {
		color: var(--success);
	}

	.failed .status {
		color: var(--danger);
	}

	.status :global(.spin) {
		animation: spin 900ms linear infinite;
	}

	.name {
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
		flex: 1;
	}

	.meta {
		color: var(--text-muted);
	}

	.mode {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.125rem 0.5rem;
		font-size: 0.75rem;
		font-weight: 500;
		color: var(--text-muted);
		background: var(--surface-sunken);
		border: 1px solid var(--border);
		border-radius: 999px;
	}

	.progress {
		height: 4px;
		background: var(--surface-sunken);
		border-radius: 999px;
		overflow: hidden;
	}

	.progress div {
		height: 100%;
		background: var(--accent);
		border-radius: inherit;
		transition: width 200ms var(--ease-out);
	}

	.progress.indeterminate div {
		width: 35%;
		animation: slide 1.1s var(--ease-out) infinite;
	}

	.total {
		min-width: 4.5rem;
		text-align: right;
	}

	.steps {
		gap: 0;
		border-top: 1px solid var(--border);
		padding-top: 0.5rem;
	}

	.steps li {
		display: grid;
		grid-template-columns: 1rem minmax(0, 1fr);
		gap: 0.5rem;
		padding: 0.375rem 0;
		background: none;
		border: 0;
		border-radius: 0;
		box-shadow: none;
	}

	.steps li.nested {
		margin-left: 1.5rem;
		padding-left: 0.75rem;
		border-left: 2px solid var(--border);
	}

	.marker {
		display: flex;
		padding-top: 0.125rem;
		color: var(--success);
	}

	.steps .running .marker {
		color: var(--accent);
	}

	.steps .failed .marker {
		color: var(--danger);
	}

	.steps .warn .marker {
		color: oklch(0.62 0.14 75);
	}

	.marker :global(.spin) {
		animation: spin 900ms linear infinite;
	}

	.body {
		display: grid;
		gap: 0.25rem;
		min-width: 0;
	}

	.line {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.label {
		font-size: 0.875rem;
		font-weight: 500;
	}

	.source {
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.source.api {
		color: var(--accent);
	}

	.time {
		margin-left: auto;
		display: flex;
		gap: 0.75rem;
		font-size: 0.75rem;
		color: var(--text-muted);
	}

	.time span:last-child {
		min-width: 4rem;
		text-align: right;
		color: var(--text);
	}

	.explain {
		font-size: 0.8125rem;
		color: var(--text-muted);
		text-wrap: pretty;
	}

	.detail {
		font-size: 0.8125rem;
		overflow-wrap: anywhere;
	}

	.detail.bad {
		color: var(--danger);
		font-weight: 500;
	}

	.error {
		font-size: 0.875rem;
		color: var(--danger);
		background: var(--danger-soft);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius-sm);
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@keyframes slide {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(290%);
		}
	}
</style>
