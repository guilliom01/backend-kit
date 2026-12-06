import { S3Client } from "bun";
import { Effect, Layer, Option, Redacted } from "effect";
import { FileStorage } from "../application/FileStorage.ts";
import { StorageError } from "../domain/errors.ts";
import { FileUploadConfig } from "./FileUploadConfig.ts";

/** Multipart part size: memory per upload stays around `PART_SIZE * QUEUE_SIZE`, whatever the file size. */
const PART_SIZE = 8 * 1024 * 1024;
const QUEUE_SIZE = 2;

const isNotFound = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === "NoSuchKey";

export const R2FileStorageLayer = Layer.effect(
  FileStorage,
  Effect.gen(function* () {
    const config = yield* FileUploadConfig;
    const client = new S3Client({
      accessKeyId: config.accessKeyId,
      secretAccessKey: Redacted.value(config.secretAccessKey),
      bucket: config.bucket,
      endpoint: config.endpoint,
      region: Option.getOrUndefined(config.region)
    });
    const baseUrl = config.publicUrl.replace(/\/+$/, "");
    const attempt = <A>({ key, run }: { readonly key: string; readonly run: () => Promise<A> }) =>
      Effect.tryPromise({ try: run, catch: (cause) => new StorageError({ key, cause }) });

    return FileStorage.of({
      // A Response body is uploaded with multipart, part by part. When the stream errors Bun aborts the upload:
      // no object is created and an object already at the key stays untouched (checked against floci).
      // `S3File.writer()` is not used because `end(error)` completes the upload instead of aborting it.
      write: ({ key, stream, contentType }) =>
        attempt({
          key,
          run: () =>
            client.write(key, new Response(stream), {
              type: contentType,
              partSize: PART_SIZE,
              queueSize: QUEUE_SIZE
            })
        }).pipe(Effect.map((size) => ({ size }))),

      presignPut: ({ key, contentType, expiresIn }) =>
        attempt({
          key,
          run: async () => client.presign(key, { method: "PUT", expiresIn, type: contentType })
        }),

      stat: ({ key }) =>
        Effect.tryPromise({
          try: () => client.file(key).stat(),
          catch: (cause) => cause
        }).pipe(
          Effect.map((stat) => Option.some({ size: stat.size, contentType: stat.type })),
          Effect.catch((cause) =>
            isNotFound(cause)
              ? Effect.succeed(Option.none())
              : Effect.fail(new StorageError({ key, cause }))
          )
        ),

      head: ({ key, bytes }) =>
        attempt({ key, run: () => client.file(key).slice(0, bytes).bytes() }),

      delete: ({ key }) => attempt({ key, run: () => client.delete(key) }).pipe(Effect.asVoid),

      publicUrl: ({ key }) => `${baseUrl}/${key}`
    });
  })
);
