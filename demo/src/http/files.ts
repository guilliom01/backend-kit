import { Effect, Layer, ManagedRuntime, Match } from "effect";
import { Elysia, t } from "elysia";
import { FlociConfigLayer } from "../config/FlociConfig.ts";
import { deliver, settled, throttled, Trace, traced, type Step } from "./trace.ts";
import {
  confirmUpload,
  FileStorage,
  FileUploadLayer,
  requestUpload,
  uploadFile,
  type FileRules,
  type InvalidFile,
  type InvalidKeys,
  type InvalidOptions,
  type StorageError,
} from "../modules/file-upload/index.ts";

const runtime = ManagedRuntime.make(FileUploadLayer.pipe(Layer.provide(FlociConfigLayer)));

const KB = 1024;
const MB = 1024 * KB;

/**
 * What this demo accepts: a whitelist where each type can have its own limit; the rest use `maxBytes`.
 * The limits are small on purpose, so the sample files that break them stay light.
 */
export const rules = {
  types: {
    "application/pdf": { maxBytes: 100 * KB },
    "application/zip": { maxBytes: 500 * MB },
    "video/mp4": { maxBytes: 2048 * MB },
    "image/png": {},
    "image/jpeg": {},
    "text/plain": { maxBytes: 50 * KB },
    "text/csv": {},
    "application/json": { maxBytes: 50 * KB },
  },
  maxBytes: 150 * KB,
} satisfies FileRules;

/** What the API says about each call it makes while serving a request. */
const storageMetas = {
  write: () => ({
    id: "write",
    label: "Write to the bucket",
    explain:
      "The body is streamed into the bucket as a multipart upload, never held in memory. The size limit is enforced while reading and the write is aborted as soon as it is exceeded.",
  }),
  presignPut: () => ({
    id: "presign",
    label: "Sign the upload URL",
    explain: "Signs a short-lived PUT URL so the browser can send the file straight to the bucket.",
  }),
  stat: () => ({
    id: "stat",
    label: "Look up the uploaded object",
    explain:
      "Asks the bucket for the real size and content type of the object. The browser's declaration is not trusted.",
  }),
  head: () => ({
    id: "head",
    label: "Read the first bytes",
    explain:
      "Downloads only the first bytes of the object, to compare them with the signature of the declared type.",
  }),
  delete: () => ({
    id: "delete",
    label: "Delete the invalid object",
    explain: "The object broke a rule, so it is removed from the bucket instead of being kept.",
    cleanup: true,
  }),
};

const gaps = {
  presign: {
    label: "Validate the declaration",
    explain:
      "Checks the key, the declared type against the whitelist and the declared size against that type's limit.",
  },
  upload: {
    label: "Check rules, key and first bytes",
    explain:
      "Before writing anything, the API reads the first bytes of the stream and checks the declared type, its limit and its magic bytes.",
  },
  stat: {
    label: "Check the real type and size",
    explain:
      "The type reported by the bucket must be whitelisted and the real size within its limit.",
  },
  head: {
    label: "Check the magic bytes",
    explain:
      "The first bytes must match the signature of the declared type (for example %PDF- for a PDF).",
  },
};

/** `start` is the check the use case runs before its first call, so each route names it for what it does. */
const newTrace = ({
  start,
  request,
}: {
  readonly start?: keyof typeof gaps;
  readonly request: Request;
}) =>
  new Trace(
    { ...(start === undefined ? {} : { start: gaps[start] }), stat: gaps.stat, head: gaps.head },
    request,
  );

type FileUploadError = InvalidFile | InvalidKeys | InvalidOptions | StorageError;

const toHttpError = Match.type<FileUploadError>().pipe(
  Match.tagsExhaustive({
    InvalidFile: ({ reason }) => ({ code: 422, message: reason }) as const,
    StorageError: () => ({ code: 502, message: "storage is unavailable, try again" }) as const,
    InvalidKeys: () => ({ code: 500, message: "server misconfiguration" }) as const,
    InvalidOptions: () => ({ code: 500, message: "server misconfiguration" }) as const,
  }),
);

type Status = (
  code: 422 | 502 | 500,
  body: { readonly error: string; readonly steps: ReadonlyArray<Step> },
) => unknown;

const respond = <A>({
  effect,
  status,
  trace,
}: {
  readonly effect: Effect.Effect<A, FileUploadError, FileStorage>;
  readonly status: Status;
  readonly trace: Trace;
}) =>
  deliver({
    trace,
    status,
    run: () =>
      runtime.runPromise(
        Effect.gen(function* () {
          const storage = yield* FileStorage;
          return yield* effect.pipe(
            Effect.provideService(
              FileStorage,
              traced({ service: storage, trace, metas: storageMetas }),
            ),
          );
        }).pipe(settled({ trace, toHttpError })),
      ),
  });

/** `Quarterly Report (v2).PDF` -> `quarterly-report-v2-.pdf`: the name becomes part of the object key. */
const safeName = ({ name }: { readonly name: string }) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(-100) || "file";

/** Every upload gets its own folder, so two files with the same name never replace each other. */
const newKey = ({ name }: { readonly name: string }) =>
  `files/${crypto.randomUUID()}/${safeName({ name })}`;

// confirm deletes an invalid object: accept only keys shaped like the ones this server hands out.
const issuedKey = t.String({ pattern: "^files/[0-9a-f-]{36}/[a-z0-9._-]{1,100}$" });

export const files = new Elysia({ prefix: "/files" })
  .get("/rules", () => rules)
  // Through the server: the raw body is streamed to the bucket, checked and cut off at the limit on the way.
  .post(
    "/",
    ({ request, headers, status }) => {
      const trace = newTrace({ start: "upload", request });
      return request.body === null
        ? status(422, { error: "empty body", steps: trace.finish({ failure: "empty body" }) })
        : respond({
            effect: uploadFile({
              stream: throttled({ stream: request.body, latencyMs: trace.latencyMs }),
              key: newKey({ name: headers["x-file-name"] ?? "file" }),
              contentType: headers["content-type"] ?? "application/octet-stream",
              rules,
            }),
            status,
            trace,
          });
    },
    { parse: "none" },
  )
  // Presigned, step 1: validate what the client declares and hand out a URL to the bucket.
  .post(
    "/presign",
    ({ body, request, status }) =>
      respond({
        trace: newTrace({ start: "presign", request }),
        effect: requestUpload({
          key: newKey({ name: body.name }),
          contentType: body.contentType,
          size: body.size,
          rules,
        }),
        status,
      }),
    { body: t.Object({ name: t.String(), contentType: t.String(), size: t.Integer() }) },
  )
  // Presigned, step 2: check the real object (size, type, first bytes); an invalid one is deleted.
  .post(
    "/confirm",
    ({ body, request, status }) =>
      respond({
        effect: confirmUpload({ key: body.key, rules }),
        status,
        trace: newTrace({ request }),
      }),
    {
      body: t.Object({ key: issuedKey }),
    },
  );
