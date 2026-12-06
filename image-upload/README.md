# image-upload

Transport-agnostic core: takes image bytes, stores `thumbnail`, `sm`, `md`, `lg` (webp, fit inside, never enlarged) and `original` (untouched bytes) in Cloudflare R2.

Copy this folder into a project. Requires `effect@4` and Bun >= 1.4 (`Bun.Image`, `Bun.S3Client`).

## Env

```
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_PUBLIC_URL=https://cdn.example.com
```

Any other S3-compatible storage (MinIO, a local emulator like floci) works by replacing `R2_ACCOUNT_ID` with:

```
R2_ENDPOINT=http://localhost:4566
R2_REGION=us-east-1   # emulators reject Bun's default region "auto"
```

## Use

```ts
import { Effect } from "effect";
import { ImageUploadLayer, prefixed, uploadImage } from "./image-upload/index.ts";

const bytes = new Uint8Array(await Bun.file("photo.jpg").arrayBuffer());
const image = await Effect.runPromise(
  uploadImage({ bytes, key: prefixed({ prefix: "avatars/user-42" }) }).pipe(
    Effect.provide(ImageUploadLayer)
  )
);
// image.variants.sm.key  -> "avatars/user-42/sm.webp"
// image.variants.sm.url, image.variants.sm.width, ...
```

Several images at once: `uploadImages` uploads every image it can, so one failure never stops the others.
It returns one result per image, in input order. `specs`, `retry` and `maxUploadBytes` apply to all of them.

```ts
const results = await Effect.runPromise(
  uploadImages({
    images: files.map((bytes, i) => ({ bytes, key: prefixed({ prefix: `gallery/42/${i}` }) }))
  }).pipe(Effect.provide(ImageUploadLayer))
);
// results[0]: { _tag: "Uploaded", image } | { _tag: "Failed", error }
```

Errors (tagged): `InvalidImage`, `InvalidSpecs`, `InvalidKeys`, `InvalidOptions`, `ImageProcessingError`, `StorageError`.
Nothing is ever deleted on failure (see Keys). A processing failure writes nothing: every variant is rendered before the first write.
A driving adapter (HTTP, CLI) only reads bytes, calls `uploadImage` and maps those errors to its own output.

Frontend: build `srcset` from the variant widths, e.g. `${sm.url} ${sm.width}w, ${md.url} ${md.width}w, ${lg.url} ${lg.width}w`.

## Upload modes

**Through your server.** Pass `bytes` or a `stream` (e.g. `request.body` or `file.stream()`). A stream is read only
up to the size limit: as soon as it goes over, reading stops and the upload fails with `InvalidImage`.

```ts
uploadImage({ stream: file.stream(), key: prefixed({ prefix: "avatars/user-42" }) });
```

**Straight to the bucket (presigned URL).** The bytes never touch your server. Two steps:

```ts
// 1. The client declares what it will send; you get a PUT URL that expires (default 10 min).
const upload =
  yield * requestImageUpload({ key: `staging/${crypto.randomUUID()}`, contentType, size });
// -> { url, method: "PUT", headers: { "Content-Type": "image/jpeg" }, key, expiresAt }
// The client PUTs the file to upload.url with upload.headers.

// 2. The client tells you it finished. The real object is checked (size, then the decoded image),
//    the variants are generated and the staging object is deleted.
const image =
  yield *
  confirmImageUpload({ uploadKey: upload.key, key: prefixed({ prefix: "avatars/user-42" }) });
```

- The URL lets anyone holding it PUT one object at that key until it expires. Use a fresh, unguessable staging key
  per upload, and decide who may call `requestImageUpload` (auth is yours).
- What the client declares is not trusted: S3-compatible storages do not always enforce the signed content type
  (floci does not), so `confirmImageUpload` is mandatory. An invalid upload (too big, not an image, format not
  allowed) is deleted. After a `StorageError` the staging object is kept, so the confirmation can be repeated.
- Never confirmed uploads stay in the bucket: add a lifecycle rule that expires the staging prefix (e.g. 1 day).
- Browsers need CORS on the bucket for the PUT (allow `PUT` from your origin and the `Content-Type` header).
  Like the bucket itself, configuring it is your job:

```bash
aws s3api put-bucket-cors --bucket <bucket> --endpoint-url <endpoint> --cors-configuration \
  '{"CORSRules":[{"AllowedOrigins":["https://app.example.com"],"AllowedMethods":["PUT"],"AllowedHeaders":["Content-Type"]}]}'
```

## Formats and limits

