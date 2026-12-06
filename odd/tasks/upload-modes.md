# upload-modes

Objective: server streaming + presigned URL uploads in `image-upload` and a new `file-upload` module, configurable types/limits, demo backend + frontend.
Branch: `feat/upload-modes` (backend-kit). Demo: `/Users/guilli/Development/Projects/Bun/elysia-image-upload` (no git commits yet). Delivery: ask-on-risk. Test runner: `bun test` (+ `bun check`, `bunx oxfmt --check`).

## Specs

- **S1** image-upload batch: "seria bueno que exponga otra funcion que permite subir varios archivos". Per-image result, "Se deben subir las imagenes que se puedan". Done: `uploadImages`.
- **S2** file-upload module: "es muy parecido a image-uploader, pero no va a tener transformaciones, solo permite subir archivos de cualquier tamano de manera segura". Independent module (no imports from `image-upload`; each is copied alone by jsrepo).
- **S3** Configurable types and sizes: "Es una buena idea que el modulo permita configurar cuales son los tipos de archivos que soporta, para darle control al usuario", "Tambien es bueno que se pueda configurar el tamano maximo de cada archivo", "Se pueden combinar ambos enfoques y poder restringir un tamano maximo por tipo de archivo".
  - file-upload: `types: { [mime]: { maxBytes? } }` whitelist + `maxBytes` fallback for types without their own limit. A type outside `types` is rejected.
  - Security (assumption): a declared type with a known signature (magic bytes) must match the real first bytes; types without a known signature are accepted by declaration.
  - image-upload (assumption: S3 applies to both modules): `formats: { jpeg?: { maxBytes? }, png?: ..., webp?: ... }` restricts formats and sets per-format limits; `maxUploadBytes` stays the fallback.
