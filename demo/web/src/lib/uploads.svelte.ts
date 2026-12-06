import type { LogStep, Recorder } from './api/log.ts';
import type { Mode, UploadInput } from './api/uploads.ts';
import { latency } from './latency.svelte.ts';

export type Upload<R> = {
	readonly id: string;
	readonly name: string;
	readonly size: number;
	readonly mode: Mode;
	readonly startedAt: number;
	status: 'running' | 'done' | 'failed';
	steps: Array<LogStep>;
	/** Milliseconds from the first step to the last. */
	totalMs?: number;
	result?: R;
	error?: string;
};

/** Uploads of one module, newest first. Each file runs on its own; one failure never blocks the others. */
export class UploadQueue<R> {
	items = $state<Array<Upload<R>>>([]);

	constructor(
		private readonly run: (input: UploadInput) => Promise<R>,
		public check?: UploadInput['check']
	) {}

	add = ({ files, mode }: { readonly files: ReadonlyArray<File>; readonly mode: Mode }) => {
		for (const file of files) void this.start({ file, mode });
	};

	/** Keeps only what is still running. */
	clear = () => {
		this.items = this.items.filter((item) => item.status === 'running');
	};

	private recorder = (item: Upload<R>): Recorder => {
		const elapsed = () => performance.now() - item.startedAt;
		return {
			begin: ({ label, explain, source }) => {
				const at = elapsed();
				item.steps.push({ id: label, label, explain, source, depth: 0, status: 'running', at });
				// Read back through the proxy so mutations are tracked.
				const step = item.steps[item.steps.length - 1]!;
				const end = (status: 'ok' | 'failed', detail?: string, warn?: boolean) => {
					step.status = status;
					step.ms = elapsed() - at;
					step.detail = detail;
					step.warn = warn;
					step.progress = undefined;
				};
				return {
					at,
					progress: (progress) => (step.progress = progress),
					ok: (detail, options) => end('ok', detail, options?.warn),
					fail: (detail) => end('failed', detail)
				};
			},
			live: ({ from }) => {
				const open = new Map<number, LogStep>();
				const add = (step: Omit<LogStep, 'source' | 'depth' | 'at'> & { at: number }) => {
					item.steps.push({ ...step, source: 'api', depth: 1, at: from + step.at });
					return item.steps[item.steps.length - 1]!;
				};
				return {
					start: ({ n, id, label, explain, at }) => {
						open.set(n, add({ id, label, explain, status: 'running', at }));
					},
					end: ({ n, id, label, explain, status, at, ms, detail }) => {
						const step = open.get(n) ?? add({ id, label, explain, status, at });
						Object.assign(step, { status, ms, detail });
					}
				};
			}
		};
	};

	private start = async ({ file, mode }: { readonly file: File; readonly mode: Mode }) => {
		this.items.unshift({
			id: crypto.randomUUID(),
			name: file.name,
			size: file.size,
			mode,
			startedAt: performance.now(),
			status: 'running',
			steps: []
		});
		const item = this.items[0]!;
		try {
			item.result = await this.run({ file, mode, rec: this.recorder(item), check: this.check, latencyMs: latency.ms });
			item.status = 'done';
		} catch (error) {
			item.error = error instanceof Error ? error.message : String(error);
			item.status = 'failed';
		}
		item.totalMs = performance.now() - item.startedAt;
	};
}
