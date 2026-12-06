// Needs floci running with the bucket and its CORS created (see README).
import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { app } from "./app.ts";
import { latencyOf } from "./http/trace.ts";

const chunk = ({ type, data }: { readonly type: string; readonly data: Uint8Array }) => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)));
  return out;
};

/** Solid-color RGB PNG, built by hand so the test needs no fixture file. */
const solidPng = ({ width, height }: { readonly width: number; readonly height: number }) => {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = new Uint8Array(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([200, 80, 40], 1 + x * 3);
  const raw = new Uint8Array(row.length * height);
  for (let y = 0; y < height; y++) raw.set(row, y * row.length);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk({ type: "IHDR", data: ihdr }),
    chunk({ type: "IDAT", data: deflateSync(raw) }),
    chunk({ type: "IEND", data: new Uint8Array() }),
  ];
  return Uint8Array.from(parts.flatMap((p) => [...p]));
};

type Variant = { key: string; url: string; width: number; height: number; contentType: string };
type Variants = { sm: Variant; original: Variant };
type StoredFile = { key: string; url: string; size: number; contentType: string };
type Body = RequestInit["body"];
type Presigned = { url: string; key: string; headers: Record<string, string> };

const api = ({
  path,
  body,
  headers,
}: {
  path: string;
  body: Body;
  headers?: Record<string, string>;
}) => app.handle(new Request(`http://localhost/api${path}`, { method: "POST", body, headers }));

const json = ({ path, data }: { path: string; data: unknown }) =>
  api({ path, body: JSON.stringify(data), headers: { "Content-Type": "application/json" } });

/** What the browser does with a presigned URL. */
const putToBucket = ({ upload, body }: { upload: Presigned; body: Body }) =>
  fetch(upload.url, { method: "PUT", body, headers: upload.headers });

const photo = solidPng({ width: 1600, height: 900 });
const pdf = new TextEncoder().encode("%PDF-1.7\n% demo\n");

type Step = { id: string; label: string; status: "ok" | "failed"; ms: number; detail?: string };
const stepsOf = async ({ res }: { res: Response }) =>
  ((await res.json()) as { steps: Array<Step> }).steps;

describe("the API reports what it really did", () => {
  test("a file through the server: checks, then the multipart write", async () => {
    const steps = await stepsOf({
      res: await api({
        path: "/files",
        body: pdf,
        headers: { "Content-Type": "application/pdf", "X-File-Name": "a.pdf" },
      }),
    });
    expect(steps.map((step) => step.id)).toEqual(["check-start", "write"]);
    expect(steps.every((step) => step.status === "ok" && step.ms >= 0)).toBe(true);
  });

  test("a fake pdf fails at the first-bytes check, with the module's reason", async () => {
    const steps = await stepsOf({
      res: await api({
        path: "/files",
        body: "not really a pdf",
        headers: { "Content-Type": "application/pdf", "X-File-Name": "f.pdf" },
      }),
    });
    expect(steps.at(-1)).toMatchObject({ id: "check-start", status: "failed" });
    expect(steps.at(-1)?.detail).toBeString();
  });

  test("confirming a fake pdf: stat, head, then the object is deleted", async () => {
    const presign = await json({
      path: "/files/presign",
      data: { name: "fake.pdf", contentType: "application/pdf", size: 16 },
    });
    const upload = ((await presign.json()) as { data: Presigned }).data;
    await putToBucket({ upload, body: "not really a pdf" });
    const steps = await stepsOf({
      res: await json({ path: "/files/confirm", data: { key: upload.key } }),
    });
    expect(steps.map((step) => step.id)).toEqual([
      "stat",
      "check-stat",
      "head",
      "check-head",
      "delete",
    ]);
    expect(steps.find((step) => step.id === "check-head")?.status).toBe("failed");
  });

  test("an image through the server lists every variant it generated and stored", async () => {
    const steps = await stepsOf({
      res: await api({
        path: "/images/trace-photo",
        body: photo,
        headers: { "Content-Type": "image/png" },
      }),
    });
    expect(steps.filter((step) => step.id === "render")).toHaveLength(4);
    expect(steps.filter((step) => step.id === "put")).toHaveLength(5);
  });

  test("the demo limit applies: an image over 150 KB is refused", async () => {
    const res = await api({
      path: "/images/too-big",
      body: new Uint8Array(151 * 1024),
      headers: { "Content-Type": "image/png" },
    });
    expect(res.status).toBe(422);
  });
});

