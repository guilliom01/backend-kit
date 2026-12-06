import { Effect, Option } from "effect";
import { InvalidImage, InvalidOptions } from "../domain/errors.ts";
import {
  DEFAULT_VARIANTS,
  formatForContentType,
  MAX_UPLOAD_BYTES,
  resolveFormatLimits,
  type FormatRules,
  type VariantSpec
} from "../domain/ImageVariant.ts";
import { validateKeys } from "../domain/ObjectKey.ts";
import { ImageStorage } from "./ImageStorage.ts";
import {
  DEFAULT_RETRY,
  uploadImage,
  withRetry,
  type UploadedImage,
  type UploadImageOptions
} from "./UploadImage.ts";

type Specs = ReadonlyArray<VariantSpec>;

export const DEFAULT_PRESIGN_SECONDS = 600;
/** S3 SigV4 caps presigned URLs at 7 days. */
export const MAX_PRESIGN_SECONDS = 7 * 24 * 60 * 60;

export type RequestImageUploadInput = {
  /** Staging key the browser uploads the original to. Use a fresh, unguessable key per upload. */
  readonly key: string;
  /** Declared by the client; checked again by `confirmImageUpload` against the real bytes. */
  readonly contentType: string;
  /** Declared size in bytes. */
  readonly size: number;
  readonly formats?: FormatRules;
  readonly maxUploadBytes?: number;
  /** Seconds until the URL expires. Defaults to `DEFAULT_PRESIGN_SECONDS`. */
  readonly expiresIn?: number;
};

export type PresignedUpload = {
  readonly url: string;
  readonly method: "PUT";
  /** Headers the client must send with the PUT. */
  readonly headers: { readonly "Content-Type": string };
  readonly key: string;
  readonly expiresAt: Date;
};

/** Validates what the client declares and returns a URL to PUT the original straight to the bucket. */
export const requestImageUpload = (input: RequestImageUploadInput) =>
  Effect.gen(function* () {
    const {
      key,
      size,
      formats,
      maxUploadBytes = MAX_UPLOAD_BYTES,
      expiresIn = DEFAULT_PRESIGN_SECONDS
    } = input;

    if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_PRESIGN_SECONDS) {
      return yield* new InvalidOptions({
        reason: `expiresIn must be an integer between 1 and ${MAX_PRESIGN_SECONDS} seconds, got ${expiresIn}`
      });
    }
    const limits = yield* resolveFormatLimits({ formats, maxUploadBytes });
    yield* validateKeys({ keys: [key] });

    const format = formatForContentType({ contentType: input.contentType });
    const limit = format === undefined ? undefined : limits.get(format);
    if (format === undefined || limit === undefined) {
      return yield* new InvalidImage({ reason: `unsupported content type: ${input.contentType}` });
    }
    if (!Number.isInteger(size) || size < 1 || size > limit) {
      return yield* new InvalidImage({ reason: `size must be between 1 and ${limit} bytes` });
    }

    const contentType = `image/${format}`;
    const storage = yield* ImageStorage;
    const url = yield* storage.presignPut({ key, contentType, expiresIn });
    return {
      url,
      method: "PUT",
      headers: { "Content-Type": contentType },
      key,
      expiresAt: new Date(Date.now() + expiresIn * 1000)
    } satisfies PresignedUpload as PresignedUpload;
  }).pipe(Effect.withSpan("requestImageUpload"));

export type ConfirmImageUploadInput<S extends Specs = typeof DEFAULT_VARIANTS> =
  UploadImageOptions<S> & {
    /** The staging key passed to `requestImageUpload`. */
    readonly uploadKey: string;
  };

/**
 * Checks the uploaded original for real (the client may have sent anything), generates the variants with the same
 * pipeline as `uploadImage` and deletes the staging object. An invalid upload is deleted too; after a storage
 * failure the staging object is kept so the confirmation can be repeated.
 */
export const confirmImageUpload = <const S extends Specs = typeof DEFAULT_VARIANTS>(
  input: ConfirmImageUploadInput<S>
) =>
  Effect.gen(function* () {
    const { uploadKey, ...options } = input;
    const retrying = withRetry(options.retry ?? DEFAULT_RETRY);
    const storage = yield* ImageStorage;

    const limits = yield* resolveFormatLimits({
      formats: options.formats,
      maxUploadBytes: options.maxUploadBytes ?? MAX_UPLOAD_BYTES
    });
    const ceiling = Math.max(...limits.values());
    const discard = storage.deleteMany({ keys: [uploadKey] }).pipe(retrying);

    const stat = yield* storage.stat({ key: uploadKey }).pipe(retrying);
    if (Option.isNone(stat)) {
      return yield* new InvalidImage({ reason: "upload not found" });
    }
    if (stat.value.size === 0 || stat.value.size > ceiling) {
      yield* discard;
      return yield* new InvalidImage({ reason: `size must be between 1 and ${ceiling} bytes` });
    }

    const bytes = yield* storage.get({ key: uploadKey }).pipe(retrying);
    const image = yield* uploadImage<S>({ ...options, bytes }).pipe(
      Effect.tapError((error) =>
        error._tag === "InvalidImage" || error._tag === "ImageProcessingError"
          ? discard
          : Effect.void
      )
    );

    const variants: ReadonlyArray<{ readonly key: string }> = Object.values(image.variants);
    if (!variants.some((variant) => variant.key === uploadKey)) yield* discard;
    return image as UploadedImage<S>;
  }).pipe(Effect.withSpan("confirmImageUpload"));
