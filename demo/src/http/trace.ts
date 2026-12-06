import { Effect } from "effect";

/** One thing the API really did during a request, with when it started and how long it took. */
export type Step = {
  /** Order in which the step was opened: lets a client match a live `end` with its `start`. */
  readonly n: number;
  readonly id: string;
  readonly label: string;
  readonly explain: string;
  readonly status: "ok" | "failed";
  /** Milliseconds since the request reached the handler. */
  readonly at: number;
  readonly ms: number;
  readonly detail?: string;
};

type Meta = { readonly id: string; readonly label: string; readonly explain: string };
type CallMeta = Meta & { readonly cleanup?: boolean };
/** A check the use case does between two storage/processor calls, named after the call that came before it. */
type Gap = Omit<Meta, "id">;

/** What a client sees while the request runs (NDJSON, one event per line). */
export type TraceEvent =
  | {
      readonly type: "start";
      readonly n: number;
      readonly id: string;
      readonly label: string;
      readonly explain: string;
      readonly at: number;
    }
  | { readonly type: "end"; readonly step: Step };

const MAX_LATENCY_MS = 5000;

/**
 * DEMO ONLY. The `x-demo-latency-ms` header slows every step so a person can watch them. It lives in this HTTP
 * adapter and never in the kit modules; a real API would not accept it. Clamped to 0..5000, anything else is 0.
 */
export const latencyOf = ({ header }: { readonly header: string | null | undefined }) => {
  const ms = Number(header);
  return Number.isFinite(ms) ? Math.min(MAX_LATENCY_MS, Math.max(0, Math.round(ms))) : 0;
};

const wantsStream = ({ request }: { readonly request: Request }) =>
  request.headers.get("accept")?.includes("application/x-ndjson") === true;

/**
 * DEMO ONLY. Delays the first chunks of a body (a quarter of the latency each, at most 16 of them) so the read of an
 * upload is watchable without making a 300 MB upload take an hour.
 */
export const throttled = ({
  stream,
  latencyMs,
}: {
  readonly stream: ReadableStream<Uint8Array>;
  readonly latencyMs: number;
}) => {
  if (latencyMs === 0) return stream;
  let chunks = 0;
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: async (chunk, controller) => {
        if (chunks++ < 16) await Bun.sleep(latencyMs / 4);
        controller.enqueue(chunk);
      },
    }),
  );
};

const reasonOf = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "reason" in error &&
  typeof error.reason === "string"
    ? error.reason
    : typeof error === "object" && error !== null && "_tag" in error
      ? `${String(error._tag)}`
      : String(error);

/**
 * Records what a use case does: every call to a port (storage, image processor) is timed as it runs, and the pure
 * checks the use case does in between (rules, sizes, magic bytes) are timed as the gaps between those calls. The
 * modules stay untouched: the ports are wrapped in the HTTP adapter.
 */
export class Trace {
  private readonly all: Array<Step> = [];
  private readonly t0 = performance.now();
  private cursor = this.t0;
  private prev = "start";
  private count = 0;
  /** The check that is running between two calls: it has started (and been announced) but not ended. */
  private open: { readonly n: number } | undefined;
  private listener: ((event: TraceEvent) => void) | undefined;
  private readonly queued: Array<TraceEvent> = [];

  /** DEMO ONLY: how long every step waits (the `x-demo-latency-ms` header, see `latencyOf`). */
  readonly latencyMs: number;
  /** The client asked for the steps as they happen (`Accept: application/x-ndjson`). */
  readonly streaming: boolean;

  constructor(
    private readonly gaps: Readonly<Record<string, Gap>>,
    request?: Request,
  ) {
    this.latencyMs = latencyOf({ header: request?.headers.get("x-demo-latency-ms") });
    this.streaming = request !== undefined && wantsStream({ request });
    this.openGap();
  }

  /** Sends the events that already happened, then every later one as it happens. */
  listen = (listener: (event: TraceEvent) => void) => {
    this.listener = listener;
    for (const event of this.queued.splice(0)) listener(event);
  };

  private emit = (event: TraceEvent) =>
    this.listener ? this.listener(event) : this.queued.push(event);

  private wait = () => (this.latencyMs > 0 ? Effect.sleep(this.latencyMs) : Effect.void);

  private push = (
    step: Omit<Step, "at" | "ms"> & { readonly from: number; readonly to: number },
  ) => {
    const { from, to, ...rest } = step;
    const done = { ...rest, at: from - this.t0, ms: to - from };
    this.all.push(done);
    this.emit({ type: "end", step: done });
  };

  private begin = ({ meta, from }: { readonly meta: Meta; readonly from: number }) => {
    const n = this.count++;
    this.emit({ type: "start", n, ...meta, at: from - this.t0 });
    return n;
  };

  /** Announces the check that follows the call `prev` (or the start), if there is one. */
  private openGap = () => {
    const gap = this.gaps[this.prev];
    this.open =
      gap === undefined
        ? undefined
        : { n: this.begin({ meta: { ...gap, id: `check-${this.prev}` }, from: this.cursor }) };
  };

