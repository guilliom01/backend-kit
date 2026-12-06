import { R2FileStorageLayer } from "./infrastructure/R2FileStorage.ts";

export {
  FileStorage,
  type FileStat,
  type HeadInput,
  type KeyInput,
  type PresignPutInput,
  type WriteInput
} from "./application/FileStorage.ts";
export {
  confirmUpload,
  DEFAULT_EXPIRES_IN,
  MAX_EXPIRES_IN,
  requestUpload,
  type ConfirmUploadInput,
  type PresignedUpload,
  type RequestUploadInput
} from "./application/PresignedUpload.ts";
export { DEFAULT_RETRY, type RetryPolicy } from "./application/Retry.ts";
export type { StoredFile } from "./application/StoredFile.ts";
export { uploadFile, type UploadFileInput } from "./application/UploadFile.ts";
export { InvalidFile, InvalidKeys, InvalidOptions, StorageError } from "./domain/errors.ts";
export {
  MAX_FILE_BYTES,
  normalizeContentType,
  type FileRules,
  type TypeRule
} from "./domain/FileRules.ts";
export { SIGNATURE_BYTES, SIGNATURES } from "./domain/FileSignature.ts";
export { MAX_KEY_BYTES } from "./domain/ObjectKey.ts";
export { FileUploadConfig } from "./infrastructure/FileUploadConfig.ts";
export { R2FileStorageLayer } from "./infrastructure/R2FileStorage.ts";

/** Default wiring: Cloudflare R2 (or any S3-compatible storage) through Bun.S3Client, reading R2_* env vars. */
export const FileUploadLayer = R2FileStorageLayer;
