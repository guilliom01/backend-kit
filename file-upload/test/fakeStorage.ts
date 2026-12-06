import { Effect, Layer, Option } from "effect";
import { FileStorage } from "../application/FileStorage.ts";
import { StorageError } from "../domain/errors.ts";

export type StoredObject = { readonly bytes: Uint8Array; readonly contentType: string };

type FailWhen = (input: { readonly op: string; readonly attempt: number }) => boolean;

/** In-memory FileStorage. A write consumes the stream; if the stream errors nothing is stored (like Bun's S3 write). */
export const memoryStorage = ({
  existing = {},
  failWhen = () => false
}: {
  readonly existing?: Readonly<Record<string, StoredObject>>;
  readonly failWhen?: FailWhen;
} = {}) => {
  const objects = new Map<string, StoredObject>(Object.entries(existing));
  const calls = { write: 0, stat: 0, head: 0, delete: 0, presign: 0 };
  const fail = ({ op, key }: { readonly op: keyof typeof calls; readonly key: string }) => {
    calls[op] += 1;
    return failWhen({ op, attempt: calls[op] })
      ? Effect.fail(new StorageError({ key, cause: "boom" }))
      : undefined;
  };

  const layer = Layer.succeed(
    FileStorage,
    FileStorage.of({
      write: ({ key, stream, contentType }) =>
        Effect.suspend(
          () =>
            fail({ op: "write", key }) ??
            Effect.tryPromise({
              try: () => new Response(stream).bytes(),
              catch: (cause) => new StorageError({ key, cause })
            }).pipe(
              Effect.map((bytes) => {
                objects.set(key, { bytes, contentType });
                return { size: bytes.byteLength };
              })
            )
        ),
      presignPut: ({ key, contentType, expiresIn }) =>
        Effect.suspend(
          () =>
            fail({ op: "presign", key }) ??
            Effect.succeed(
              `https://signed.test/${key}?type=${encodeURIComponent(contentType)}&expires=${expiresIn}`
            )
        ),
      stat: ({ key }) =>
        Effect.suspend(
          () =>
            fail({ op: "stat", key }) ??
            Effect.succeed(
              Option.fromNullishOr(objects.get(key)).pipe(
                Option.map(({ bytes, contentType }) => ({ size: bytes.byteLength, contentType }))
              )
            )
        ),
      head: ({ key, bytes }) =>
        Effect.suspend(
          () =>
            fail({ op: "head", key }) ??
            Effect.succeed(objects.get(key)?.bytes.slice(0, bytes) ?? new Uint8Array())
        ),
      delete: ({ key }) =>
        Effect.suspend(
          () =>
            fail({ op: "delete", key }) ??
            Effect.sync(() => {
              objects.delete(key);
            })
        ),
      publicUrl: ({ key }) => `https://cdn.test/${key}`
    })
  );
  return { objects, calls, layer };
};

export const PDF = new TextEncoder().encode("%PDF-1.7\n");
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const bytesOf = ({ head, size }: { readonly head: Uint8Array; readonly size: number }) => {
  const bytes = new Uint8Array(size);
  bytes.set(head.slice(0, size));
  return bytes;
};

export const streamOf = ({ chunks }: { readonly chunks: ReadonlyArray<Uint8Array> }) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk));
      controller.close();
    }
  });

/** An endless-ish source that counts how many chunks were pulled from it. */
export const countingStream = ({
  first,
  chunkSize,
  chunks
}: {
  readonly first: Uint8Array;
  readonly chunkSize: number;
  readonly chunks: number;
}) => {
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= chunks) return controller.close();
      controller.enqueue(
        pulled === 0 ? bytesOf({ head: first, size: chunkSize }) : new Uint8Array(chunkSize)
      );
      pulled += 1;
    }
  });
  return { stream, pulled: () => pulled };
};
