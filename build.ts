/** Build the unpacked extension into `dist/`. Run `npm run assets` first. */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, "dist");
const ASSETS = path.join(ROOT, ".cache", "assets");

const common = { bundle: true, target: "chrome116", platform: "browser" as const, sourcemap: false, logLevel: "warning" as const };

async function main() {
  try { await fs.access(path.join(ASSETS, "pyodide", "pyodide.mjs")); }
  catch { throw new Error("Run `npm run assets` first."); }

  await fs.rm(DIST, { recursive: true, force: true });
  await fs.mkdir(DIST, { recursive: true });

  await build({ ...common, format: "esm", entryPoints: { background: "src/background.ts", sidepanel: "src/sidepanel.ts", "engine-worker": "src/engine/worker.ts" }, outdir: DIST });
  // Injected into pages, so a plain script rather than a module.
  await build({ ...common, format: "iife", entryPoints: { select: "src/select.ts", element: "src/page/element.ts" }, outdir: DIST });

  await fs.copyFile(path.join(ROOT, "manifest.json"), path.join(DIST, "manifest.json"));
  await fs.cp(path.join(ROOT, "public"), DIST, { recursive: true });
  for (const name of ["pyodide", "engine", "fontid", "ort"]) {
    await fs.cp(path.join(ASSETS, name), path.join(DIST, name), { recursive: true });
  }
  console.log("[build] wrote dist/");
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