describe("demo latency (x-demo-latency-ms)", () => {
  test("is clamped to 0..5000 and anything unreadable is 0", () => {
    expect(latencyOf({ header: "300" })).toBe(300);
    expect(latencyOf({ header: "999999" })).toBe(5000);
    expect(latencyOf({ header: "-5" })).toBe(0);
    expect(latencyOf({ header: "soon" })).toBe(0);
    expect(latencyOf({ header: null })).toBe(0);
  });

  test("every step waits for it: the check and the write each take at least the latency", async () => {
    const started = performance.now();
    const steps = await stepsOf({
      res: await api({
        path: "/files",
        body: pdf,
        headers: { "Content-Type": "application/pdf", "X-File-Name": "a.pdf", "x-demo-latency-ms": "120" },
      }),
    });
    expect(steps.map((step) => step.id)).toEqual(["check-start", "write"]);
    expect(steps.every((step) => step.ms >= 110)).toBe(true);
    expect(performance.now() - started).toBeGreaterThanOrEqual(240);
  });

  test("without the header nothing waits", async () => {
    const steps = await stepsOf({
      res: await api({
        path: "/files",
        body: pdf,
        headers: { "Content-Type": "application/pdf", "X-File-Name": "a.pdf" },
      }),
    });
    expect(steps.every((step) => step.ms < 100)).toBe(true);
  });
});

type Event = {
  type: string;
  n?: number;
  id?: string;
  step?: { n: number; id: string; status: string };
  status?: number;
  data?: unknown;
  error?: string;
  steps?: Array<{ n: number; id: string; status: string }>;
};
const eventsOf = async ({ res }: { res: Response }) =>
  (await res.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Event);

const ndjson = { Accept: "application/x-ndjson" };

describe("the steps as a live NDJSON stream (Accept: application/x-ndjson)", () => {
  test("each step is announced when it starts and closed when it ends, then one done line", async () => {
    const res = await api({
      path: "/files",
      body: pdf,
      headers: { ...ndjson, "Content-Type": "application/pdf", "X-File-Name": "a.pdf" },
    });
    expect(res.headers.get("content-type")).toBe("application/x-ndjson");
    const events = await eventsOf({ res });
    expect(events.map((event) => event.type)).toEqual(["start", "end", "start", "end", "done"]);
    const done = events.at(-1)!;
    expect(done.data).toMatchObject({ contentType: "application/pdf" });
    const ended = events.filter((event) => event.type === "end").map((event) => event.step!.n);
    expect(ended).toEqual(done.steps!.map((step) => step.n));
  });

  test("a start arrives before the request is over (steps are live, not replayed at the end)", async () => {
    const res = await api({
      path: "/files",
      body: pdf,
      headers: {
        ...ndjson,
        "Content-Type": "application/pdf",
        "X-File-Name": "a.pdf",
        "x-demo-latency-ms": "300",
      },
    });
    const reader = res.body!.getReader();
    const started = performance.now();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(JSON.parse(new TextDecoder().decode(first.value).split("\n")[0]!)).toMatchObject({
      type: "start",
    });
    expect(performance.now() - started).toBeLessThan(250);
    await reader.cancel();
  });

  test("a refused upload ends with one error line carrying the module's reason and the steps", async () => {
    const events = await eventsOf({
      res: await api({
        path: "/files",
        body: "not really a pdf",
        headers: { ...ndjson, "Content-Type": "application/pdf", "X-File-Name": "f.pdf" },
      }),
    });
    const last = events.at(-1)!;
    expect(last).toMatchObject({ type: "error", status: 422 });
    expect(last.error).toBeString();
    expect(last.steps!.at(-1)).toMatchObject({ id: "check-start", status: "failed" });
  });

  test("presigned images stream too: presign, then confirm", async () => {
    const presign = await eventsOf({
      res: await api({
        path: "/images/presign",
        body: JSON.stringify({ contentType: "image/png", size: photo.length }),
        headers: { ...ndjson, "Content-Type": "application/json" },
      }),
    });
    const upload = (presign.at(-1) as { data: Presigned }).data;
    await putToBucket({ upload, body: photo });
    const confirm = await eventsOf({
      res: await api({
        path: "/images/stream-demo/confirm",
        body: JSON.stringify({ uploadKey: upload.key }),
        headers: { ...ndjson, "Content-Type": "application/json" },
      }),
    });
    expect(confirm.at(-1)?.type).toBe("done");
    expect(confirm.filter((event) => event.type === "end").length).toBeGreaterThan(3);
  });
});

