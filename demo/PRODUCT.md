# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

SvelteKit frontend (user choice) in `web/`, talking to the Elysia + Bun API in `src/` under `/api`. Storage is a local S3 bucket emulated by floci.

## Users

Developers evaluating the backend-kit modules (`image-upload`, `file-upload`) on their machine: they want to see both upload modes working against a real S3-compatible bucket, compare them, and see the real results and errors the modules produce.

## Product Purpose

A demo and QA surface for backend-kit, a shadcn-style registry of backend modules installed as source with jsrepo. Success: a developer uploads images and files through both modes (streamed through the server, or straight to the bucket with a presigned URL) and understands what each module returned or rejected, without reading the code first.

## Operating Context

Runs locally next to `docker compose` (floci) and the API. Used in short sessions while evaluating or changing a module; often with devtools open.

## Capabilities and Constraints

- image-upload: stores `thumbnail`, `sm`, `md`, `lg` (webp) and `original`; accepts jpeg, png, webp up to 20 MB in this demo.
- file-upload: type whitelist with per-type size limits (served by `GET /api/files/rules`), magic-byte checks for known types.
- Modes: "through the server" streams the body to the API; "direct" asks the API for a presigned URL, PUTs to the bucket, then confirms. Confirm deletes invalid uploads.
- Errors come back as `{ error }` with 422 (invalid input), 502 (storage unavailable) or 500 (server misconfiguration).
- The bucket and its CORS are created by the developer (README), never by the app.

## Evidence on Hand

No real users, metrics or testimonials. Content is whatever the developer uploads.

## Product Principles

- Show what the module did: keys, sizes, types, URLs and variants are the product here, not noise to hide.
- Make the two modes comparable side by side in behavior, not just a label.
- Errors are first-class results: show the module's reason verbatim.
