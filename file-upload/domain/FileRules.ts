import { Effect } from "effect";
import { InvalidFile, InvalidOptions } from "./errors.ts";

export type TypeRule = {
  /** Largest accepted file of this type, in bytes. Wins over `FileRules.maxBytes`. */
  readonly maxBytes?: number;
};

export type FileRules = {
  /** Whitelist of MIME types (e.g. `"application/pdf"`); any other type is rejected. */
  readonly types: Readonly<Record<string, TypeRule>>;
  /** Limit for types without their own `maxBytes`. Defaults to `MAX_FILE_BYTES`. */
  readonly maxBytes?: number;
};

/** Default ceiling when neither the type nor the rules set one: 5 GiB, the largest single PUT S3 and R2 accept. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024 * 1024;

const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

/** `"Text/Plain; charset=utf-8"` -> `"text/plain"`. */
export const normalizeContentType = ({ contentType }: { readonly contentType: string }) =>
  contentType.split(";")[0]!.trim().toLowerCase();

const isLimit = (value: number) => Number.isInteger(value) && value >= 1;

/** Validated rules: the byte limit of every allowed (normalized) type. */
export type ResolvedRules = ReadonlyMap<string, number>;

export const resolveRules = ({ rules }: { readonly rules: FileRules }) => {
  const fallback = rules.maxBytes ?? MAX_FILE_BYTES;
  const problem = (reason: string) => Effect.fail(new InvalidOptions({ reason }));
  if (!isLimit(fallback)) return problem(`maxBytes must be a positive integer, got ${fallback}`);

  const entries = Object.entries(rules.types ?? {});
  if (entries.length === 0) return problem("types must allow at least one MIME type");

  const limits = new Map<string, number>();
  for (const [type, rule] of entries) {
    const normalized = normalizeContentType({ contentType: type });
    if (!MIME_PATTERN.test(normalized)) return problem(`invalid MIME type "${type}"`);
    const limit = rule.maxBytes ?? fallback;
    if (!isLimit(limit)) {
      return problem(`types["${type}"].maxBytes must be a positive integer, got ${limit}`);
    }
    limits.set(normalized, limit);
  }
  return Effect.succeed<ResolvedRules>(limits);
};

/** The byte limit for an allowed content type; a type outside the whitelist is `InvalidFile`. */
export const limitFor = ({
  rules,
  contentType
}: {
  readonly rules: ResolvedRules;
  readonly contentType: string;
}) => {
  const limit = rules.get(contentType);
  return limit === undefined
    ? Effect.fail(new InvalidFile({ reason: `type not allowed: ${contentType || "(none)"}` }))
    : Effect.succeed(limit);
};

export const checkSize = ({ size, limit }: { readonly size: number; readonly limit: number }) =>
  Number.isInteger(size) && size >= 1 && size <= limit
    ? Effect.void
    : Effect.fail(new InvalidFile({ reason: `size must be between 1 and ${limit} bytes` }));
