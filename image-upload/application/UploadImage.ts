import { Effect, Schedule, type Duration } from "effect";
import {
  InvalidImage,
  InvalidKeys,
  InvalidOptions,
  type ImageProcessingError,
  type InvalidSpecs,
  type StorageError
} from "../domain/errors.ts";
import {
  DEFAULT_VARIANTS,
  extensionFor,
  MAX_UPLOAD_BYTES,
  ORIGINAL,
  resolveFormatLimits,
  validateSpecs,
  type FormatRules,
  type VariantSpec
} from "../domain/ImageVariant.ts";
import { validateKeys, type KeyFn } from "../domain/ObjectKey.ts";
import { ImageProcessor } from "./ImageProcessor.ts";
import { ImageStorage } from "./ImageStorage.ts";

export type StoredVariant = {
  readonly key: string;
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly contentType: string;
};

/** Exponential backoff with jitter, `times` retries after the first attempt (0 disables retries). */
export type RetryPolicy = {
  readonly times: number;
  readonly baseDelay: Duration.Input;
};

export const DEFAULT_RETRY: RetryPolicy = { times: 3, baseDelay: "200 millis" };

type Specs = ReadonlyArray<VariantSpec>;

/** The image itself: bytes already in memory, or a stream read up to the size limit (and no further). */
export type ImageSource =
  | { readonly bytes: Uint8Array; readonly stream?: never }
  | { readonly stream: ReadableStream<Uint8Array>; readonly bytes?: never };

export type UploadImageOptions<S extends Specs = typeof DEFAULT_VARIANTS> = {
  /** Where each variant is stored. Deterministic: the same key is the same object, and uploading replaces it. See `prefixed`. */
  readonly key: KeyFn;
  /** Variants to generate. Defaults to `DEFAULT_VARIANTS`; pass your own list (or extend the defaults). */
  readonly specs?: S;
  /** Retry policy for storage operations. Defaults to `DEFAULT_RETRY`. */
  readonly retry?: RetryPolicy;
  /** Largest accepted file, in bytes. Defaults to `MAX_UPLOAD_BYTES`; raise or lower it per call. */
  readonly maxUploadBytes?: number;
  /** Accepted formats, each with an optional own limit. Defaults to every allowed format with `maxUploadBytes`. */
  readonly formats?: FormatRules;
};

export type UploadImageInput<S extends Specs = typeof DEFAULT_VARIANTS> = UploadImageOptions<S> &
  ImageSource;

export type UploadedImage<S extends Specs = typeof DEFAULT_VARIANTS> = {
  readonly variants: { readonly [K in S[number]["name"]]: StoredVariant };
};

export const withRetry =
  ({ times, baseDelay }: RetryPolicy) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.retry(effect, { schedule: Schedule.jittered(Schedule.exponential(baseDelay)), times });

const tooBig = ({ maxBytes }: { readonly maxBytes: number }) =>
  new InvalidImage({ reason: `size must be between 1 and ${maxBytes} bytes` });

/** Reads the whole stream, but stops (and cancels it) as soon as it goes over `maxBytes`. */
const readLimited = ({
  stream,
  maxBytes
}: {
  readonly stream: ReadableStream<Uint8Array>;
  readonly maxBytes: number;
}) =>
  Effect.tryPromise({
    try: async () => {
      const reader = stream.getReader();
      const chunks: Array<Uint8Array> = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          return undefined;
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return bytes;
    },
    catch: (cause) => new InvalidImage({ reason: `the upload could not be read: ${String(cause)}` })
  }).pipe(
    Effect.flatMap((bytes) =>
      bytes === undefined ? Effect.fail(tooBig({ maxBytes })) : Effect.succeed(bytes)
    )
  );

