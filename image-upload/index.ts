import { Layer } from "effect";
import { BunImageProcessorLayer } from "./infrastructure/BunImageProcessor.ts";
import { R2ImageStorageLayer } from "./infrastructure/R2ImageStorage.ts";

export {
  ImageProcessor,
  type ImageInfo,
  type InspectInput,
  type RenderedImage,
  type RenderInput
} from "./application/ImageProcessor.ts";
export {
  ImageStorage,
  type DeleteManyInput,
  type GetInput,
  type ObjectStat,
  type PresignPutInput,
  type PublicUrlInput,
  type PutInput,
  type StatInput
} from "./application/ImageStorage.ts";
export {
  confirmImageUpload,
  DEFAULT_PRESIGN_SECONDS,
  MAX_PRESIGN_SECONDS,
  requestImageUpload,
  type ConfirmImageUploadInput,
  type PresignedUpload,
  type RequestImageUploadInput
} from "./application/PresignedUpload.ts";
export {
  DEFAULT_RETRY,
  uploadImage,
  uploadImages,
  type ImageSource,
  type RetryPolicy,
  type StoredVariant,
  type UploadedImage,
  type UploadImageError,
  type UploadImageInput,
  type UploadImageOptions,
  type UploadImageResult,
  type UploadImagesInput
} from "./application/UploadImage.ts";
export {
  ImageProcessingError,
  InvalidImage,
  InvalidKeys,
  InvalidOptions,
  InvalidSpecs,
  StorageError
} from "./domain/errors.ts";
export {
  ALLOWED_FORMATS,
  DEFAULT_VARIANTS,
  MAX_UPLOAD_BYTES,
  MAX_VARIANT_SIZE,
  ORIGINAL,
  VARIANTS,
  type AllowedFormat,
  type DefaultVariantName,
  type FormatRules,
  type VariantSpec
} from "./domain/ImageVariant.ts";
export { MAX_KEY_BYTES, prefixed, type KeyFn, type KeyInput } from "./domain/ObjectKey.ts";
export { BunImageProcessorLayer } from "./infrastructure/BunImageProcessor.ts";
export { ImageUploadConfig } from "./infrastructure/ImageUploadConfig.ts";
export { R2ImageStorageLayer } from "./infrastructure/R2ImageStorage.ts";

/** Default wiring: Bun.Image for processing, Cloudflare R2 for storage (reads R2_* env vars). */
export const ImageUploadLayer = Layer.merge(BunImageProcessorLayer, R2ImageStorageLayer);
