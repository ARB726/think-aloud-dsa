import { cpSync, existsSync, lstatSync, realpathSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const source = resolve(root, "out");
const destination = resolve(root, "dist");
if (
  dirname(destination) !== root ||
  !existsSync(resolve(source, "index.html"))
) {
  throw new Error(
    "Expected a complete Next.js export inside this workspace before packaging.",
  );
}
if (existsSync(destination) && lstatSync(destination).isSymbolicLink()) {
  throw new Error("Refusing to replace a symlinked build directory.");
}
rmSync(destination, { recursive: true, force: true });
cpSync(source, destination, { recursive: true });
console.log(
  "Packaged Next.js static export in dist/ for FastAPI and Cloudflare.",
);
