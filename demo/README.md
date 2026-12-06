# backend-kit demo

Demo of two [backend-kit](https://github.com/guilliom01/backend-kit) modules, kept as local copies in
`src/modules/` (what `jsrepo add` installs): `image-upload` and `file-upload`. An Elysia API exposes both modules in both upload modes, and a
SvelteKit app in `web/` uses them. Storage is a local S3 bucket emulated by [floci](https://github.com/floci-io/floci).

## Run

```bash
bun install && (cd web && bun install)
docker compose up -d   # floci on http://localhost:4566
```

The modules never create buckets, so create the bucket and its CORS rules once. The browser needs CORS to PUT straight
to the bucket with a presigned URL:

```bash
curl -X PUT http://localhost:4566/uploads
curl -X PUT "http://localhost:4566/uploads?cors" -H "Content-Type: application/xml" --data \
  '<CORSConfiguration><CORSRule><AllowedOrigin>*</AllowedOrigin><AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedHeader>*</AllowedHeader></CORSRule></CORSConfiguration>'
```

Then start both apps in two terminals:

```bash
bun run dev   # API on http://localhost:3000/api
bun run web   # app on http://localhost:5180 (proxies /api to :3000)
```

## Upload modes

- **Through the server.** The body is streamed to the API, which checks it on the way and cuts it off at the limit.
- **Direct (presigned).** The API validates what the client declares and signs a PUT URL. The browser uploads to the
  bucket, then the API confirms the real object.

## Live log and sample files

Each page shows a **live log** per upload: every step with its start time, duration, status and a plain-language
explanation. Browser steps (file picked, pre-check, upload progress) are timed in the browser. API steps come from the
API itself: every response carries `steps`, recorded in `src/http/trace.ts` by wrapping the modules' storage and image
processor ports, so the modules are untouched. Checks that run between two port calls (rules, sizes, magic bytes) are
timed as the gap between those calls. API steps appear **live**: ask for `Accept: application/x-ndjson` and the API
streams one event per line while it works (see *Simulated latency* below). **Clear log** removes finished uploads.

The **Sample files** panel on each page loads small files into the uploader, or downloads them. The photos are real,
from [Unsplash](https://unsplash.com/license) via picsum.photos, resized once and stored in `web/static/samples/` (never
hot-linked, so the demo works offline). Author, source and license of each are in
[`web/static/samples/CREDITS.md`](web/static/samples/CREDITS.md) and next to each sample in the panel.
`bun web/scripts/make-samples.ts` regenerates only the synthetic ones (text, PDFs, fakes).

Rules in this demo are small on purpose, so the over-limit samples stay light:

| Page   | Rule                                                                                         |
| ------ | -------------------------------------------------------------------------------------------- |
| Files  | pdf 100 KB, txt and json 50 KB, png/jpeg/csv 150 KB (default), zip 500 MB, mp4 2 GB          |
| Images | jpeg, png, webp up to 150 KB each (`maxUploadBytes` in `src/http/images.ts`)                 |

| Sample                          | Shows                                                                         | Result   |
| ------------------------------- | ----------------------------------------------------------------------------- | -------- |
| `files/valid-puppy.jpg`         | real photo (43 KB), JPEG signature matches                                    | accepted |
| `files/valid-coast.png`         | real photo (87 KB), PNG signature matches                                     | accepted |
| `files/valid-{note.txt,report.pdf,data.json}` | whitelisted types, signature matches                            | accepted |
| `files/fake-report.pdf`         | text declared as PDF: first-bytes check (server) / deleted at confirm (direct) | refused  |
| `files/blocked-setup.exe`       | type outside the whitelist                                                    | refused  |
| `files/too-big-report.pdf`      | 110 KB PDF over the 100 KB limit                                              | refused  |
| `images/valid-river.jpg`        | real photo (73 KB): variants generated                                        | accepted |
| `images/valid-puppy.png`        | real photo (93 KB) as PNG                                                     | accepted |
| `images/valid-pug.webp`         | real photo (48 KB) as WebP                                                    | accepted |
| `images/fake-photo.jpg`         | text declared as JPEG: not a decodable image                                  | refused  |
| `images/blocked-lion.gif`       | real photo as GIF, format not allowed                                         | refused  |
| `images/too-big-forest.jpg`     | real 291 KB JPEG over the 150 KB limit                                        | refused  |

## Simulated latency (demo only)

Real uploads to a local floci take a few milliseconds, so the steps blur together. The **Simulated latency** control
(off, 300 ms, 1 s, 2 s; default 1 s; remembered in `localStorage`) slows every step so you can watch them:

- **Browser steps** (file picked, pre-check, the wait before each request and around the direct PUT) wait that long.
- **API steps** wait that long too. The browser sends it as the `x-demo-latency-ms` header (clamped to 0..5000) and
  `src/http/trace.ts` sleeps that long before each port call and before each check. It lives in this demo's HTTP layer,
  never in the kit modules, and a real API would not accept it.
- **Through the server**, the first 16 chunks of the body are also delayed by a quarter of the latency each, so the
  read of the upload is watchable without making a 300 MB upload take an hour.
- **Direct**, the PUT itself is not throttled: the wait goes before it and after it.

Live steps: with `Accept: application/x-ndjson` the API answers `200` with one JSON line per event while the request
runs: `{"type":"start","n","id","label","explain","at"}` when a step begins, `{"type":"end","step":{...}}` when it ends
and, last, `{"type":"done","data","steps"}` or `{"type":"error","status","error","steps"}`. The last line carries the
same body the plain JSON answer would have, so the trace stays the source of truth. Without that header the API answers
plain JSON as before.

## API

| Route                          | What it does                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------- |
| `POST /api/images/:id`         | Raw image body, streamed. Stores the variants under `images/<id>/`.                     |
| `POST /api/images/presign`     | `{ contentType, size }` returns a PUT URL to `staging/images/<uuid>`.                   |
| `POST /api/images/:id/confirm` | `{ uploadKey }` checks the staged original, then generates the variants and deletes it. |
| `GET /api/images/rules`        | Allowed formats and the size limit.                                                     |
| `GET /api/files/rules`         | Accepted types and their limits.                                                        |
| `POST /api/files`              | Raw body with `Content-Type` and `X-File-Name`, streamed to `files/<uuid>/<name>`.      |
| `POST /api/files/presign`      | `{ name, contentType, size }` returns a PUT URL to `files/<uuid>/<name>`.               |
| `POST /api/files/confirm`      | `{ key }` checks the real size, type and first bytes. An invalid object is deleted.     |

Successful responses are `{ data, steps }` and errors `{ error, steps }`, where `steps` is the API's trace. Errors are `{ error }`: `422` for invalid input (the module's reason), `502` when the bucket is unreachable, `500` for a
server misconfiguration. Confirm endpoints only accept keys shaped like the ones the API hands out, because confirm
deletes invalid objects.

## Test

```bash
bun test   # in demo/; needs floci running, with the bucket and its CORS created
```

## Layout

- `src/modules/` holds the modules. Inside this repo, `bun run sync-modules` copies them from the kit root (same files
  jsrepo ships); in a standalone project, `bunx jsrepo update <module>` pulls registry changes. The demo never imports
  the kit by relative path: two copies of Effect would break its Context tags.
- `src/config/FlociConfig.ts` holds the floci defaults for the modules' `R2_*` config. Real `R2_*` env vars override
  them.
- `src/http/` holds the routes, one file per module. Each maps the module's errors to HTTP status codes.
- `src/index.ts` is the server. It raises Bun's 128 MB body cap, because the module rules bound streamed uploads.
- `web/` is the SvelteKit app.
