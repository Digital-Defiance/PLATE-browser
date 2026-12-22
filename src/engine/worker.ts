/**
 * Runs the unchanged PLATE engine in Python (Pyodide) inside a worker.
 *
 * Everything is loaded from inside the extension. Pyodide, its scientific packages and
 * the PLATE wheel are packed with it, because Manifest V3 forbids fetching code at runtime.
 */
import type { EngineIn, EngineOut, EngineConfig, EngineResult } from "./protocol.js";

interface Py {
  loadPackage(names: string | string[]): Promise<unknown>;
  unpackArchive(buffer: ArrayBuffer, format: string): void;
  pyimport(name: string): any;
  runPython(code: string): any;
  toPy(value: unknown): any;
}

const REQUIRED = ["numpy", "scipy", "opencv-python", "pillow", "scikit-image"];
const post = (message: EngineOut) => (self as unknown as Worker).postMessage(message);

let baseUrl = "";
let runtime: Promise<{ py: Py; web: any; toBytes: (b: Uint8Array) => any }> | undefined;

function boot() {
  runtime ??= (async () => {
    post({ type: "status", note: "Starting the engine" });
    const loader = await import(/* @vite-ignore */ new URL("pyodide/pyodide.mjs", baseUrl).href);
    const py: Py = await loader.loadPyodide({ indexURL: new URL("pyodide/", baseUrl).href });
    post({ type: "status", note: "Loading Python packages" });
    await py.loadPackage(REQUIRED);
    post({ type: "status", note: "Installing PLATE" });
    const wheel = await fetch(new URL("engine/plate_svg.whl", baseUrl));
    if (!wheel.ok) throw new Error("PLATE engine file is missing.");
    py.unpackArchive(await wheel.arrayBuffer(), "wheel");
    const web = py.pyimport("plate.web");
    const toBytes = py.runPython("lambda buffer: buffer.to_bytes()");
    return { py, web, toBytes };
  })().catch(error => { runtime = undefined; throw error; });
  return runtime;
}

async function convert(id: number, bytes: Uint8Array, filename: string, config: EngineConfig) {
  const { py, web, toBytes } = await boot();
  post({ type: "status", note: "Tracing" });
  const data = toBytes(bytes);
  const overrides = py.toPy(config);
  let proxy: any;
  try {
    proxy = web.convert_bytes(data, filename, overrides);
    const raw = proxy.toJs({ dict_converter: Object.fromEntries }) as EngineResult & { stats: Record<string, number> };
    post({ type: "result", id, result: { svg: raw.svg, stats: raw.stats, warnings: raw.warnings } });
  } finally {
    proxy?.destroy?.();
    overrides?.destroy?.();
    data?.destroy?.();
  }
}

self.addEventListener("message", (event: MessageEvent<EngineIn>) => {
  const message = event.data;
  if (message.type === "init") {
    baseUrl = message.baseUrl;
    boot().then(() => post({ type: "status", note: "Engine ready" }), error => post({ type: "error", message: String(error?.message ?? error) }));
  } else if (message.type === "convert") {
    convert(message.id, message.bytes, message.filename, message.config)
      .catch(error => post({ type: "error", id: message.id, message: String(error?.message ?? error) }));
  }
});