  private closeGap = ({ failed }: { readonly failed: boolean }) => {
    const gap = this.gaps[this.prev];
    const end = performance.now();
    if (gap !== undefined && this.open !== undefined) {
      this.push({
        ...gap,
        n: this.open.n,
        id: `check-${this.prev}`,
        status: failed ? "failed" : "ok",
        from: this.cursor,
        to: end,
      });
    }
    this.open = undefined;
    this.prev = "";
    this.cursor = end;
  };

  /** DEMO ONLY: lets the check that is still open take its share of the latency before the response closes it. */
  settle = Effect.suspend(() => (this.open === undefined ? Effect.void : this.wait()));

  call = <A, E, R>(meta: CallMeta, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    this.settle.pipe(
      Effect.andThen(
        Effect.suspend(() => {
          this.closeGap({ failed: meta.cleanup === true });
          const from = performance.now();
          const n = this.begin({ meta, from });
          const { cleanup: _cleanup, ...shown } = meta;
          const record = ({ status, detail }: { status: Step["status"]; detail?: string }) => {
            const to = performance.now();
            this.push({
              ...shown,
              n,
              status,
              ...(detail === undefined ? {} : { detail }),
              from,
              to,
            });
            this.prev = status === "ok" ? meta.id : "";
            this.cursor = to;
            this.openGap();
          };
          return this.wait().pipe(
            Effect.andThen(effect),
            Effect.tap(() => Effect.sync(() => record({ status: "ok" }))),
            Effect.tapError((error) =>
              Effect.sync(() => record({ status: "failed", detail: reasonOf(error) })),
            ),
          );
        }),
      ),
    );

  /** Closes the last check and returns the steps in the order they started. A failure is explained in plain words. */
  finish = ({ failure }: { readonly failure?: string } = {}) => {
    this.closeGap({ failed: failure !== undefined });
    return this.all
      .map((step) =>
        step.status === "failed" && step.detail === undefined ? { ...step, detail: failure } : step,
      )
      .sort((a, b) => a.at - b.at);
  };
}

type Wrapped<S> = { readonly [K in keyof S]?: (input: never) => CallMeta };

/** Wraps the methods named in `metas` so each call is recorded in the trace. Other methods pass through. */
export const traced = <S extends object>({
  service,
  trace,
  metas,
}: {
  readonly service: S;
  readonly trace: Trace;
  readonly metas: Wrapped<S>;
}): S => {
  const out: Record<string, unknown> = { ...(service as Record<string, unknown>) };
  for (const [name, meta] of Object.entries(metas) as Array<[string, (input: never) => CallMeta]>) {
    const original = (
      service as Record<string, (input: never) => Effect.Effect<unknown, unknown, never>>
    )[name]!;
    out[name] = (input: never) => trace.call(meta(input), original(input));
  }
  return out as S;
};

/** What a request ended with: the HTTP status and a body with `data` or `error`, and always the steps. */
export type Settled = { readonly status: number; readonly body: Record<string, unknown> };

/** Turns the use case's outcome into a `Settled`, after the last check had its share of the latency. */
export const settled =
  <E>({
    trace,
    toHttpError,
  }: {
    readonly trace: Trace;
    readonly toHttpError: (error: E) => { readonly code: number; readonly message: string };
  }) =>
  <A, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<Settled, never, R> =>
    effect.pipe(
      Effect.matchEffect({
        onSuccess: (data) =>
          trace.settle.pipe(
            Effect.map((): Settled => ({ status: 200, body: { data, steps: trace.finish() } })),
          ),
        onFailure: (error) => {
          const { code, message } = toHttpError(error);
          if (code >= 500) console.error(error);
          return trace.settle.pipe(
            Effect.map((): Settled => ({
              status: code,
              body: { error: message, steps: trace.finish({ failure: message }) },
            })),
          );
        },
      }),
    );

const encoder = new TextEncoder();

/**
 * Answers either as plain JSON, or, when the client asked for it, as NDJSON: one line per step event while the
 * request runs, then one last line (`done` or `error`) with the same body the JSON answer would have had.
 */
export const deliver = ({
  trace,
  run,
  status,
}: {
  readonly trace: Trace;
  readonly run: () => Promise<Settled>;
  readonly status: (code: never, body: never) => unknown;
}) =>
  trace.streaming
    ? new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            const line = (value: unknown) =>
              controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
            trace.listen(line);
            run().then(
              (done) => {
                line(
                  done.status === 200
                    ? { type: "done", ...done.body }
                    : { type: "error", status: done.status, ...done.body },
                );
                controller.close();
              },
              (error) => controller.error(error),
            );
          },
        }),
        { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } },
      )
    : run().then((done) =>
        done.status === 200
          ? done.body
          : (status as (code: number, body: unknown) => unknown)(done.status, done.body),
      );
