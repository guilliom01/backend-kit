import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { FileStorage } from "../application/FileStorage.ts";
import { confirmUpload, MAX_EXPIRES_IN, requestUpload } from "../application/PresignedUpload.ts";
import { InvalidFile, InvalidKeys, InvalidOptions, StorageError } from "../domain/errors.ts";
import type { FileRules } from "../domain/FileRules.ts";
import { bytesOf, memoryStorage, PDF, PNG } from "./fakeStorage.ts";

const RULES: FileRules = {
  types: { "application/pdf": { maxBytes: 100 }, "text/plain": {} },
  maxBytes: 50
};
const NO_RETRY = { times: 0, baseDelay: "0 millis" } as const;
const FAST_RETRY = { times: 2, baseDelay: "0 millis" } as const;

const succeed = <A, E>({
  effect,
  storage
}: {
  readonly effect: Effect.Effect<A, E, FileStorage>;
  readonly storage: Layer.Layer<FileStorage>;
}) => Effect.runPromise(effect.pipe(Effect.provide(storage)));

const fail = <A, E>({
  effect,
  storage
}: {
  readonly effect: Effect.Effect<A, E, FileStorage>;
  readonly storage: Layer.Layer<FileStorage>;
}) => Effect.runPromise(Effect.flip(effect).pipe(Effect.provide(storage)));

describe("requestUpload", () => {
  test("returns a presigned PUT url with the headers the client must send and its expiry", async () => {
    const { layer } = memoryStorage();
    const before = Date.now();
    const upload = await succeed({
      effect: requestUpload({
        key: "docs/a.pdf",
        contentType: "application/pdf",
        size: 100,
        rules: RULES
      }),
      storage: layer
    });

    expect(upload.url).toBe("https://signed.test/docs/a.pdf?type=application%2Fpdf&expires=600");
    expect(upload.method).toBe("PUT");
    expect(upload.headers).toEqual({ "Content-Type": "application/pdf" });
    expect(upload.key).toBe("docs/a.pdf");
    expect(upload.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 600_000);
    expect(upload.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 600_000);
  });

  test("rejects a declared size over the type's limit", async () => {
    const { calls, layer } = memoryStorage();
    const error = await fail({
      effect: requestUpload({
        key: "a.pdf",
        contentType: "application/pdf",
        size: 101,
        rules: RULES
      }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
    expect(calls.presign).toBe(0);
  });

  test("rejects a declared size of zero", async () => {
    const { layer } = memoryStorage();
    const error = await fail({
      effect: requestUpload({ key: "a.txt", contentType: "text/plain", size: 0, rules: RULES }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
  });

  test("rejects a declared type outside the whitelist", async () => {
    const { calls, layer } = memoryStorage();
    const error = await fail({
      effect: requestUpload({
        key: "a.exe",
        contentType: "application/x-msdownload",
        size: 10,
        rules: RULES
      }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
    expect(calls.presign).toBe(0);
  });

  test("rejects an invalid key", async () => {
    const { layer } = memoryStorage();
    const error = await fail({
      effect: requestUpload({
        key: "/a.pdf",
        contentType: "application/pdf",
        size: 10,
        rules: RULES
      }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidKeys);
  });

  test("rejects invalid rules", async () => {
    const { layer } = memoryStorage();
    const error = await fail({
      effect: requestUpload({
        key: "a.pdf",
        contentType: "application/pdf",
        size: 10,
        rules: { types: {} }
      }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidOptions);
  });

  for (const expiresIn of [0, 1.5, MAX_EXPIRES_IN + 1]) {
    test(`rejects expiresIn ${expiresIn} with InvalidOptions`, async () => {
      const { layer } = memoryStorage();
      const error = await fail({
        effect: requestUpload({
          key: "a.pdf",
          contentType: "application/pdf",
          size: 10,
          rules: RULES,
          expiresIn
        }),
        storage: layer
      });
      expect(error).toBeInstanceOf(InvalidOptions);
    });
  }
});

describe("confirmUpload", () => {
  const confirm = ({ key = "docs/a.pdf" }: { readonly key?: string } = {}) =>
    confirmUpload({ key, rules: RULES, retry: NO_RETRY });

  test("accepts an object that respects the rules", async () => {
    const { layer } = memoryStorage({
      existing: {
        "docs/a.pdf": { bytes: bytesOf({ head: PDF, size: 90 }), contentType: "application/pdf" }
      }
    });
    const file = await succeed({ effect: confirm(), storage: layer });
    expect(file).toEqual({
      key: "docs/a.pdf",
      url: "https://cdn.test/docs/a.pdf",
      size: 90,
      contentType: "application/pdf"
    });
  });

  const violations = [
    [
      "a size over the type's limit",
      { bytes: bytesOf({ head: PDF, size: 101 }), contentType: "application/pdf" }
    ],
    [
      "a real type outside the whitelist",
      { bytes: bytesOf({ head: PDF, size: 10 }), contentType: "application/zip" }
    ],
    [
      "bytes that do not match the signature",
      { bytes: bytesOf({ head: PNG, size: 10 }), contentType: "application/pdf" }
    ]
  ] as const;
  for (const [label, object] of violations) {
    test(`deletes the object and fails with InvalidFile for ${label}`, async () => {
      const { objects, layer } = memoryStorage({ existing: { "docs/a.pdf": object } });
      const error = await fail({ effect: confirm(), storage: layer });
      expect(error).toBeInstanceOf(InvalidFile);
      expect(objects.has("docs/a.pdf")).toBe(false);
    });
  }

  test("fails with InvalidFile when nothing was uploaded, without deleting", async () => {
    const { calls, layer } = memoryStorage();
    const error = await fail({ effect: confirm(), storage: layer });
    expect(error).toEqual(new InvalidFile({ reason: "upload not found" }));
    expect(calls.delete).toBe(0);
  });

  test("retries transient storage failures", async () => {
    const { layer } = memoryStorage({
      existing: {
        "docs/a.pdf": { bytes: bytesOf({ head: PDF, size: 10 }), contentType: "application/pdf" }
      },
      failWhen: ({ op, attempt }) => op === "stat" && attempt === 1
    });
    const file = await succeed({
      effect: confirmUpload({ key: "docs/a.pdf", rules: RULES, retry: FAST_RETRY }),
      storage: layer
    });
    expect(file.size).toBe(10);
  });

  test("gives up with StorageError when retries are disabled", async () => {
    const { layer } = memoryStorage({ failWhen: ({ op }) => op === "stat" });
    const error = await fail({ effect: confirm(), storage: layer });
    expect(error).toBeInstanceOf(StorageError);
  });
});
