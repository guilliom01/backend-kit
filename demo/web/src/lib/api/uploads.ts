import type { Recorder, StepHandle } from './log.ts';
import { ApiError, parse, send, type LiveEvent, type Reply, type ServerStep } from './transport.ts';
import { formatBytes } from '../format.ts';

export type Mode = 'server' | 'direct';

export type UploadInput = {
	readonly file: File;
	readonly mode: Mode;
	readonly rec: Recorder;
	/** DEMO ONLY: how long every step waits, here and in the API (the `x-demo-latency-ms` header). */
	readonly latencyMs: number;
	/** The rule this file will break, if any. Informative: the API is the only authority. */
	readonly check?: (file: File) => string | undefined;
};

export type StoredFile = { key: string; url: string; size: number; contentType: string };

export type Variant = { key: string; url: string; width: number; height: number; contentType: string };
export type Variants = Record<string, Variant>;

export type FileRules = {
	readonly types: Readonly<Record<string, { readonly maxBytes?: number }>>;
	readonly maxBytes: number;
};

export type ImageRules = { readonly types: ReadonlyArray<string>; readonly maxBytes: number };

type Presigned = { url: string; key: string; headers: Record<string, string> };

const contentTypeOf = ({ file }: { readonly file: File }) => file.type || 'application/octet-stream';

const getRules = async <T>({ url }: { readonly url: string }) => {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return (await res.json()) as T;
};

export const fetchFileRules = () => getRules<FileRules>({ url: '/api/files/rules' });
export const fetchImageRules = () => getRules<ImageRules>({ url: '/api/images/rules' });

/** What the browser can tell before sending anything, from the rules the API publishes. */
export const checkFileRules =
	({ rules }: { readonly rules: FileRules }) =>
	(file: File) => {
		const type = contentTypeOf({ file });
		const rule = rules.types[type];
		if (rule === undefined) return `${type} is not in the whitelist`;
		const limit = rule.maxBytes ?? rules.maxBytes;
		return file.size > limit ? `${formatBytes({ bytes: file.size })} is over the ${formatBytes({ bytes: limit })} limit for ${type}` : undefined;
	};

export const checkImageRules =
	({ rules }: { readonly rules: ImageRules }) =>
	(file: File) => {
		if (!rules.types.includes(file.type)) return `${contentTypeOf({ file })} is not an allowed image format`;
		return file.size > rules.maxBytes ? `${formatBytes({ bytes: file.size })} is over the ${formatBytes({ bytes: rules.maxBytes })} limit` : undefined;
	};

const lag = ({ latencyMs }: { readonly latencyMs: number }) =>
	latencyMs > 0 ? new Promise<void>((resolve) => setTimeout(resolve, latencyMs)) : Promise.resolve();

/** What every call to the API carries: the demo delay, and the request for steps as they happen. */
const apiHeaders = ({ latencyMs }: { readonly latencyMs: number }) => ({
	Accept: 'application/x-ndjson',
	'x-demo-latency-ms': String(latencyMs)
});

/** Shows the API's steps as they arrive; `settle` adds any the stream did not carry and closes the rest. */
const liveSteps = ({ rec, from }: { readonly rec: Recorder; readonly from: number }) => {
	const live = rec.live({ from });
	return {
		onEvent: (event: LiveEvent) => (event.type === 'start' ? live.start(event) : live.end(event.step)),
		settle: (steps: ReadonlyArray<ServerStep>) => steps.forEach(live.end)
	};
};

const picked = async ({ file, rec, check, latencyMs }: Pick<UploadInput, 'file' | 'rec' | 'check' | 'latencyMs'>) => {
	const first = rec.begin({
		label: 'File picked',
		explain: 'What the browser knows about the file. The type comes from the file extension, not from its bytes.',
		source: 'browser'
	});
	await lag({ latencyMs });
	first.ok(`${file.name} · ${file.type || 'no type'} · ${formatBytes({ bytes: file.size })}`);
	const problem = check?.(file);
	const second = rec.begin({
		label: 'Browser pre-check',
		explain:
			'Compares the file with the rules the API publishes. A real app could stop here; this demo sends it anyway so you can see what the API does.',
		source: 'browser'
	});
	await lag({ latencyMs });
	second.ok(problem === undefined ? 'Looks fine against the published rules.' : `Would be refused: ${problem}. Sending anyway.`, {
		warn: problem !== undefined
	});
};

const failed = ({ step, error }: { readonly step: StepHandle; readonly error: unknown }) =>
	step.fail(error instanceof Error ? error.message : String(error));

/** One call to the API: a step, and under it the steps the API reports about its own work, live. */
const callApi = async <T>({
	rec,
	latencyMs,
	label,
	explain,
	url,
	data
}: {
	readonly rec: Recorder;
	readonly latencyMs: number;
	readonly label: string;
	readonly explain: string;
	readonly url: string;
	readonly data: unknown;
}) => {
	const step = rec.begin({ label, explain, source: 'api' });
	const steps = liveSteps({ rec, from: step.at });
	try {
		await lag({ latencyMs });
		const reply: Reply<T> = parse<T>(
			await send({
				method: 'POST',
				url,
				body: JSON.stringify(data),
				headers: { 'Content-Type': 'application/json', ...apiHeaders({ latencyMs }) },
				onEvent: steps.onEvent
			})
		);
		step.ok();
		steps.settle(reply.steps);
		return reply.data;
	} catch (error) {
		if (error instanceof ApiError && error.steps.length > 0) {
			step.fail(`HTTP ${error.status}`);
			steps.settle(error.steps);
		} else failed({ step, error });
		throw error;
	}
};

