import { Clock, Effect, Option } from "effect";
import { InvalidFile, InvalidOptions } from "../domain/errors.ts";
import {
  checkSize,
  limitFor,
  normalizeContentType,
  resolveRules,
  type FileRules
} from "../domain/FileRules.ts";
import { checkSignature, SIGNATURE_BYTES } from "../domain/FileSignature.ts";
import { validateKey } from "../domain/ObjectKey.ts";
import { FileStorage } from "./FileStorage.ts";
import { DEFAULT_RETRY, withRetry, type RetryPolicy } from "./Retry.ts";
import type { StoredFile } from "./StoredFile.ts";

/** Seconds a presigned URL stays valid by default (10 minutes). */
export const DEFAULT_EXPIRES_IN = 600;
/** The longest expiry S3 SigV4 accepts (7 days). */
export const MAX_EXPIRES_IN = 7 * 24 * 60 * 60;

export type RequestUploadInput = {
  /** Where the client will upload. Uploading to an existing key replaces it: prefer unique keys. */
  readonly key: string;
  /** Declared MIME type; the client must send it as `Content-Type`. */
  readonly contentType: string;
  /** Declared size in bytes, checked against the type's limit (and again by `confirmUpload`). */
  readonly size: number;
  readonly rules: FileRules;
  /** Seconds until the URL expires. Defaults to `DEFAULT_EXPIRES_IN`, at most `MAX_EXPIRES_IN`. */
  readonly expiresIn?: number;
};

export type PresignedUpload = {
  readonly url: string;
  readonly method: "PUT";
  readonly headers: { readonly "Content-Type": string };
  readonly key: string;
  readonly expiresAt: Date;
};

/** Validates what the client declares and returns a URL it can PUT the file to directly. */
export const requestUpload = ({
  key,
  contentType,
  size,
  rules,
  expiresIn = DEFAULT_EXPIRES_IN
}: RequestUploadInput) =>
  Effect.gen(function* () {
    const resolved = yield* resolveRules({ rules });
    yield* validateKey({ key });
    if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_EXPIRES_IN) {
      return yield* new InvalidOptions({
        reason: `expiresIn must be an integer between 1 and ${MAX_EXPIRES_IN} seconds, got ${expiresIn}`
      });
    }
    const type = normalizeContentType({ contentType });
    const limit = yield* limitFor({ rules: resolved, contentType: type });
    yield* checkSize({ size, limit });

    const storage = yield* FileStorage;
    const url = yield* storage.presignPut({ key, contentType: type, expiresIn });
    const now = yield* Clock.currentTimeMillis;
    return {
      url,
      method: "PUT",
      headers: { "Content-Type": type },
      key,
      expiresAt: new Date(now + expiresIn * 1000)
    } satisfies PresignedUpload;
  }).pipe(Effect.withSpan("requestUpload"));

export type ConfirmUploadInput = {
  readonly key: string;
  /** The same rules passed to `requestUpload`. */
  readonly rules: FileRules;
  /** Retry policy for storage calls. Defaults to `DEFAULT_RETRY`. */
  readonly retry?: RetryPolicy;
};

/**
 * Checks the object the client uploaded: real type allowed, real size within its limit, first bytes matching the
 * type's signature. Any violation deletes the object. Mandatory: a presigned URL alone does not enforce any rule.
 */
export const confirmUpload = ({ key, rules, retry = DEFAULT_RETRY }: ConfirmUploadInput) =>
  Effect.gen(function* () {
    const resolved = yield* resolveRules({ rules });
    yield* validateKey({ key });
    const storage = yield* FileStorage;
    const retrying = withRetry(retry);

    const stat = yield* storage.stat({ key }).pipe(
      retrying,
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new InvalidFile({ reason: "upload not found" })),
          onSome: Effect.succeed
        })
      )
    );
    const contentType = normalizeContentType({ contentType: stat.contentType });

    yield* Effect.gen(function* () {
      const limit = yield* limitFor({ rules: resolved, contentType });
      yield* checkSize({ size: stat.size, limit });
      const head = yield* storage.head({ key, bytes: SIGNATURE_BYTES }).pipe(retrying);
      yield* checkSignature({ contentType, head });
    }).pipe(
      Effect.catchTag("InvalidFile", (error) =>
        storage.delete({ key }).pipe(retrying, Effect.andThen(Effect.fail(error)))
      )
    );

    return {
      key,
      url: storage.publicUrl({ key }),
      size: stat.size,
      contentType
    } satisfies StoredFile;
  }).pipe(Effect.withSpan("confirmUpload"));
