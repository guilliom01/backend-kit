import { describe, expect, test } from "bun:test";
import { Effect, Layer, Option } from "effect";
import { ImageProcessor } from "../application/ImageProcessor.ts";
import { ImageStorage } from "../application/ImageStorage.ts";
import { confirmImageUpload, requestImageUpload } from "../application/PresignedUpload.ts";
import { uploadImage } from "../application/UploadImage.ts";
import { InvalidImage, InvalidKeys, InvalidOptions, StorageError } from "../domain/errors.ts";
import { VARIANTS, type FormatRules } from "../domain/ImageVariant.ts";
import { prefixed } from "../domain/ObjectKey.ts";

/** The first byte decides the format: 0xff is jpeg, 0x89 is png, anything else is not an image. */
const fakeProcessor = Layer.succeed(
  ImageProcessor,
  ImageProcessor.of({
    inspect: ({ bytes }) =>
      bytes[0] === 0xff
        ? Effect.succeed({ width: 4000, height: 3000, format: "jpeg" as const })
        : bytes[0] === 0x89
          ? Effect.succeed({ width: 4000, height: 3000, format: "png" as const })
          : Effect.fail(new InvalidImage({ reason: "not an image" })),
    render: () => Effect.succeed({ bytes: new Uint8Array([1]), width: 480, height: 360 })
  })
);

const memoryStorage = ({
  existing = {},
  failPutWhen = () => false
}: {
  /** Objects already in the bucket, as key -> bytes. */
  readonly existing?: Readonly<Record<string, Uint8Array>>;
  readonly failPutWhen?: (input: { readonly key: string }) => boolean;
} = {}) => {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>(
    Object.entries(existing).map(([key, bytes]) => [key, { bytes, contentType: "image/jpeg" }])
  );
  const presigned: Array<{ key: string; contentType: string; expiresIn: number }> = [];
  let gets = 0;
  const layer = Layer.succeed(
    ImageStorage,
    ImageStorage.of({
      put: ({ key, bytes, contentType }) =>
        Effect.suspend(() => {
          if (failPutWhen({ key })) return Effect.fail(new StorageError({ key, cause: "boom" }));
          objects.set(key, { bytes, contentType });
          return Effect.void;
        }),
      deleteMany: ({ keys }) => Effect.sync(() => keys.forEach((k) => objects.delete(k))),
      publicUrl: ({ key }) => `https://cdn.test/${key}`,
      presignPut: (input) =>
        Effect.sync(() => {
          presigned.push(input);
          return `https://bucket.test/${input.key}?signature=x`;
        }),
      stat: ({ key }) =>
        Effect.sync(() => {
          const object = objects.get(key);
          return object === undefined
            ? Option.none()
            : Option.some({ size: object.bytes.byteLength, contentType: object.contentType });
        }),
      get: ({ key }) =>
        Effect.suspend(() => {
          gets += 1;
          const object = objects.get(key);
          return object === undefined
            ? Effect.fail(new StorageError({ key, cause: "missing" }))
            : Effect.succeed(object.bytes);
        })
    })
  );
  return { objects, presigned, gets: () => gets, layer };
};

const run = <A, E>({
  effect,
  storage
}: {
  readonly effect: Effect.Effect<A, E, ImageProcessor | ImageStorage>;
  readonly storage: Layer.Layer<ImageStorage>;
}) => Effect.runPromise(effect.pipe(Effect.provide(Layer.merge(fakeProcessor, storage))));

const fail = <A, E>(input: Parameters<typeof run<A, E>>[0]) =>
  run({ ...input, effect: Effect.flip(input.effect) });

const jpeg = (size = 3) => new Uint8Array(size).fill(0xff);
const png = (size = 3) => new Uint8Array(size).fill(0x89);
const KEY = prefixed({ prefix: "images/test" });
const SPECS = [VARIANTS.sm, VARIANTS.original];
const NO_RETRY = { times: 0, baseDelay: "0 millis" } as const;

describe("formats", () => {
  test("a format outside `formats` is rejected and nothing is stored", async () => {
    const { objects, layer } = memoryStorage();
    const error = await fail({
      effect: uploadImage({ bytes: png(), key: KEY, specs: SPECS, formats: { jpeg: {} } }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidImage);
    expect(objects.size).toBe(0);
  });

  test("a format's own maxBytes wins over maxUploadBytes, which stays the fallback", async () => {
    const { objects, layer } = memoryStorage();
    const formats = { jpeg: { maxBytes: 4 }, png: {} };
    const tooBig = await fail({
      effect: uploadImage({ bytes: jpeg(5), key: KEY, specs: SPECS, formats, maxUploadBytes: 100 }),
      storage: layer
    });
    expect(tooBig).toBeInstanceOf(InvalidImage);
    expect(objects.size).toBe(0);

    const image = await run({
      effect: uploadImage({ bytes: png(5), key: KEY, specs: SPECS, formats, maxUploadBytes: 100 }),
      storage: layer
    });
    expect(image.variants.original.key).toBe("images/test/original.png");
  });

  test("unknown formats and invalid limits are configuration errors", async () => {
    const { layer } = memoryStorage();
    for (const formats of [{ gif: {} }, { jpeg: { maxBytes: 0 } }, {}]) {
      const error = await fail({
        effect: uploadImage({
          bytes: jpeg(),
          key: KEY,
          specs: SPECS,
          formats: formats as FormatRules
        }),
        storage: layer
      });
      expect(error).toBeInstanceOf(InvalidOptions);
    }
  });
});

const chunked = ({ chunks }: { readonly chunks: ReadonlyArray<Uint8Array> }) => {
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks[pulls];
      pulls += 1;
      if (chunk === undefined) controller.close();
      else controller.enqueue(chunk);
    }
  });
  return { stream, pulls: () => pulls };
};