- **S4** Both modes in both modules: "quiero ambas, streaming por servidor y url prefirmada. Lo quiero tanto para el image-uploader como para el file-uploader".
  - Streaming: bytes go through the server; the limit is enforced while reading (abort as soon as it is exceeded); file-upload writes with multipart (`S3File.writer`), never buffering the whole file.
  - Presigned: `request*` validates declared type/size/key and returns a PUT URL that expires; `confirm*` verifies the real object (`stat` size/type + first bytes) and deletes it when invalid. image-upload confirm reads the uploaded original from a staging key, generates variants with the same pipeline, then deletes the staging object.
  - Verified on floci: presigned PUT + expiry work; floci does NOT enforce the signed content-type (confirm is mandatory); browser uploads need bucket CORS (developer's responsibility, like the bucket).
- **S5** Bucket existence is the developer's job: "asegurar que exista el bucket es responsabilidad del desarrollador". Same for bucket CORS. Done in demo (README step).
- **S6** Demo frontend: "quiero que mejores el ejemplo que tenemos y agregues una aplicacion frontend que tenga un diseno simple pero profesional y que permita subir archivos interactuando con el backend. Quiero que tenga 2 modulos, uno de file-upload y otro de image-upload". Each module lets the user pick the mode (through server / direct presigned).

## Tasks

- [x] T1 S1 — `uploadImages` + tests + README — inline — e3ab687
- [x] T2 S2,S3,S4 — file-upload module — delegated writer (parallel with T3, `file-upload/**`) — e55da31; 40 tests, floci run OK; parent spot check: 101 tests, bun check clean
- [x] T3 S3,S4 — image-upload: `formats` limits, stream input, `requestImageUpload`/`confirmImageUpload`, port additions, tests, README — inline (parallel with T2) — 43c5da0; RED (missing PresignedUpload.ts) -> GREEN 61 tests; floci e2e OK
- [x] T4 S2 — registry item `file-upload`, root README, rebuild registry — inline — fb1227e
- [x] T5 S4,S5 — demo backend: `src/http/{images,files}.ts`, `/api` prefix, 13 API tests vs floci (114 total pass) — inline — demo not committed (no commits there yet)
- [x] T6 S6 — demo frontend: SvelteKit app in `web/` (port 5180, proxies /api) — inline — svelte-check 0/0, autofixer clean, impeccable detect []
- [x] T7 S1-S6 — e2e: headless Chrome drove both pages × both modes (valid + rejected); 300 MB mp4 streamed (RSS +18 MB); 2 MB txt cut at 1 MB limit — inline
- [x] T8 S6 — move the demo into the repo as `demo/` (own copies of the modules + `sync-modules` script, root tooling isolated: tsconfig/oxfmt exclude, bunfig test ignore), README Demo section — inline — see commits `feat(demo)`, `chore`, `docs(readme)`

## Log

- L1 (2026-11-20, user): "Es una buena idea que el modulo permita configurar cuales son los tipos de archivos que soporta, para darle control al usuario / Tambien es bueno que se pueda configurar el tamano maximo de cada archivo / Se pueden combinar ambos enfoques y poder restringir un tamano maximo por tipo de archivo / Despues de haber analizado las propuestas, quiero ambas, streaming por servidor y url prefirmada. Lo quiero tanto para el image-uploader como para el file-uploader / Una vez termines la implementacion quiero que mejores el ejemplo que tenemos y agregues una aplicacion frontend que tenga un diseno simple pero profesional y que permita subir archivos interactuando con el backend. Quiero que tenga 2 modulos, uno de file-upload y otro de image-upload"
- L2: earlier in session: "Despues de que termine el trabajo vamos a crear un nuevo modulo, es el file-uploader..." and "quiero que mejores el modulo de image-uploader ... otra funcion que permite subir varios archivos" (S1, answered: per-image results).
- L3: floci probe — presign PUT 200, expired 403, wrong content-type accepted (200), stat/slice OK, multipart 15 MB OK, CORS preflight 403 until `PUT /uploads?cors` (then 200).
- L4: T3 floci e2e — presigned request -> PUT 200 -> confirm generated variants, staging 404 after; fake png rejected and deleted; stream upload OK; stream over limit rejected.
- L5: Incident — `git add image-upload` committed the personal photo `image-upload/test/test-image-01.jpg` in the T1 commit (never pushed). Removed from the branch history with filter-branch (60a0544..HEAD), photo restored from the backup ref, backup ref deleted, path added to `.git/info/exclude`. Lesson: stage explicit paths, never a whole module folder.
- L6: Risk T3: item 3 — `ImageStorage` port gained `presignPut`, `stat`, `get`: custom storage implementations in consumer projects must add them.
- L7: T2 writer deviations accepted: streaming write uses `client.write(key, new Response(stream), { partSize, queueSize })` (writer().end(error) completes instead of aborting); limit enforced by wrapping the stream; no retry for streaming; stat returns Option (NoSuchKey). Bun presign signs only `host`: no storage enforces declared type/size, confirm is the only check.
- L8 (2026-11-20, user, impeccable init): users = "Devs evaluando el kit"; stack = "SvelteKit".
- L9: Demo installs the new modules as local copies of the committed files; pending: push `feat/upload-modes` (user decision) then `jsrepo update` from `github/guilliom01/backend-kit/tree/feat/upload-modes` to prove the registry matches.
- L10: Port 5173 belonged to another project; web dev server pinned to 5180 (strictPort).
- L11 (2026-12-06, user): "También sube la demo para que otros puedan saber como funciona, es posible juntarlos ambos en un solo repositorio?" -> yes: demo lives in `demo/` (public repo). Demo keeps its own module copies (`bun run sync-modules` in `demo/`), never a relative import of the kit (two Effect instances break Context tags). Root `bun test` ignores `demo/**` via `bunfig.toml`; `tsconfig.json` and `.oxfmtrc.json` exclude `demo`. Verified: root 108 pass, `bun check` clean, demo `bun test` 133 pass vs floci, svelte-check 0 errors. `build:registry` publishes the same path set with or without `demo/` (its entry order varies per run, so registry.json is left untouched). Hygiene: no /Users paths, secrets or `.env`, samples 900 KB, personal photo not present. Risk T8: none (new folder; root config only excludes it).
