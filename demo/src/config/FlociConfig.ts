import { ConfigProvider } from "effect";

/** Fallback config for the local floci emulator; real env vars take precedence. Dummy credentials: floci ignores them. */
export const FlociConfigLayer = ConfigProvider.layerAdd(
  ConfigProvider.fromUnknown({
    R2_ENDPOINT: "http://localhost:4566",
    R2_REGION: "us-east-1",
    R2_ACCESS_KEY_ID: "test",
    R2_SECRET_ACCESS_KEY: "test",
    R2_BUCKET: "uploads",
    R2_PUBLIC_URL: "http://localhost:4566/uploads",
  }),
);
