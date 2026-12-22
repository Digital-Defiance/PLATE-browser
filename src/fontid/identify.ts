/**
 * Font identification, run entirely on the device.
 *
 * The model, the index of known fonts and the ONNX runtime all ship inside the
 * extension. Adapted from Digital-Defiance/PLATE web/src/fontid.ts, with the file
 * locations made configurable because an extension serves them from its own origin.
 */
import * as ort from "onnxruntime-web/wasm";
import { queryWindows } from "./prep.js";

export { queryWindows };

export interface Style { style_name: string; family_name: string; foundry: string; slug: string; source?: string }
export interface FontIndex { input_h: number; input_w: number; dim: number; num_styles: number; styles: Style[] }
export interface FontHit extends Style { score: number }

/** IEEE 754 binary16, as written by the FontID exporter. */
export function decodeHalf(bytes: ArrayBuffer): Float32Array {
  const raw = new DataView(bytes);
  const result = new Float32Array(bytes.byteLength / 2);
  for (let i = 0; i < result.length; i++) {
    const bits = raw.getUint16(i * 2, true), sign = bits & 0x8000 ? -1 : 1;
    const exponent = (bits >> 10) & 31, mantissa = bits & 1023;
    result[i] = sign * (exponent === 0 ? mantissa * 2 ** -24 :
      exponent === 31 ? (mantissa ? NaN : Infinity) : (1 + mantissa / 1024) * 2 ** (exponent - 15));
  }
  return result;
}

/** Rank styles by cosine similarity to the query and keep the best style of each family. */
export function rankEmbeddings(query: Float32Array, vectors: Float32Array, styles: Style[], limit = 8): FontHit[] {
  const dim = query.length;
  if (!dim || vectors.length !== dim * styles.length) throw new Error("Font index dimensions do not match.");
  let queryNorm = 0;
  for (let j = 0; j < dim; j++) queryNorm += query[j]! * query[j]!;
  queryNorm = Math.sqrt(queryNorm) || 1;
  const ranked = styles.map((style, i) => {
    let dot = 0, length = 0;
    for (let j = 0; j < dim; j++) {
      const v = vectors[i * dim + j]!;
      dot += v * query[j]!;
      length += v * v;
    }
    return { ...style, score: dot / (queryNorm * (Math.sqrt(length) || 1)) };
  }).sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const families: FontHit[] = [];
  for (const hit of ranked) {
    const key = hit.slug || hit.family_name;
    if (seen.has(key)) continue;
    seen.add(key);
    families.push(hit);
    if (families.length === limit) break;
  }
  return families;
}

export interface Identifier {
  styleCount: number;
  identify(source: HTMLCanvasElement, limit?: number): Promise<FontHit[]>;
}

/** Load the model and index from `baseUrl` (`fontid/`) and the ONNX runtime from `runtimeUrl` (`ort/`). */
export async function loadIdentifier(baseUrl: string, runtimeUrl: string): Promise<Identifier> {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = runtimeUrl;
  const get = async (name: string) => {
    const response = await fetch(new URL(name, baseUrl));
    if (!response.ok) throw new Error(`Font data unavailable: ${name}`);
    return response;
  };
  const [meta, bytes, session] = await Promise.all([
    get("index.json").then(r => r.json() as Promise<FontIndex>),
    get("index.f16.bin").then(r => r.arrayBuffer()),
    get("embedder.onnx").then(r => r.arrayBuffer()).then(model => ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"] })),
  ]);
  if (meta.styles.length !== meta.num_styles || bytes.byteLength !== meta.num_styles * meta.dim * 2) {
    throw new Error("Invalid font index.");
  }
  const vectors = decodeHalf(bytes);
  return {
    styleCount: meta.num_styles,
    async identify(source, limit = 8) {
      const windows = queryWindows(source, meta.input_h, meta.input_w);
      const mean = new Float32Array(meta.dim);
      for (const window of windows) {
        const result = await session.run({ image: new ort.Tensor("float32", window, [1, 1, meta.input_h, meta.input_w]) });
        const embedding = result.embedding!.data as Float32Array;
        for (let i = 0; i < mean.length; i++) mean[i]! += embedding[i]!;
      }
      return rankEmbeddings(mean, vectors, meta.styles, limit);
    },
  };
}
