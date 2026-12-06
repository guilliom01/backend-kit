import { Context, type Effect, type Option } from "effect";
import type { StorageError } from "../domain/errors.ts";

export type PutInput = {
  readonly key: string;
  readonly bytes: Uint8Array;
  readonly contentType: string;
};

export type DeleteManyInput = {
  readonly keys: ReadonlyArray<string>;
};

export type PublicUrlInput = {
  readonly key: string;
};

export type PresignPutInput = {
  readonly key: string;
  readonly contentType: string;
  /** Seconds until the URL expires. */
  readonly expiresIn: number;
};

export type StatInput = {
  readonly key: string;
};

export type ObjectStat = {
  readonly size: number;
  readonly contentType: string;
};

export type GetInput = {
  readonly key: string;
};

export class ImageStorage extends Context.Service<
  ImageStorage,
  {
    put(input: PutInput): Effect.Effect<void, StorageError>;
    deleteMany(input: DeleteManyInput): Effect.Effect<void, StorageError>;
    publicUrl(input: PublicUrlInput): string;
    /** A URL that lets anyone holding it PUT one object at `key` until it expires. */
    presignPut(input: PresignPutInput): Effect.Effect<string, StorageError>;
    /** None when there is no object at `key`. */
    stat(input: StatInput): Effect.Effect<Option.Option<ObjectStat>, StorageError>;
    get(input: GetInput): Effect.Effect<Uint8Array, StorageError>;
  }
>()("image-upload/ImageStorage") {}