export const uploadImage = <const S extends Specs = typeof DEFAULT_VARIANTS>(
  input: UploadImageInput<S>
) =>
  Effect.gen(function* () {
    const { key, retry = DEFAULT_RETRY, maxUploadBytes = MAX_UPLOAD_BYTES, formats } = input;
    const specs: Specs = input.specs ?? DEFAULT_VARIANTS;

    const limits = yield* resolveFormatLimits({ formats, maxUploadBytes });
    yield* validateSpecs({ specs });
    // The format is unknown until the bytes are inspected, so the largest limit bounds the read.
    const ceiling = Math.max(...limits.values());

    const bytes =
      input.bytes !== undefined
        ? input.bytes
        : yield* readLimited({ stream: input.stream, maxBytes: ceiling });
    if (bytes.byteLength === 0 || bytes.byteLength > ceiling) {
      return yield* tooBig({ maxBytes: ceiling });
    }

    const processor = yield* ImageProcessor;
    const storage = yield* ImageStorage;

    const info = yield* processor.inspect({ bytes });
    const limit = limits.get(info.format);
    if (limit === undefined) {
      return yield* new InvalidImage({ reason: `unsupported format: ${info.format}` });
    }
    if (bytes.byteLength > limit) {
      return yield* new InvalidImage({
        reason: `a ${info.format} image must be at most ${limit} bytes`
      });
    }

    const retrying = withRetry(retry);

    const keys = yield* Effect.try({
      try: () =>
        specs.map((spec) =>
          key({
            spec,
            extension: spec.name === ORIGINAL ? extensionFor({ format: info.format }) : "webp"
          })
        ),
      catch: (cause) => new InvalidKeys({ reason: `the key function threw: ${String(cause)}` })
    });
    yield* validateKeys({ keys });

    // Render everything before writing anything, so a processing failure never leaves objects behind.
    const rendered = yield* Effect.forEach(
      specs,
      (spec) =>
        spec.name === ORIGINAL
          ? Effect.succeed({ bytes, width: info.width, height: info.height })
          : processor.render({ bytes, spec }),
      { concurrency: 3 }
    );

    // Keys are deterministic and writes replace what is there. A storage failure leaves the objects already written:
    // nothing is deleted (we cannot tell new objects from previous ones), and repeating the upload overwrites them.
    const entries = yield* Effect.forEach(
      specs,
      (spec, i) => {
        const key = keys[i]!;
        const { width, height, bytes: data } = rendered[i]!;
        const contentType = spec.name === ORIGINAL ? `image/${info.format}` : "image/webp";
        return storage.put({ key, bytes: data, contentType }).pipe(
          retrying,
          Effect.map(
            () =>
              [
                spec.name,
                { key, url: storage.publicUrl({ key }), width, height, contentType }
              ] as const
          )
        );
      },
      { concurrency: 3 }
    );

    return { variants: Object.fromEntries(entries) } as UploadedImage<S>;
  }).pipe(Effect.withSpan("uploadImage"));

export type UploadImageError =
  | InvalidImage
  | InvalidSpecs
  | InvalidKeys
  | InvalidOptions
  | ImageProcessingError
  | StorageError;

export type UploadImagesInput<S extends Specs = typeof DEFAULT_VARIANTS> = Omit<
  UploadImageOptions<S>,
  "key"
> & {
  /** Each image with its own key function; the other options apply to all of them. */
  readonly images: ReadonlyArray<ImageSource & Pick<UploadImageOptions<S>, "key">>;
};

export type UploadImageResult<S extends Specs = typeof DEFAULT_VARIANTS> =
  | { readonly _tag: "Uploaded"; readonly image: UploadedImage<S> }
  | { readonly _tag: "Failed"; readonly error: UploadImageError };

/** Uploads every image it can: one failure never stops the others. Results keep the input order. */
export const uploadImages = <const S extends Specs = typeof DEFAULT_VARIANTS>({
  images,
  ...options
}: UploadImagesInput<S>) =>
  Effect.forEach(
    images,
    (image) =>
      uploadImage<S>({ ...options, ...image }).pipe(
        Effect.match({
          onSuccess: (image): UploadImageResult<S> => ({ _tag: "Uploaded", image }),
          onFailure: (error): UploadImageResult<S> => ({ _tag: "Failed", error })
        })
      ),
    // Each upload already writes its variants concurrently; keep the batch bounded.
    { concurrency: 2 }
  ).pipe(Effect.withSpan("uploadImages"));
