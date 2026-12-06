import { app } from "./app.ts";

// Bun caps request bodies at 128 MB by default; streamed uploads are bounded by the module rules instead.
app.listen({ port: 3000, maxRequestBodySize: 4 * 1024 * 1024 * 1024 });
console.log(`API on http://localhost:${app.server?.port}/api`);
