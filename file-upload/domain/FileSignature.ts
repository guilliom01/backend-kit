import { Effect } from "effect";
import { InvalidFile } from "./errors.ts";

type Part = { readonly offset: number; readonly bytes: ReadonlyArray<number> };
/** A signature matches when every part matches; a type matches when any of its signatures does. */
type Signature = ReadonlyArray<Part>;

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

/**
 * Magic bytes of well-known types. A declared type listed here must start with its signature.
 * Types not listed are accepted by their declaration alone: the module cannot tell them apart from any other bytes.
 */
export const SIGNATURES: Readonly<Record<string, ReadonlyArray<Signature>>> = {
  "application/pdf": [[{ offset: 0, bytes: ascii("%PDF-") }]],
  "image/png": [[{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }]],
  "image/jpeg": [[{ offset: 0, bytes: [0xff, 0xd8, 0xff] }]],
  "image/gif": [[{ offset: 0, bytes: ascii("GIF87a") }], [{ offset: 0, bytes: ascii("GIF89a") }]],
  "image/webp": [
    [
      { offset: 0, bytes: ascii("RIFF") },
      { offset: 8, bytes: ascii("WEBP") }
    ]
  ],
  // Local file header, empty archive, spanned archive.
  "application/zip": [
    [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
    [{ offset: 0, bytes: [0x50, 0x4b, 0x05, 0x06] }],
    [{ offset: 0, bytes: [0x50, 0x4b, 0x07, 0x08] }]
  ],
  "application/gzip": [[{ offset: 0, bytes: [0x1f, 0x8b] }]],
  "video/mp4": [[{ offset: 4, bytes: ascii("ftyp") }]]
};

/** How many leading bytes are enough to check any signature above. */
export const SIGNATURE_BYTES = 16;

const matches = ({
  head,
  signature
}: {
  readonly head: Uint8Array;
  readonly signature: Signature;
}) => signature.every(({ offset, bytes }) => bytes.every((byte, i) => head[offset + i] === byte));

/** Fails when the declared type has a known signature and `head` (the first bytes) does not match it. */
export const checkSignature = ({
  contentType,
  head
}: {
  readonly contentType: string;
  readonly head: Uint8Array;
}) => {
  const signatures = SIGNATURES[contentType];
  return signatures === undefined || signatures.some((signature) => matches({ head, signature }))
    ? Effect.void
    : Effect.fail(new InvalidFile({ reason: `content does not match ${contentType}` }));
};
