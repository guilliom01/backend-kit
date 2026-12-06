import { Effect } from "effect";
import { InvalidKeys } from "./errors.ts";

/** S3 and R2 limit object keys to 1024 bytes. */
export const MAX_KEY_BYTES = 1024;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const keyProblem = ({ key }: { readonly key: unknown }): string | undefined => {
  if (typeof key !== "string") return "the key must be a string";
  const shown = JSON.stringify(key.slice(0, 60));
  if (key.length === 0) return "the key is empty";
  if (key.startsWith("/")) return `key ${shown} must not start with "/"`;
  if (key.includes("//")) return `key ${shown} must not contain "//"`;
  if (key.split("/").some((segment) => segment === "." || segment === "..")) {
    return `key ${shown} must not contain "." or ".." segments`;
  }
  if (CONTROL_CHARS.test(key)) return `key ${shown} contains control characters`;
  if (new TextEncoder().encode(key).byteLength > MAX_KEY_BYTES) {
    return `key ${shown}... is longer than ${MAX_KEY_BYTES} bytes`;
  }
  return undefined;
};

export const validateKey = ({ key }: { readonly key: unknown }) => {
  const reason = keyProblem({ key });
  return reason === undefined ? Effect.void : Effect.fail(new InvalidKeys({ reason }));
};
