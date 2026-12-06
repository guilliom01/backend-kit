export type Progress = { readonly loaded: number; readonly total: number };

export type SendInput = {
	readonly method: 'POST' | 'PUT';
	readonly url: string;
	readonly body: Blob | string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly onProgress?: (progress: Progress) => void;
	/** Every byte left the browser; the response is still pending. */
	readonly onUploaded?: () => void;
	/** The API's steps as it works (NDJSON), before the response ends. */
	readonly onEvent?: (event: LiveEvent) => void;
};

/** A step the API reports about its own work; `at` is milliseconds since the request reached it. */
export type ServerStep = {
	/** Order in which the API opened it: matches a live `start` with its `end`. */
	readonly n: number;
	readonly id: string;
	readonly label: string;
	readonly explain: string;
	readonly status: 'ok' | 'failed';
	readonly at: number;
	readonly ms: number;
	readonly detail?: string;
};

export type LiveEvent =
	| { readonly type: 'start'; readonly n: number; readonly id: string; readonly label: string; readonly explain: string; readonly at: number }
	| { readonly type: 'end'; readonly step: ServerStep };

export type Sent = { readonly status: number; readonly text: string };

/** fetch cannot report upload progress, XMLHttpRequest can. */
export const send = ({ method, url, body, headers = {}, onProgress, onUploaded, onEvent }: SendInput) =>
	new Promise<Sent>((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open(method, url);
		for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
		xhr.upload.onprogress = (event) => {
			if (event.lengthComputable) onProgress?.({ loaded: event.loaded, total: event.total });
		};
		xhr.upload.onload = () => onUploaded?.();
		// The API answers with one JSON event per line; hand over each complete line as it arrives.
		let read = 0;
		const drain = () => {
			const end = xhr.responseText.lastIndexOf('\n') + 1;
			for (const line of xhr.responseText.slice(read, end).split('\n')) {
				try {
					const event = JSON.parse(line) as { type?: string };
					if (event.type === 'start' || event.type === 'end') onEvent?.(event as LiveEvent);
				} catch {
					// Not an event line (a plain JSON answer): `parse` reads it at the end.
				}
			}
			read = end;
		};
		xhr.onprogress = drain;
		xhr.onload = () => {
			drain();
			resolve({ status: xhr.status, text: xhr.responseText });
		};
		xhr.onerror = () => reject(new Error(`network error: ${method} ${new URL(url, location.href).host}`));
		xhr.send(body);
	});

/** An API failure: the module's own reason when the API sent one, plus the steps it got through. */
export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly steps: ReadonlyArray<ServerStep> = []
	) {
		super(message);
	}
}

export type Reply<T> = { readonly data: T; readonly steps: ReadonlyArray<ServerStep> };

/** The answer is one JSON body, or NDJSON whose last line (`done` or `error`) is that same body. */
export const parse = <T>({ status: httpStatus, text }: Sent): Reply<T> => {
	const body = (text.trim() === '' ? undefined : JSON.parse(text.trim().split('\n').at(-1)!)) as
		| { type?: string; status?: number; data?: T; error?: string; steps?: ReadonlyArray<ServerStep> }
		| undefined;
	const status = body?.type === 'error' ? (body.status ?? httpStatus) : httpStatus;
	if (status >= 200 && status < 300) return { data: body?.data as T, steps: body?.steps ?? [] };
	throw new ApiError(status, body?.error ?? `request failed with HTTP ${status}`, body?.steps);
};
