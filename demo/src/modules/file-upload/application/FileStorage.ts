import { Context, type Effect, type Option } from "effect";
import type { StorageError } from "../domain/errors.ts";

export type WriteInput = {
  readonly key: string;
  /** Consumed while writing; when it errors the write must fail and leave no new object behind. */
  readonly stream: ReadableStream<Uint8Array>;
  readonly contentType: string;
};

export type PresignPutInput = {
  readonly key: string;
  readonly contentType: string;
  /** Seconds until the URL expires. */
  readonly expiresIn: number;
};

export type KeyInput = {
  readonly key: string;
};

export type HeadInput = {
  readonly key: string;
  /** How many leading bytes to read. */
  readonly bytes: number;
};

export type FileStat = {
  readonly size: number;
  readonly contentType: string;
};

/** Every effect does its work when it runs, not when the method is called: retries re-run the same effect. */
export class FileStorage extends Context.Service<
  FileStorage,
  {
    write(input: WriteInput): Effect.Effect<{ readonly size: number }, StorageError>;
    presignPut(input: PresignPutInput): Effect.Effect<string, StorageError>;
    /** `None` when there is no object at the key. */
    stat(input: KeyInput): Effect.Effect<Option.Option<FileStat>, StorageError>;
    head(input: HeadInput): Effect.Effect<Uint8Array, StorageError>;
    delete(input: KeyInput): Effect.Effect<void, StorageError>;
    publicUrl(input: KeyInput): string;
  }
>()("file-upload/FileStorage") {}
