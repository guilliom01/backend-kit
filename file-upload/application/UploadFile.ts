import { Effect } from "effect";
import { InvalidFile } from "../domain/errors.ts";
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
import type { StoredFile } from "./StoredFile.ts";

export type UploadFileInput = {
  readonly stream: ReadableStream<Uint8Array>;
  /** Where the file is stored. Uploading to an existing key replaces it. */
  readonly key: string;
  /** Declared MIME type; parameters (`; charset=...`) are dropped and case is ignored. */
  readonly contentType: string;
  readonly rules: FileRules;
};

type Head = {
  readonly chunks: ReadonlyArray<Uint8Array>;
  readonly size: number;
  readonly done: boolean;
};

/** Reads chunks until there are enough bytes for the signature check, or the stream ends. */
// Structural reader type: Bun and node:stream/web declare incompatible ReadableStreamDefaultReader types.
const readHead = ({
  reader
}: {
  readonly reader: {
    read(): Promise<{ done: true; value?: Uint8Array } | { done: false; value: Uint8Array }>;
  };
}) =>
  Effect.tryPromise({
    try: async (): Promise<Head> => {
      const chunks: Array<Uint8Array> = [];
      let size = 0;
      while (size < SIGNATURE_BYTES) {
        const { done, value } = await reader.read();
        if (done) return { chunks, size, done: true };
        chunks.push(value);
        size += value.byteLength;
      }
      return { chunks, size, done: false };
    },
    catch: (cause) => new InvalidFile({ reason: `could not read the file: ${String(cause)}` })
  });

const concat = ({
  chunks,
  size
}: {
  readonly chunks: ReadonlyArray<Uint8Array>;
  readonly size: number;
}) => {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

/**
 * Streams a file to storage without buffering it. The signature is checked on the first bytes before anything is
 * written, and the size limit while streaming: the write is aborted as soon as it is exceeded.
 * Not retried: a stream cannot be replayed. Retry the whole call with a fresh stream if you need to.
 */
export const uploadFile = ({ stream, key, contentType, rules }: UploadFileInput) =>
  Effect.gen(function* () {
    const resolved = yield* resolveRules({ rules });
    yield* validateKey({ key });
    const type = normalizeContentType({ contentType });
    const limit = yield* limitFor({ rules: resolved, contentType: type });
    const storage = yield* FileStorage;

    const reader = stream.getReader();
    const head = yield* Effect.gen(function* () {
      const head = yield* readHead({ reader });
      yield* checkSize({ size: head.size, limit });
      yield* checkSignature({ contentType: type, head: concat(head) });
      return head;
    }).pipe(Effect.onError(() => Effect.promise(() => reader.cancel().catch(() => undefined))));

    let size = head.size;
    let violation: InvalidFile | undefined;
    const guarded = new ReadableStream<Uint8Array>({
      start(controller) {
        head.chunks.forEach((chunk) => controller.enqueue(chunk));
        if (head.done) controller.close();
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        size += value.byteLength;
        if (size > limit) {
          violation = new InvalidFile({ reason: `size must be between 1 and ${limit} bytes` });
          await reader.cancel().catch(() => undefined);
          return controller.error(violation);
        }
        controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      }
    });

    // The storage sees the aborted stream as a failed write; report why it was aborted instead.
    const written = yield* storage
      .write({ key, stream: guarded, contentType: type })
      .pipe(Effect.mapError((error) => violation ?? error));

    return {
      key,
      url: storage.publicUrl({ key }),
      size: written.size,
      contentType: type
    } satisfies StoredFile;
  }).pipe(Effect.withSpan("uploadFile"));
