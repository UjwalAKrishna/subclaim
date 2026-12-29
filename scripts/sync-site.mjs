// Copies the built core into website/core, so that the page and the CLI run the same code.
// Usage: npm run build:site [-- target-directory]
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Raise this, and the ?v= on core/index.js in website/app.js, when src/core changes after a deploy.
const VERSION = 1;

const root = fileURLToPath(new URL("..", import.meta.url));
const source = path.join(root, "dist", "core");
const target = path.resolve(
  process.argv[2] ?? path.join(root, "website", "core"),
);

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
for (const name of await readdir(source)) {
  if (name.endsWith(".js")) {
    const code = await readFile(path.join(source, name), "utf8");
    const versioned = code.replace(
      /(from\s+"\.\/[\w-]+\.js)"/g,
      `$1?v=${VERSION}"`,
    );
    await writeFile(path.join(target, name), versioned);
  }
}