describe("stream source", () => {
  test("a stream is uploaded like bytes", async () => {
    const { objects, layer } = memoryStorage();
    const { stream } = chunked({ chunks: [jpeg(2), jpeg(2)] });
    const image = await run({
      effect: uploadImage({ stream, key: KEY, specs: SPECS }),
      storage: layer
    });
    expect(image.variants.sm.key).toBe("images/test/sm.webp");
    expect(objects.get("images/test/original.jpg")?.bytes.byteLength).toBe(4);
  });

  test("reading stops as soon as the limit is exceeded and nothing is stored", async () => {
    const { objects, layer } = memoryStorage();
    const source = chunked({ chunks: [jpeg(4), jpeg(4), jpeg(4), jpeg(4)] });
    const error = await fail({
      effect: uploadImage({ stream: source.stream, key: KEY, specs: SPECS, maxUploadBytes: 6 }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidImage);
    expect(source.pulls()).toBeLessThan(4);
    expect(objects.size).toBe(0);
  });
});

describe("requestImageUpload", () => {
  test("returns a PUT url for the declared content type that expires", async () => {
    const { presigned, layer } = memoryStorage();
    const before = Date.now();
    const upload = await run({
      effect: requestImageUpload({
        key: "staging/abc",
        contentType: "image/JPEG",
        size: 1000,
        expiresIn: 60
      }),
      storage: layer
    });
    expect(upload.url).toBe("https://bucket.test/staging/abc?signature=x");
    expect(upload.method).toBe("PUT");
    expect(upload.headers).toEqual({ "Content-Type": "image/jpeg" });
    expect(upload.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 60_000);
    expect(presigned).toEqual([{ key: "staging/abc", contentType: "image/jpeg", expiresIn: 60 }]);
  });

  test("rejects a declared type or size the rules do not allow, before signing", async () => {
    const { presigned, layer } = memoryStorage();
    const formats = { jpeg: { maxBytes: 10 } };
    for (const declared of [
      { contentType: "image/png", size: 5 },
      { contentType: "application/pdf", size: 5 },
      { contentType: "image/jpeg", size: 11 },
      { contentType: "image/jpeg", size: 0 }
    ]) {
      const error = await fail({
        effect: requestImageUpload({ key: "staging/abc", formats, ...declared }),
        storage: layer
      });
      expect(error).toBeInstanceOf(InvalidImage);
    }
    expect(presigned).toHaveLength(0);
  });

  test("an invalid key or expiry is a configuration error", async () => {
    const { layer } = memoryStorage();
    const declared = { contentType: "image/jpeg", size: 5 };
    const badKey = await fail({
      effect: requestImageUpload({ key: "/staging", ...declared }),
      storage: layer
    });
    expect(badKey).toBeInstanceOf(InvalidKeys);
    for (const expiresIn of [0, 7 * 24 * 60 * 60 + 1, 1.5]) {
      const error = await fail({
        effect: requestImageUpload({ key: "staging/abc", expiresIn, ...declared }),
        storage: layer
      });
      expect(error).toBeInstanceOf(InvalidOptions);
    }
  });
});

describe("confirmImageUpload", () => {
  test("generates the variants from the uploaded original and deletes the staging object", async () => {
    const { objects, layer } = memoryStorage({ existing: { "staging/abc": jpeg(5) } });
    const image = await run({
      effect: confirmImageUpload({ uploadKey: "staging/abc", key: KEY, specs: SPECS }),
      storage: layer
    });
    expect(image.variants.sm.url).toBe("https://cdn.test/images/test/sm.webp");
    expect([...objects.keys()].sort()).toEqual(["images/test/original.jpg", "images/test/sm.webp"]);
  });

  test("an upload that is not a valid image is deleted and nothing else is stored", async () => {
    const { objects, layer } = memoryStorage({
      existing: { "staging/abc": new Uint8Array([1, 2]) }
    });
    const error = await fail({
      effect: confirmImageUpload({ uploadKey: "staging/abc", key: KEY, specs: SPECS }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidImage);
    expect(objects.size).toBe(0);
  });

  test("an upload over the limit is deleted without being downloaded", async () => {
    const { objects, gets, layer } = memoryStorage({ existing: { "staging/abc": jpeg(50) } });
    const error = await fail({
      effect: confirmImageUpload({
        uploadKey: "staging/abc",
        key: KEY,
        specs: SPECS,
        maxUploadBytes: 10
      }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidImage);
    expect(gets()).toBe(0);
    expect(objects.size).toBe(0);
  });

  test("a missing upload is reported", async () => {
    const { layer } = memoryStorage();
    const error = await fail({
      effect: confirmImageUpload({ uploadKey: "staging/missing", key: KEY, specs: SPECS }),
      storage: layer
    });
    expect(error).toBeInstanceOf(InvalidImage);
  });

  test("a storage failure keeps the staging object so the confirmation can be repeated", async () => {
    const { objects, layer } = memoryStorage({
      existing: { "staging/abc": jpeg(5) },
      failPutWhen: ({ key }) => key.endsWith("sm.webp")
    });
    const error = await fail({
      effect: confirmImageUpload({
        uploadKey: "staging/abc",
        key: KEY,
        specs: SPECS,
        retry: NO_RETRY
      }),
      storage: layer
    });
    expect(error).toBeInstanceOf(StorageError);
    expect(objects.has("staging/abc")).toBe(true);
  });
});