/** The bucket answers with S3 XML, not the API's `{ error }`. */
const putToBucket = async ({
	upload,
	file,
	rec,
	latencyMs
}: {
	readonly upload: Presigned;
	readonly file: File;
	readonly rec: Recorder;
	readonly latencyMs: number;
}) => {
	const step = rec.begin({
		label: 'Upload straight to the bucket',
		explain: 'The browser PUTs the file to the signed URL. The API is not involved, so no rule is enforced here.',
		source: 'bucket'
	});
	try {
		await lag({ latencyMs });
		const { status } = await send({
			method: 'PUT',
			url: upload.url,
			body: file,
			headers: upload.headers,
			onProgress: step.progress
		});
		if (status < 200 || status >= 300) {
			throw new Error(`the bucket refused the upload (HTTP ${status}); is its CORS configured?`);
		}
		await lag({ latencyMs });
		step.ok(`${formatBytes({ bytes: file.size })} sent`);
	} catch (error) {
		failed({ step, error });
		throw error;
	}
};

/** Streams the raw body: the upload is one step, the API's work on it (which overlaps) is the next. */
const streamToApi = async <T>({
	rec,
	latencyMs,
	file,
	url,
	headers
}: {
	readonly rec: Recorder;
	readonly latencyMs: number;
	readonly file: File;
	readonly url: string;
	readonly headers: Record<string, string>;
}) => {
	const sending = rec.begin({
		label: 'Stream the file to the API',
		explain: 'The raw bytes travel to the API in one request. The API reads them as they arrive.',
		source: 'browser'
	});
	let working: StepHandle | undefined;
	const startWorking = () => {
		working ??= rec.begin({
			label: 'The API validates and stores it',
			explain: 'While the bytes arrive the API checks the rules, then writes them to the bucket. Its own steps are listed below.',
			source: 'api'
		});
	};
	const steps = liveSteps({ rec, from: sending.at });
	try {
		await lag({ latencyMs });
		const sent = await send({
			method: 'POST',
			url,
			body: file,
			headers: { ...headers, ...apiHeaders({ latencyMs }) },
			onProgress: sending.progress,
			onUploaded: () => {
				sending.ok(`${formatBytes({ bytes: file.size })} sent`);
				startWorking();
			},
			// The API can start answering before the last byte is out: its step must exist before its children.
			onEvent: (event) => {
				startWorking();
				steps.onEvent(event);
			}
		});
		startWorking();
		const step = working!;
		try {
			const reply = parse<T>(sent);
			step.ok();
			steps.settle(reply.steps);
			return reply.data;
		} catch (error) {
			if (error instanceof ApiError && error.steps.length > 0) {
				step.fail(`HTTP ${error.status}`);
				steps.settle(error.steps);
			} else failed({ step, error });
			throw error;
		}
	} catch (error) {
		// A network failure before the upload ended belongs to the sending step.
		if (!(error instanceof ApiError)) failed({ step: working ?? sending, error });
		throw error;
	}
};

export const uploadFile = async ({ file, mode, rec, check, latencyMs }: UploadInput) => {
	await picked({ file, rec, check, latencyMs });
	const contentType = contentTypeOf({ file });
	if (mode === 'server') {
		return streamToApi<StoredFile>({
			rec,
			latencyMs,
			file,
			url: '/api/files',
			headers: { 'Content-Type': contentType, 'X-File-Name': file.name }
		});
	}
	const upload = await callApi<Presigned>({
		rec,
		latencyMs,
		label: 'Ask the API for a presigned URL',
		explain: 'The API validates what the browser declares (name, type, size) before signing anything.',
		url: '/api/files/presign',
		data: { name: file.name, contentType, size: file.size }
	});
	await putToBucket({ upload, file, rec, latencyMs });
	return callApi<StoredFile>({
		rec,
		latencyMs,
		label: 'Ask the API to confirm the upload',
		explain: 'The bucket enforces nothing, so the API reads the real object and deletes it if it breaks a rule.',
		url: '/api/files/confirm',
		data: { key: upload.key }
	});
};

/** Lowercase, dash-separated and unique: the API turns it into the images/<id>/ folder. */
const imageId = ({ file }: { readonly file: File }) => {
	const base = file.name
		.replace(/\.[^.]*$/, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40);
	return `${base || 'image'}-${crypto.randomUUID().slice(0, 8)}`;
};

export const uploadImage = async ({ file, mode, rec, check, latencyMs }: UploadInput) => {
	await picked({ file, rec, check, latencyMs });
	const id = imageId({ file });
	if (mode === 'server') {
		return streamToApi<Variants>({ rec, latencyMs, file, url: `/api/images/${id}`, headers: { 'Content-Type': contentTypeOf({ file }) } });
	}
	const upload = await callApi<Presigned>({
		rec,
		latencyMs,
		label: 'Ask the API for a presigned URL',
		explain: 'The API validates the declared type and size, then signs a URL to a staging key.',
		url: '/api/images/presign',
		data: { contentType: contentTypeOf({ file }), size: file.size }
	});
	await putToBucket({ upload, file, rec, latencyMs });
	return callApi<Variants>({
		rec,
		latencyMs,
		label: 'Ask the API to confirm and process the upload',
		explain: 'The API reads the staged original, checks it for real, generates the variants and deletes the staging object.',
		url: `/api/images/${id}/confirm`,
		data: { uploadKey: upload.key }
	});
};
