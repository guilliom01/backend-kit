# backend-kit

To install dependencies:

```bash
bun install
```

To run:

```bash
bun run index.ts
```

To type check:

```bash
bun check
```

Run `bun fmt` to format the code.

## Installing a module in your project

Modules are distributed as source code with [jsrepo](https://jsrepo.dev), like shadcn but for backend:
the files are copied into your project and become yours to change.

```bash
bunx jsrepo init github/guilliom01/backend-kit
bunx jsrepo add image-upload   # images: variants (thumbnail, sm, md, lg, original) in webp
bunx jsrepo add file-upload    # any file: type whitelist, per-type size limits, magic-byte checks
```

Both modules upload through your server (streaming) or straight to the bucket with a presigned URL.

Set where modules go in your `jsrepo.config.ts`:

```ts
paths: { module: "src/modules" }, // installs into src/modules/image-upload
```

`bunx jsrepo update <module>` shows a per-file diff against the registry before overwriting.

## Demo

[`demo/`](demo) is a self-contained app that uses both modules, so you can see how they behave before installing them. It is not part of the registry.

- An Elysia API exposes `image-upload` and `file-upload`, each in both modes: streamed through the server, or direct to the bucket with a presigned URL (request, PUT, confirm).
- A SvelteKit app shows a **live step log** per upload (what the browser and the API did, with timings) and a **simulated latency** control to slow the steps down so you can watch them.
- A sample panel loads light, real photos (credits in [`demo/web/static/samples/CREDITS.md`](demo/web/static/samples/CREDITS.md)) plus valid, fake and over-limit files.

Run it (needs [floci](https://github.com/floci-io/floci), a local S3 emulator, on port 4566; `docker compose up -d` in `demo/` starts it):

```bash
cd demo
bun install && (cd web && bun install)
docker compose up -d
# the modules never create buckets: create the bucket and its CORS rules once (commands in demo/README.md)
bun run dev   # API on http://localhost:3000
bun run web   # app on http://localhost:5180
```

Open <http://localhost:5180> (not `127.0.0.1`, the CORS and dev server are set for `localhost`).

The demo keeps its own copies of the modules in `demo/src/modules`, as a consumer gets them from jsrepo. After changing a module here, run `bun run sync-modules` inside `demo/` to copy it over. Its tests have their own runner (`cd demo && bun test`, needs floci); the root `bun test` ignores them.

## Publishing changes to the registry

After changing a module, rebuild `registry.json` and commit it with the change:

```bash
bun run build:registry
```

Only `.ts` files and the `README.md` of each module are published (see `jsrepo.config.ts`).

This project was created using `bun init` in bun v1.4.4. [Bun](https://bun.com) is a fast all-in-one JavaScript runtime.
