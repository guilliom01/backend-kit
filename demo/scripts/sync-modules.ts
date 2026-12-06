// Copies the kit modules from the repo root into demo/src/modules, the way `jsrepo add` would
// install them. Same allowlist as jsrepo.config.ts: only **/*.ts and README.md, so local files
// (.DS_Store, test photos) never come along.
import { rm } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const target = join(import.meta.dir, "..", "src", "modules");

for (const name of ["image-upload", "file-upload"]) {
  const dest = join(target, name);
  await rm(dest, { recursive: true, force: true });
  const files = [...new Bun.Glob("**/*.ts").scanSync(join(root, name))].concat("README.md");
  for (const file of files) {
    await Bun.write(join(dest, file), Bun.file(join(root, name, file)));
  }
  console.log(`${name}: ${files.length} files`);
}
