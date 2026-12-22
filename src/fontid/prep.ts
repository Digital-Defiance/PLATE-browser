/**
 * Image preparation for the font identification model (no model code, so it can be tested alone).
 * Copied unchanged from Digital-Defiance/PLATE web/src/fontid-prep.ts. Keep the two in step: the model
 * was trained on exactly this preparation.
 */

/** Otsu's threshold, as OpenCV computes it: pixels above the returned value are one class. */
function otsu(gray: Uint8Array): number {
  const hist = new Float64Array(256);
  for (const v of gray) hist[v]!++;
  const N = gray.length;
  let mu = 0;
  for (let i = 0; i < 256; i++) mu += i * hist[i]! / N;
  let q1 = 0, mu1 = 0, maxSigma = 0, maxVal = 0;
  const eps = 1.1920929e-7;
  for (let i = 0; i < 256; i++) {
    const p = hist[i]! / N;
    mu1 *= q1;
    q1 += p;
    const q2 = 1 - q1;
    if (Math.min(q1, q2) < eps || Math.max(q1, q2) > 1 - eps) continue;
    mu1 = (mu1 + i * p) / q1;
    const mu2 = (mu - q1 * mu1) / q2;
    const sigma = q1 * q2 * (mu1 - mu2) ** 2;
    if (sigma > maxSigma) { maxSigma = sigma; maxVal = i; }
  }
  return maxVal;
}

/** numpy.percentile with linear interpolation, then truncated like astype(int). */
function percentile(counts: Float64Array, n: number, p: number): number {
  const pos = p / 100 * (n - 1), lo = Math.floor(pos), frac = pos - lo;
  let seen = 0, a = -1, b = -1;
  for (let v = 0; v < counts.length; v++) {
    seen += counts[v]!;
    if (a < 0 && seen > lo) a = v;
    if (seen > lo + 1) { b = v; break; }
  }
  if (b < 0) b = a;
  return Math.trunc(a + (b - a) * frac);
}

/**
 * Port of font_id's query_windows (fontid/synth.py), so the browser feeds the model
 * exactly what training and evaluation did: Otsu ink mask (polarity from the
 * border), trim to the 0.5–99.5 percentile of ink with 15% padding, scale to the
 * model height, then one window padded on the right with the edge colour, or up
 * to eight overlapping windows.
 */
export function queryWindows(source: HTMLCanvasElement, height: number, width: number): Float32Array[] {
  const doc = source.ownerDocument;
  const flat = doc.createElement("canvas");
  flat.width = source.width; flat.height = source.height;
  const fctx = flat.getContext("2d", { willReadFrequently: true })!;
  fctx.fillStyle = "white";
  fctx.fillRect(0, 0, flat.width, flat.height);
  fctx.drawImage(source, 0, 0);
  const W0 = flat.width, H0 = flat.height;
  const rgba = fctx.getImageData(0, 0, W0, H0).data;
  const gray = new Uint8Array(W0 * H0);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = Math.round(.299 * rgba[i * 4]! + .587 * rgba[i * 4 + 1]! + .114 * rgba[i * 4 + 2]!);
  }
  const t = otsu(gray);
  const border: number[] = [];
  for (let x = 0; x < W0; x++) border.push(gray[x]!, gray[(H0 - 1) * W0 + x]!);
  for (let y = 0; y < H0; y++) border.push(gray[y * W0]!, gray[y * W0 + W0 - 1]!);
  border.sort((a, b) => a - b);
  const mid = border.length % 2 ? border[(border.length - 1) / 2]! : (border[border.length / 2 - 1]! + border[border.length / 2]!) / 2;
  const darkInk = mid > t;
  const ys = new Float64Array(H0), xs = new Float64Array(W0);
  let count = 0;
  for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) {
    const v = gray[y * W0 + x]!;
    if (darkInk ? v < t : v > t) { ys[y]!++; xs[x]!++; count++; }
  }
  let cx0 = 0, cy0 = 0, cx1 = W0, cy1 = H0;
  if (count > 20) {
    const y0 = percentile(ys, count, .5), y1 = percentile(ys, count, 99.5);
    const x0 = percentile(xs, count, .5), x1 = percentile(xs, count, 99.5);
    const pad = Math.trunc(.15 * Math.max(1, y1 - y0));
    cy0 = Math.max(0, y0 - pad); cy1 = Math.min(H0, y1 + pad + 1);
    cx0 = Math.max(0, x0 - pad); cx1 = Math.min(W0, x1 + pad + 1);
  }
  const sw = cx1 - cx0, sh = cy1 - cy0;
  const scaled = Math.max(1, Math.round(sw * height / sh));
  const strip = doc.createElement("canvas");
  strip.width = scaled; strip.height = height;
  const sctx = strip.getContext("2d", { willReadFrequently: true })!;
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(flat, cx0, cy0, sw, sh, 0, 0, scaled, height);
  const px = sctx.getImageData(0, 0, scaled, height).data;
  const img = new Uint8Array(scaled * height);
  for (let i = 0; i < img.length; i++) img[i] = Math.round(.299 * px[i * 4]! + .587 * px[i * 4 + 1]! + .114 * px[i * 4 + 2]!);
  const tensor = (at: (x: number, y: number) => number) => {
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = (at(x, y) / 255 - .5) / .5;
    return out;
  };
  if (scaled <= width) {
    const edges: number[] = [];
    for (let y = 0; y < height; y++) edges.push(img[y * scaled]!, img[y * scaled + scaled - 1]!);
    edges.sort((a, b) => a - b);
    const fill = Math.trunc(edges.length % 2 ? edges[(edges.length - 1) / 2]! : (edges[edges.length / 2 - 1]! + edges[edges.length / 2]!) / 2);
    return [tensor((x, y) => x < scaled ? img[y * scaled + x]! : fill)];
  }
  const n = Math.min(8, Math.ceil((scaled - width) / (width / 2)) + 1);
  return Array.from({ length: n }, (_, i) => {
    const start = Math.trunc(n === 1 ? 0 : i * (scaled - width) / (n - 1));
    return tensor((x, y) => img[y * scaled + start + x]!);
  });
}
