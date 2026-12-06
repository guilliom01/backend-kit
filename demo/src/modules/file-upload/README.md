# file-upload

Transport-agnostic core: stores files of any type and size in Cloudflare R2 (or any S3-compatible storage), safely.
No transformations: the bytes are stored as they arrive. Two modes:

- **Streaming** (`uploadFile`): the bytes go through your server and are written part by part (multipart), never buffered whole.
- **Presigned** (`requestUpload` + `confirmUpload`): the client PUTs the file straight to the bucket; your server checks it afterwards.

Copy this folder into a project. Requires `effect@4` and Bun >= 1.4 (`Bun.S3Client`). It does not depend on `image-upload`.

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

## Rules

Every call takes `rules`: which types are allowed and how big each can be.

```ts
import type { FileRules } from "./file-upload/index.ts";

const rules: FileRules = {
  types: {
    "application/pdf": { maxBytes: 50 * 1024 * 1024 }, // its own limit wins
    "image/png": {}, // uses the fallback below
    "text/csv": {}
  },
  maxBytes: 10 * 1024 * 1024 // fallback for types without their own limit
};
```

- `types` is a whitelist. Any other type is rejected with `InvalidFile`.
- Limit of a type: its own `maxBytes`, otherwise `rules.maxBytes`, otherwise `MAX_FILE_BYTES` (5 GiB, the largest single
  PUT S3 and R2 accept).
- Content types are normalized: case is ignored and parameters are dropped (`Text/CSV; charset=utf-8` is `text/csv`).
- Invalid rules fail with `InvalidOptions` before storage is touched: no types, a limit that is not a positive integer, a malformed MIME type.
- Empty files are always rejected.

## Streaming through your server

```ts
import { Effect } from "effect";
import { FileUploadLayer, uploadFile } from "./file-upload/index.ts";

// e.g. in a Bun.serve route: the request body is a ReadableStream<Uint8Array>
const file = await Effect.runPromise(
  uploadFile({
    stream: request.body!,
    key: `docs/${crypto.randomUUID()}.pdf`,
    contentType: request.headers.get("content-type") ?? "",
    rules
  }).pipe(Effect.provide(FileUploadLayer))
);
// file: { key, url, size, contentType }
```

- The first bytes are checked against the type's signature **before** anything is written.
- The size limit is enforced while streaming: the upload is aborted as soon as it is exceeded. An aborted upload creates no
  object and leaves an object already at that key untouched.
- Memory per upload stays around two multipart parts (8 MiB each), whatever the file size.
- Not retried: a stream cannot be replayed. Retry the whole call with a new stream if you need to.

## Presigned URL (direct from the client)

```ts
import { confirmUpload, FileUploadLayer, requestUpload } from "./file-upload/index.ts";

// 1. The client asks to upload: your server validates what it declares and returns a URL.
const upload = await Effect.runPromise(
  requestUpload({
    key: `docs/${crypto.randomUUID()}.pdf`,
    contentType: "application/pdf",
    size: 1_200_000,
    rules
  }).pipe(Effect.provide(FileUploadLayer))
);
// upload: { url, method: "PUT", headers: { "Content-Type": "application/pdf" }, key, expiresAt }

// 2. The client uploads straight to the bucket:
//    await fetch(upload.url, { method: upload.method, headers: upload.headers, body: file });

// 3. The client tells your server it finished: check the real object (MANDATORY).
const file = await Effect.runPromise(
  confirmUpload({ key: upload.key, rules }).pipe(Effect.provide(FileUploadLayer))
);
```

- `requestUpload` checks the declared type and size against `rules` and the key. `expiresIn` (seconds) defaults to
  `DEFAULT_EXPIRES_IN` (600) and can be at most `MAX_EXPIRES_IN` (7 days); otherwise `InvalidOptions`.
- `confirmUpload` reads the real object: its stored type must be allowed, its real size within that type's limit, and its first
  bytes must match the signature. On any violation the object is **deleted** and the call fails with `InvalidFile`.
  No object at the key is `InvalidFile` with reason `"upload not found"`.
- `confirmUpload` retries its storage calls (`stat`, the range read, the delete) with `DEFAULT_RETRY` (3 retries with
  exponential backoff from 200 ms); pass `retry: { times, baseDelay }` to change it, `times: 0` disables it.

## Security notes

- **`confirmUpload` is mandatory.** The presigned URL does not enforce the type or the size: Bun signs only the host, so the
  client can PUT any bytes with any `Content-Type` of any size (verified against floci). Until you confirm, treat the object as untrusted.
- **Signatures.** `SIGNATURES` knows the magic bytes of `application/pdf`, `image/png`, `image/jpeg`, `image/gif`, `image/webp`,
  `application/zip`, `application/gzip` and `video/mp4`. A declared type in that table must start with its signature.
  **Limitation:** any other type (e.g. `text/plain`, `text/csv`, `application/json`) is accepted by its declaration alone,
  because it has no reliable signature. Allow such types only when that is acceptable, and never serve user files from your
  app's own origin as HTML.
- **Keys.** Validated before storage (`InvalidKeys`): not empty, no leading `/`, no `//`, no control characters, at most
  `MAX_KEY_BYTES` (1024) bytes. Uploading to an existing key **replaces** it, in both modes. Use unique keys
  (e.g. a UUID) so a client cannot overwrite someone else's file.
- **The bucket is your responsibility**, as is its CORS configuration. Browsers can only PUT to a presigned URL when the bucket
  allows your origin:

```xml
<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin>https://app.example.com</AllowedOrigin>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedHeader>Content-Type</AllowedHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>
```

```sh
aws s3api put-bucket-cors --bucket "$R2_BUCKET" --endpoint-url "$R2_ENDPOINT" --cors-configuration '{
  "CORSRules": [{ "AllowedOrigins": ["https://app.example.com"], "AllowedMethods": ["PUT"],
                  "AllowedHeaders": ["Content-Type"], "MaxAgeSeconds": 3600 }]
}'
```

On Cloudflare R2 the same rules can be set in the dashboard (bucket > Settings > CORS policy).

## Errors

Tagged: `InvalidFile` (type not allowed, empty, too big, signature mismatch, upload not found), `InvalidKeys`, `InvalidOptions`,
`StorageError`. A driving adapter (HTTP, CLI) maps them to its own output, e.g. `InvalidFile` -> 422, `StorageError` -> 503.

## Limits

- `MAX_FILE_BYTES`: 5 GiB default ceiling. Streaming writes use multipart, so a limit above it works when you raise `maxBytes`, up to
  S3's 10,000 parts (about 78 GiB with the 8 MiB parts used here).
  A presigned PUT is a single request, which S3 and R2 cap at 5 GiB.
- `MAX_EXPIRES_IN`: 7 days, the longest SigV4 expiry.
- `MAX_KEY_BYTES`: 1024.

## Tests

`bun test file-upload`: storage is an in-memory fake, so R2 itself is not exercised.

## Custom storage

`FileStorage` needs `write` (consume the stream; when it errors, fail and leave no new object), `presignPut`, `stat`
(`Option.none()` when missing), `head` (first bytes via a range read), `delete` and `publicUrl`. Effects must do their work
when they run, not when the method is called (retries re-run the same effect).
