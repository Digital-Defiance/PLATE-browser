/**
 * Gather the large files the extension packs inside itself, into `.cache/assets/`.
 *
 * Nothing here is committed to git. The extension may not load code from the
 * network (Manifest V3), so the PLATE engine, its Python runtime and the font
 * model all ship in the package.
 *
 *   PLATE_DIR      a checkout of Digital-Defiance/PLATE (default ../PLATE)
 *   PYODIDE_DIST   an unpacked Pyodide release, to skip the download
 *   PLATE_WHEEL    a prebuilt plate_svg wheel, to skip `uv build`
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PYODIDE_VERSION = "314.0.7";
/** Packages the engine imports at load, and nothing else. */
const ENGINE_PACKAGES = ["numpy", "scipy", "opencv-python", "pillow", "scikit-image"];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, ".cache");
const OUT = path.join(CACHE, "assets");

const exists = (p: string) => fs.access(p).then(() => true, () => false);
const norm = (n: string) => n.toLowerCase().replace(/_/g, "-");

async function pyodideDist(): Promise<string> {
  if (process.env.PYODIDE_DIST) return path.resolve(process.env.PYODIDE_DIST);
  const dir = path.join(CACHE, `pyodide-${PYODIDE_VERSION}`);
  if (await exists(path.join(dir, "pyodide-lock.json"))) return dir;
  await fs.mkdir(CACHE, { recursive: true });
  const archive = path.join(CACHE, `pyodide-${PYODIDE_VERSION}.tar.bz2`);
  const url = `https://github.com/pyodide/pyodide/releases/download/${PYODIDE_VERSION}/pyodide-${PYODIDE_VERSION}.tar.bz2`;
  console.log(`[assets] downloading ${url}`);
  execFileSync("curl", ["-fsSL", "-o", archive, url], { stdio: "inherit" });
  const tmp = path.join(CACHE, "pyodide-unpack");
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.mkdir(tmp);
  execFileSync("tar", ["xjf", archive, "-C", tmp], { stdio: "inherit" });
  await fs.rename(path.join(tmp, "pyodide"), dir);
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.rm(archive);
  return dir;
}

type LockEntry = { name: string; file_name: string; depends: string[]; imports?: string[] };

async function copyPyodide(dist: string) {
  const out = path.join(OUT, "pyodide");
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  const lock = JSON.parse(await fs.readFile(path.join(dist, "pyodide-lock.json"), "utf8"));
  const byName = new Map<string, string>(Object.keys(lock.packages).map(k => [norm(k), k]));
  const keep = new Set<string>();
  const visit = (name: string) => {
    const key = byName.get(norm(name));
    if (!key) throw new Error(`Pyodide has no package ${name}`);
    if (keep.has(key)) return;
    keep.add(key);
    for (const dep of (lock.packages[key] as LockEntry).depends) visit(dep);
  };
  ENGINE_PACKAGES.forEach(visit);
  const packages: Record<string, LockEntry> = {};
  for (const key of keep) {
    packages[key] = lock.packages[key];
    await fs.copyFile(path.join(dist, packages[key]!.file_name), path.join(out, packages[key]!.file_name));
  }
  await fs.writeFile(path.join(out, "pyodide-lock.json"), JSON.stringify({ ...lock, packages }));
  for (const name of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip"]) {
    await fs.copyFile(path.join(dist, name), path.join(out, name));
  }
  console.log(`[assets] pyodide: ${keep.size} packages`);
}

async function copyEngineWheel() {
  const out = path.join(OUT, "engine");
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  const plateDir = path.resolve(process.env.PLATE_DIR || path.join(ROOT, "..", "PLATE"));
  let wheel = process.env.PLATE_WHEEL;
  if (!wheel) {
    const tmp = path.join(CACHE, "wheel");
    await fs.rm(tmp, { recursive: true, force: true });
    execFileSync("uv", ["build", "--wheel", "--out-dir", tmp], { cwd: plateDir, stdio: "inherit" });
    const built = (await fs.readdir(tmp)).find(f => f.endsWith(".whl"));
    if (!built) throw new Error("uv build produced no wheel");
    wheel = path.join(tmp, built);
  }
  await fs.copyFile(wheel, path.join(out, "plate_svg.whl"));
}

async function copyFontId() {
  const plateDir = path.resolve(process.env.PLATE_DIR || path.join(ROOT, "..", "PLATE"));
  const src = path.join(plateDir, "web", "fonts");
  const out = path.join(OUT, "fontid");
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  for (const name of ["embedder.onnx", "index.json", "index.f16.bin"]) {
    await fs.copyFile(path.join(src, "fontid", name), path.join(out, name));
  }
  await fs.copyFile(path.join(src, "google-catalog.json"), path.join(out, "google-catalog.json"));
  const ort = path.join(ROOT, "node_modules", "onnxruntime-web", "dist");
  const ortOut = path.join(OUT, "ort");
  await fs.rm(ortOut, { recursive: true, force: true });
  await fs.mkdir(ortOut, { recursive: true });
  for (const name of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
    await fs.copyFile(path.join(ort, name), path.join(ortOut, name));
  }
}

async function main() {
  await copyPyodide(await pyodideDist());
  await copyEngineWheel();
  await copyFontId();
  console.log(`[assets] ready in ${path.relative(ROOT, OUT)}`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
