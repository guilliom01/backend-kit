import { S3Client } from "bun";
import { Effect, Layer, Option, Redacted } from "effect";
import { ImageStorage } from "../application/ImageStorage.ts";
import { StorageError } from "../domain/errors.ts";
import { ImageUploadConfig } from "./ImageUploadConfig.ts";

export const R2ImageStorageLayer = Layer.effect(
  ImageStorage,
  Effect.gen(function* () {
    const config = yield* ImageUploadConfig;
    const client = new S3Client({
      accessKeyId: config.accessKeyId,
      secretAccessKey: Redacted.value(config.secretAccessKey),
      bucket: config.bucket,
      endpoint: config.endpoint,
      region: Option.getOrUndefined(config.region)
    });
    const baseUrl = config.publicUrl.replace(/\/+$/, "");

    return ImageStorage.of({
      put: ({ key, bytes, contentType }) =>
        Effect.tryPromise({
          try: () => client.write(key, bytes, { type: contentType }),
          catch: (cause) => new StorageError({ key, cause })
        }).pipe(Effect.asVoid),

      deleteMany: ({ keys }) =>
        Effect.forEach(
          keys,
          (key) =>
            Effect.tryPromise({
              try: () => client.delete(key),
              catch: (cause) => new StorageError({ key, cause })
            }),
          { concurrency: 5, discard: true }
        ),

      publicUrl: ({ key }) => `${baseUrl}/${key}`,

      presignPut: ({ key, contentType, expiresIn }) =>
        Effect.try({
          try: () => client.presign(key, { method: "PUT", expiresIn, type: contentType }),
          catch: (cause) => new StorageError({ key, cause })
        }),

      stat: ({ key }) =>
        Effect.tryPromise({
          try: async () => {
            const file = client.file(key);
            if (!(await file.exists())) return Option.none();
            const { size, type } = await file.stat();
            return Option.some({ size, contentType: type });
          },
          catch: (cause) => new StorageError({ key, cause })
        }),

      get: ({ key }) =>
        Effect.tryPromise({
          try: () => client.file(key).bytes(),
          catch: (cause) => new StorageError({ key, cause })
        })
    });
  })
);