describe("images", () => {
  test("through the server: the body is streamed and every variant is stored", async () => {
    const res = await api({
      path: "/images/test-photo",
      body: photo,
      headers: { "Content-Type": "image/png" },
    });
    expect(res.status).toBe(200);
    const variants = ((await res.json()) as { data: Variants }).data;
    expect(variants.sm.key).toBe("images/test-photo/sm.webp");
    expect(variants.original.key).toBe("images/test-photo/original.png");
    const stored = await fetch(variants.sm.url);
    expect(stored.status).toBe(200);
    expect(stored.headers.get("content-type")).toBe("image/webp");
  });

  test("through the server: non-images are rejected with 422", async () => {
    const res = await api({ path: "/images/not-an-image", body: "hello" });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBeString();
  });

  test("presigned: request, PUT to the bucket, confirm generates the variants", async () => {
    const presign = await json({
      path: "/images/presign",
      data: { contentType: "image/png", size: photo.byteLength },
    });
    expect(presign.status).toBe(200);
    const upload = ((await presign.json()) as { data: Presigned }).data;
    expect(upload.key).toMatch(/^staging\/images\//);
    expect((await putToBucket({ upload, body: photo })).status).toBe(200);

    const confirm = await json({
      path: "/images/direct-photo/confirm",
      data: { uploadKey: upload.key },
    });
    expect(confirm.status).toBe(200);
    const variants = ((await confirm.json()) as { data: Variants }).data;
    expect(variants.sm.key).toBe("images/direct-photo/sm.webp");
    expect((await fetch(variants.sm.url)).status).toBe(200);
    expect(
      (await fetch(`${process.env.R2_ENDPOINT ?? "http://localhost:4566"}/uploads/${upload.key}`))
        .status,
    ).toBe(404);
  });

  test("presigned: a declared type that is not an image is refused before signing", async () => {
    const res = await json({
      path: "/images/presign",
      data: { contentType: "application/pdf", size: 10 },
    });
    expect(res.status).toBe(422);
  });

  test("presigned: confirm only accepts staging keys this server issued", async () => {
    const res = await json({
      path: "/images/x/confirm",
      data: { uploadKey: "images/test-photo/sm.webp" },
    });
    expect(res.status).toBe(422);
    expect(
      (
        await fetch(
          `${process.env.R2_ENDPOINT ?? "http://localhost:4566"}/uploads/images/test-photo/sm.webp`,
        )
      ).status,
    ).toBe(200);
  });

  test("the id is validated before it reaches the bucket", async () => {
    const res = await api({ path: "/images/Bad_Id", body: photo });
    expect(res.status).toBe(422);
  });
});

describe("files", () => {
  test("lists the accepted types and limits", async () => {
    const res = await app.handle(new Request("http://localhost/api/files/rules"));
    const rules = (await res.json()) as { types: Record<string, unknown>; maxBytes: number };
    expect(Object.keys(rules.types)).toContain("application/pdf");
  });

  test("through the server: a pdf is streamed to the bucket under a fresh folder", async () => {
    const res = await api({
      path: "/files",
      body: pdf,
      headers: { "Content-Type": "application/pdf", "X-File-Name": "Quarterly Report.PDF" },
    });
    expect(res.status).toBe(200);
    const file = ((await res.json()) as { data: StoredFile }).data;
    expect(file.key).toMatch(/^files\/[0-9a-f-]{36}\/quarterly-report\.pdf$/);
    expect(file.size).toBe(pdf.byteLength);
    expect(await (await fetch(file.url)).text()).toBe(new TextDecoder().decode(pdf));
  });

  test("through the server: a type outside the whitelist is rejected", async () => {
    const res = await api({
      path: "/files",
      body: "x",
      headers: { "Content-Type": "application/x-msdownload", "X-File-Name": "setup.exe" },
    });
    expect(res.status).toBe(422);
  });

  test("through the server: content that does not match its declared type is rejected", async () => {
    const res = await api({
      path: "/files",
      body: "not really a pdf",
      headers: { "Content-Type": "application/pdf", "X-File-Name": "fake.pdf" },
    });
    expect(res.status).toBe(422);
  });

  test("presigned: request, PUT to the bucket, confirm checks the real object", async () => {
    const presign = await json({
      path: "/files/presign",
      data: { name: "report.pdf", contentType: "application/pdf", size: pdf.byteLength },
    });
    expect(presign.status).toBe(200);
    const upload = ((await presign.json()) as { data: Presigned }).data;
    expect((await putToBucket({ upload, body: pdf })).status).toBe(200);

    const confirm = await json({ path: "/files/confirm", data: { key: upload.key } });
    expect(confirm.status).toBe(200);
    expect(((await confirm.json()) as { data: StoredFile }).data.size).toBe(pdf.byteLength);
  });

  test("presigned: a declared size over the type's limit is refused before signing", async () => {
    const res = await json({
      path: "/files/presign",
      data: { name: "notes.txt", contentType: "text/plain", size: 2 * 1024 * 1024 },
    });
    expect(res.status).toBe(422);
  });

  test("presigned: an upload that lies about its type is deleted on confirm", async () => {
    const presign = await json({
      path: "/files/presign",
      data: { name: "fake.pdf", contentType: "application/pdf", size: 16 },
    });
    const upload = ((await presign.json()) as { data: Presigned }).data;
    await putToBucket({ upload, body: "not really a pdf" });

    const confirm = await json({ path: "/files/confirm", data: { key: upload.key } });
    expect(confirm.status).toBe(422);
    expect(
      (await fetch(`${process.env.R2_ENDPOINT ?? "http://localhost:4566"}/uploads/${upload.key}`))
        .status,
    ).toBe(404);
  });
});
