import type { LiveEvent, Progress, ServerStep } from './transport.ts';

/** Who does the work of a step: the browser, the API, or the bucket directly. */
export type Source = 'browser' | 'api' | 'bucket';

export type LogStep = {
	readonly id: string;
	readonly label: string;
	readonly explain: string;
	readonly source: Source;
	/** 1 for what the API reports about its own work during an API step. */
	readonly depth: 0 | 1;
	status: 'running' | 'ok' | 'failed';
	/** Milliseconds since the upload started. */
	readonly at: number;
	ms?: number;
	detail?: string;
	/** A note on a step that worked, for example a rule the file will break. */
	warn?: boolean;
	progress?: Progress;
};

export type StepHandle = {
	readonly at: number;
	progress: (progress: Progress) => void;
	ok: (detail?: string, options?: { readonly warn?: boolean }) => void;
	fail: (detail: string) => void;
};

/** Where an upload writes what it does. The queue implements it; the API client only talks to this. */
export type Recorder = {
	begin: (meta: { readonly label: string; readonly explain: string; readonly source: Source }) => StepHandle;
	/**
	 * The steps the API reports about its own work, timed from `from` (when the request started). `start` shows one
	 * running; `end` closes it, or adds it when it was never announced (a plain JSON answer).
	 */
	live: (input: { readonly from: number }) => {
		start: (event: Extract<LiveEvent, { type: 'start' }>) => void;
		end: (step: ServerStep) => void;
	};
};
