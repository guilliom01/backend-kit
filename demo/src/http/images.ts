import { Effect, Layer, ManagedRuntime, Match } from "effect";
import { Elysia, t } from "elysia";
import { FlociConfigLayer } from "../config/FlociConfig.ts";
import { deliver, settled, throttled, Trace, traced, type Step } from "./trace.ts";
import {
  confirmImageUpload,
  ImageProcessor,
  ImageStorage,
  ImageUploadLayer,
  prefixed,
  requestImageUpload,
  uploadImage,
  type UploadImageError,
} from "../modules/image-upload/index.ts";

// Built once and shared by every request (one S3 client).
const runtime = ManagedRuntime.make(ImageUploadLayer.pipe(Layer.provide(FlociConfigLayer)));

/** Small on purpose, so the sample images that break the limit stay light. Real apps raise it (phone photos are MBs). */
export const maxUploadBytes = 150 * 1024;

/** What this demo accepts, for the page to show. The formats come from the module's allowed formats. */
export const imageRules = {
  types: ["image/jpeg", "image/png", "image/webp"],
  maxBytes: maxUploadBytes,
};

const baseName = ({ key }: { readonly key: string }) => key.split("/").pop() ?? key;

/** What the API says about each call it makes while serving a request. */
const storageMetas = {
  put: ({ key }: { readonly key: string }) => ({
    id: "put",
    label: `Store ${baseName({ key })}`,
    explain: "Writes one variant to the bucket (retried when the storage fails for a moment).",
  }),
  presignPut: () => ({
    id: "presign",
    label: "Sign the upload URL",
    explain:
      "Signs a short-lived PUT URL to a staging key, so the browser can send the original straight to the bucket.",
  }),
  stat: () => ({
    id: "stat",
    label: "Look up the staged object",
    explain: "Asks the bucket for the real size of what the browser uploaded.",
  }),
  get: () => ({
    id: "get",
    label: "Download the staged original",
    explain: "Reads the uploaded bytes so they can be inspected and resized.",
  }),
  deleteMany: () => ({
    id: "delete",
    label: "Delete the staged original",
    explain:
      "The staging object is removed: it was either invalid or already turned into variants.",
    cleanup: true,
  }),
};

const processorMetas = {
  inspect: () => ({
    id: "inspect",
    label: "Detect the real format",
    explain:
      "Reads the magic bytes and the dimensions. The file name and the declared type are ignored.",
  }),
  render: ({ spec }: { readonly spec: { readonly name: string; readonly maxSize?: number } }) => ({
    id: "render",
    label: `Generate ${spec.name}`,
    explain: `Resizes the image to fit ${spec.maxSize ?? "its original size"} px and encodes it as WebP.`,
  }),
};

const gaps = {
  presign: {
    label: "Validate the declaration",
    explain:
      "Checks that the declared type is an allowed image format and the declared size is within that format's limit.",
  },
  upload: {
    label: "Read the upload",
    explain:
      "The body is read up to the largest allowed size; anything bigger is cut off right there.",
  },
  stat: {
    label: "Check the staged size",
    explain: "The real size reported by the bucket must be within the largest limit.",
  },
  inspect: {
    label: "Check the format and its limit",
    explain: "The detected format must be allowed and the image within that format's own limit.",
  },
};

const newTrace = ({
  start,
  request,
}: {
  readonly start?: keyof typeof gaps;
  readonly request: Request;
}) =>
  new Trace(
    {
      ...(start === undefined ? {} : { start: gaps[start] }),
      stat: gaps.stat,
      inspect: gaps.inspect,
    },
    request,
  );

const toHttpError = Match.type<UploadImageError>().pipe(
  Match.tagsExhaustive({
    InvalidImage: ({ reason }) => ({ code: 422, message: reason }) as const,
    ImageProcessingError: () =>
      ({ code: 422, message: "the image could not be processed" }) as const,
    StorageError: () => ({ code: 502, message: "storage is unavailable, try again" }) as const,
    InvalidSpecs: () => ({ code: 500, message: "server misconfiguration" }) as const,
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
  readonly effect: Effect.Effect<A, UploadImageError, ImageProcessor | ImageStorage>;
  readonly status: Status;
  readonly trace: Trace;
}) =>
  deliver({
    trace,
    status,
    run: () =>
      runtime.runPromise(
        Effect.gen(function* () {
          const storage = yield* ImageStorage;
          const processor = yield* ImageProcessor;
          return yield* effect.pipe(
            Effect.provideService(
              ImageStorage,
              traced({ service: storage, trace, metas: storageMetas }),
            ),
            Effect.provideService(
              ImageProcessor,
              traced({ service: processor, trace, metas: processorMetas }),
            ),
          );
        }).pipe(settled({ trace, toHttpError })),
      ),
  });

// Ids and staging keys become object keys, so only a safe charset reaches the storage.
const id = t.String({ pattern: "^[a-z0-9-]{1,64}$" });
// confirm deletes the staging object: accept only keys this server handed out, never an arbitrary key.
const stagingKey = t.String({ pattern: "^staging/images/[0-9a-f-]{36}$" });

export const images = new Elysia({ prefix: "/images" })
  .get("/rules", () => imageRules)
  // Through the server: the raw body is streamed into the module, which stops reading past the limit.
  .post(
    "/:id",
    ({ params, request, status }) => {
      const trace = newTrace({ start: "upload", request });
      return request.body === null
        ? status(422, { error: "empty body", steps: trace.finish({ failure: "empty body" }) })
        : respond({
            trace,
            effect: uploadImage({
              stream: throttled({ stream: request.body, latencyMs: trace.latencyMs }),
              key: prefixed({ prefix: `images/${params.id}` }),
              maxUploadBytes,
            }).pipe(Effect.map(({ variants }) => variants)),
            status,
          });
    },
    { params: t.Object({ id }), parse: "none" },
  )
  // Presigned, step 1: validate what the client declares and hand out a URL to the bucket.
  .post(
    "/presign",
    ({ body, request, status }) =>
      respond({
        trace: newTrace({ start: "presign", request }),
        effect: requestImageUpload({
          key: `staging/images/${crypto.randomUUID()}`,
          contentType: body.contentType,
          size: body.size,
          maxUploadBytes,
        }),
        status,
      }),
    { body: t.Object({ contentType: t.String(), size: t.Integer() }) },
  )
  // Presigned, step 2: check the uploaded original and generate the variants.
  .post(
    "/:id/confirm",
    ({ params, body, request, status }) =>
      respond({
        trace: newTrace({ request }),
        effect: confirmImageUpload({
          uploadKey: body.uploadKey,
          key: prefixed({ prefix: `images/${params.id}` }),
          maxUploadBytes,
        }).pipe(Effect.map(({ variants }) => variants)),
        status,
      }),
    { params: t.Object({ id }), body: t.Object({ uploadKey: stagingKey }) },
  );