`formats` picks the accepted formats (`jpeg`, `png`, `webp`) and can give each its own limit. A format without
`maxBytes` uses `maxUploadBytes`. The real format is detected from the bytes, never from the file name or the
declared content type.

```ts
uploadImage({
  bytes,
  key,
  formats: { jpeg: { maxBytes: 5 * 1024 * 1024 }, webp: {} },
  maxUploadBytes: 2 * 1024 * 1024
});
// jpeg up to 5 MB, webp up to 2 MB, png rejected
```

Unknown formats or limits that are not positive integers fail with `InvalidOptions`.

## Keys

You decide where every variant is stored with `key`, a function that receives `{ spec, extension }` and returns the object key.
It is deterministic: there is no generated id, the same input always targets the same keys.

```ts
uploadImage({ bytes, key: prefixed({ prefix: "avatars/user-42" }) }); // avatars/user-42/sm.webp
uploadImage({ bytes, key: ({ spec, extension }) => `tenant-7/${spec.name}-v3.${extension}` });
```

- `extension` is `webp` for resized variants and the source format's extension (`jpg`, `png`, `webp`) for `original`.
- Keys are validated before anything is stored (`InvalidKeys`): not empty, no leading `/`, no `//`, no control characters,
  at most `MAX_KEY_BYTES` (1024) bytes, and a different key for every variant. A `key` function that throws is also `InvalidKeys`.
- Uploading **replaces** whatever is at those keys. There is no existence check (no extra calls to the bucket).
- A storage failure leaves the objects already written and deletes nothing: the module cannot tell new objects from
  previous ones, and deleting could destroy the image you were replacing. Because keys are deterministic, repeating
  the upload overwrites the leftovers. After a failure the variants can be a mix of new and old.

## Custom specs

`DEFAULT_VARIANTS` is only the default. Pick platform specs by name from `VARIANTS` (`thumbnail`, `sm`, `md`, `lg`, `original`),
write your own, or mix both:

```ts
uploadImage({ bytes, key, specs: [VARIANTS.md, VARIANTS.sm] });
uploadImage({ bytes, key, specs: [VARIANTS.lg, { name: "avatar", maxSize: 64 }] });
uploadImage({ bytes, key, specs: [{ name: "avatar", maxSize: 64 }, VARIANTS.original] });
uploadImage({ bytes, key, specs: [...DEFAULT_VARIANTS, { name: "hero", maxSize: 2560 }] });
```

- `name`: unique, `[a-z0-9-]`, up to 32 chars. It is passed to your `key` function and is the key in `image.variants` (typed from your specs).
- `maxSize`: longest side in px, never enlarged, up to `MAX_VARIANT_SIZE` (8192). Absent means full size, re-encoded as webp.
- `"original"` is reserved: the source bytes are stored untouched, in their own format.
- Invalid specs fail with `InvalidSpecs` before anything is stored.

## Upload size limit

Files above `MAX_UPLOAD_BYTES` (10 MB) are rejected with `InvalidImage` (see Formats and limits for per-format limits). It is only a default: pass `maxUploadBytes`
to raise or lower it per call, e.g. `uploadImage({ bytes, maxUploadBytes: 50 * 1024 * 1024 })`. A limit that is not a positive
integer fails with `InvalidOptions`.

## Retries

Storage writes (and the rollback delete) are retried with exponential backoff and jitter:
`DEFAULT_RETRY` is 3 retries starting at 200 ms. Override per call with `retry: { times, baseDelay }`; `times: 0` disables it.
Processing errors are not retried (they are deterministic). Retry re-runs the same `Effect`, so port implementations
must do their work when the effect runs, not when the method is called.

## Caching

`Bun.S3Client` cannot set `Cache-Control` on write, so caching is configured in Cloudflare (a Cache Rule on the R2 custom domain).
Because keys are deterministic and can be overwritten, do not give them a "cache forever" TTL unless the key changes when the
image does. Either put a version in the key (`avatars/user-42/v3/sm.webp`) and use a long TTL, or keep a short TTL and purge on overwrite.

## Tests

`bun test`: processor tests use the real `Bun.Image`; storage is an in-memory fake, so R2 itself is not exercised. `bun run try:upload` / `try:delete` exercise a real bucket (see `scripts/`).

## Custom storage

`ImageStorage` needs `put`, `deleteMany`, `publicUrl`, and for presigned uploads `presignPut`, `stat` (None when the key does not exist) and `get`. Effects must do their work when they run, not when the method is called (retries re-run the same effect).
