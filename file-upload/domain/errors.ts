import { Schema } from "effect";

/** The file breaks the rules: type not allowed, empty, too big, or bytes that contradict the declared type. */
export class InvalidFile extends Schema.TaggedError<InvalidFile>()("InvalidFile", {
  reason: Schema.String
}) {}

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  key: Schema.String,
  cause: Schema.Defect()
}) {}

/** The caller passed unusable rules or options (a configuration bug, not a bad file). */
export class InvalidOptions extends Schema.TaggedError<InvalidOptions>()("InvalidOptions", {
  reason: Schema.String
}) {}

/** The key cannot be used as an object key (a caller bug, not a bad file). */
export class InvalidKeys extends Schema.TaggedError<InvalidKeys>()("InvalidKeys", {
  reason: Schema.String
}) {}
