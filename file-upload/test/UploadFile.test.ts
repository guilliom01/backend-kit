import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { FileStorage } from "../application/FileStorage.ts";
import { uploadFile } from "../application/UploadFile.ts";
import { InvalidFile, InvalidKeys, InvalidOptions, StorageError } from "../domain/errors.ts";
import type { FileRules } from "../domain/FileRules.ts";
import { MAX_KEY_BYTES } from "../domain/ObjectKey.ts";
import { bytesOf, countingStream, memoryStorage, PDF, PNG, streamOf } from "./fakeStorage.ts";

const RULES: FileRules = {
  types: { "application/pdf": { maxBytes: 100 }, "text/plain": {}, "image/png": {} },
  maxBytes: 50
};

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

const upload = ({
  bytes,
  contentType = "application/pdf",
  key = "docs/a.pdf",
  rules = RULES
}: {
  readonly bytes: ReadonlyArray<Uint8Array>;
  readonly contentType?: string;
  readonly key?: string;
  readonly rules?: FileRules;
}) => uploadFile({ stream: streamOf({ chunks: bytes }), key, contentType, rules });

describe("uploadFile", () => {
  test("streams an allowed file and returns its key, url, size and normalized content type", async () => {
    const { objects, layer } = memoryStorage();
    const file = await succeed({
      effect: upload({
        bytes: [bytesOf({ head: PDF, size: 60 }), new Uint8Array(40)],
        contentType: "Application/PDF; charset=binary"
      }),
      storage: layer
    });

    expect(file).toEqual({
      key: "docs/a.pdf",
      url: "https://cdn.test/docs/a.pdf",
      size: 100,
      contentType: "application/pdf"
    });
    expect(objects.get("docs/a.pdf")?.bytes.byteLength).toBe(100);
    expect(objects.get("docs/a.pdf")?.contentType).toBe("application/pdf");
  });

  test("rejects a content type outside the whitelist before writing", async () => {
    const { calls, layer } = memoryStorage();
    const error = await fail({
      effect: upload({ bytes: [new Uint8Array(5)], contentType: "application/x-msdownload" }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
    expect(calls.write).toBe(0);
  });

  test("a type's own maxBytes wins over the fallback", async () => {
    const { layer } = memoryStorage();
    // 80 bytes: above the 50-byte fallback but within the PDF's own 100-byte limit.
    const ok = await succeed({
      effect: upload({ bytes: [bytesOf({ head: PDF, size: 80 })] }),
      storage: layer
    });
    expect(ok.size).toBe(80);

    const error = await fail({
      effect: upload({ bytes: [bytesOf({ head: PDF, size: 101 })] }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
  });

  test("a type without its own limit uses the fallback maxBytes", async () => {
    const { layer } = memoryStorage();
    const ok = await succeed({
      effect: upload({ bytes: [new Uint8Array(50)], contentType: "text/plain", key: "a.txt" }),
      storage: layer
    });
    expect(ok.size).toBe(50);

    const error = await fail({
      effect: upload({ bytes: [new Uint8Array(51)], contentType: "text/plain", key: "a.txt" }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
  });

  test("stops reading as soon as the limit is exceeded and stores nothing", async () => {
    const { objects, layer } = memoryStorage();
    const source = countingStream({ first: PDF, chunkSize: 30, chunks: 1000 });
    const error = await fail({
      effect: uploadFile({
        stream: source.stream,
        key: "docs/big.pdf",
        contentType: "application/pdf",
        rules: RULES
      }),
      storage: layer
    });

    expect(error).toBeInstanceOf(InvalidFile);
    expect(source.pulled()).toBeLessThan(10);
    expect(objects.size).toBe(0);
  });

  test("an upload over the limit leaves the object already at that key untouched", async () => {
    const previous = { bytes: bytesOf({ head: PDF, size: 10 }), contentType: "application/pdf" };
    const { objects, layer } = memoryStorage({ existing: { "docs/a.pdf": previous } });
    await fail({ effect: upload({ bytes: [bytesOf({ head: PDF, size: 101 })] }), storage: layer });
    expect(objects.get("docs/a.pdf")).toBe(previous);
  });

  test("rejects bytes that do not match the declared type's signature before writing", async () => {
    const { calls, layer } = memoryStorage();
    const error = await fail({
      effect: upload({ bytes: [bytesOf({ head: PNG, size: 20 })] }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
    expect(calls.write).toBe(0);
  });

  test("checks the signature even when it is split across chunks", async () => {
    const { layer } = memoryStorage();
    const file = await succeed({
      effect: upload({
        bytes: [PNG.slice(0, 2), PNG.slice(2, 5), PNG.slice(5), new Uint8Array(10)],
        contentType: "image/png",
        key: "a.png"
      }),
      storage: layer
    });
    expect(file.size).toBe(18);
  });

  test("accepts a type without a known signature by its declaration", async () => {
    const { layer } = memoryStorage();
    const file = await succeed({
      effect: upload({ bytes: [PNG], contentType: "text/plain", key: "notes.txt" }),
      storage: layer
    });
    expect(file.contentType).toBe("text/plain");
  });

  test("rejects an empty file before writing", async () => {
    const { calls, layer } = memoryStorage();
    const error = await fail({
      effect: upload({ bytes: [], contentType: "text/plain" }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidFile);
    expect(calls.write).toBe(0);
  });

  test("surfaces a storage failure as StorageError", async () => {
    const { layer } = memoryStorage({ failWhen: ({ op }) => op === "write" });
    const error = await fail({ effect: upload({ bytes: [PDF] }), storage: layer });
    expect(error).toBeInstanceOf(StorageError);
  });

  const badKeys = [
    ["an empty key", ""],
    ["a leading slash", "/a.pdf"],
    ["a double slash", "a//b.pdf"],
    ["control characters", "a\nb.pdf"],
    ["a parent segment", "../x.pdf"],
    ["a nested parent segment", "a/../b.pdf"],
    ["a trailing parent segment", "a/.."],
    ["a current-dir segment", "a/./b.pdf"],
    ["a key over the byte limit", "a".repeat(MAX_KEY_BYTES + 1)]
  ] as const;
  for (const [label, key] of badKeys) {
    test(`rejects ${label} with InvalidKeys before writing`, async () => {
      const { calls, layer } = memoryStorage();
      const error = await fail({ effect: upload({ bytes: [PDF], key }), storage: layer });
      expect(error).toBeInstanceOf(InvalidKeys);
      expect(calls.write).toBe(0);
    });
  }

  const badRules: ReadonlyArray<readonly [string, FileRules]> = [
    ["no types", { types: {} }],
    ["a zero fallback limit", { types: { "text/plain": {} }, maxBytes: 0 }],
    ["a fractional fallback limit", { types: { "text/plain": {} }, maxBytes: 1.5 }],
    ["a negative type limit", { types: { "text/plain": { maxBytes: -1 } } }],
    ["a malformed MIME type", { types: { "not a mime": {} } }]
  ];
  for (const [label, rules] of badRules) {
    test(`rejects rules with ${label} as InvalidOptions before writing`, async () => {
      const { calls, layer } = memoryStorage();
      const error = await fail({
        effect: upload({ bytes: [PDF], contentType: "text/plain", rules }),
        storage: layer
      });
      expect(error).toBeInstanceOf(InvalidOptions);
      expect(calls.write).toBe(0);
    });
  }
});
