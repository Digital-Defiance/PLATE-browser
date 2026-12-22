/** Swap the pixel pictures inside an SVG for traced vector versions. */

const SVG_NS = "http://www.w3.org/2000/svg";
/** Pictures smaller than this (in either direction) are icons or spacers, not worth tracing. */
const MIN_SIDE = 16;

export interface Picture { element: SVGImageElement; href: string }

/** The embedded raster pictures that are large enough to trace. */
export function findPictures(doc: Document): Picture[] {
  const found: Picture[] = [];
  for (const element of doc.querySelectorAll("image")) {
    const href = element.getAttribute("href") ?? element.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "";
    if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(href)) continue;
    if (Number.parseFloat(element.getAttribute("width") ?? "0") < MIN_SIDE) continue;
    if (Number.parseFloat(element.getAttribute("height") ?? "0") < MIN_SIDE) continue;
    found.push({ element: element as SVGImageElement, href });
  }
  return found;
}

export function parseSvg(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  if (doc.querySelector("parsererror")) throw new Error("The SVG could not be read.");
  return doc;
}

export function countPictures(svg: string): number {
  try { return findPictures(parseSvg(svg)).length; } catch { return 0; }
}

/** Give every id in a traced SVG a prefix, and the references to it, so two traced pictures never clash. */
export function prefixIds(svg: string, prefix: string): string {
  const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]!);
  let out = svg;
  for (const id of new Set(ids)) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out
      .replace(new RegExp(`\\bid="${escaped}"`, "g"), `id="${prefix}${id}"`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, "g"), `url(#${prefix}${id})`)
      .replace(new RegExp(`(href=")#${escaped}"`, "g"), `$1#${prefix}${id}"`);
  }
  return out;
}

/**
 * Replace one `<image>` by the traced SVG, placed in the same box. The picture's own clip, opacity,
 * transform and filter stay on a wrapping group, so the layout around it does not change.
 */
export function replacePicture(doc: Document, picture: Picture, traced: string, prefix: string): void {
  const source = parseSvg(prefixIds(traced, prefix)).documentElement;
  const image = picture.element;
  const nested = doc.importNode(source, true) as unknown as SVGSVGElement;
  const width = image.getAttribute("width") ?? "0", height = image.getAttribute("height") ?? "0";
  if (!nested.getAttribute("viewBox")) {
    const w = Number.parseFloat(source.getAttribute("width") ?? "") || Number.parseFloat(width);
    const h = Number.parseFloat(source.getAttribute("height") ?? "") || Number.parseFloat(height);
    nested.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }
  nested.setAttribute("x", image.getAttribute("x") ?? "0");
  nested.setAttribute("y", image.getAttribute("y") ?? "0");
  nested.setAttribute("width", width);
  nested.setAttribute("height", height);
  nested.setAttribute("preserveAspectRatio", "none");
  nested.removeAttribute("xmlns:xlink");

  const group = doc.createElementNS(SVG_NS, "g");
  for (const name of ["clip-path", "opacity", "transform", "filter", "mask"]) {
    const value = image.getAttribute(name);
    if (value !== null) group.setAttribute(name, value);
  }
  group.setAttribute("data-plate", "traced-picture");
  group.append(nested);
  image.replaceWith(group);
}

export function serialize(doc: Document): string {
  return new XMLSerializer().serializeToString(doc.documentElement);
}

/** The picture's bytes and a file name the engine accepts. Other formats are re-encoded as PNG. */
export async function pictureBlob(href: string): Promise<{ blob: Blob; filename: string }> {
  const blob = await (await fetch(href)).blob();
  if (blob.type === "image/png") return { blob, filename: "picture.png" };
  if (blob.type === "image/jpeg") return { blob, filename: "picture.jpg" };
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("Could not read the picture.")), "image/png"));
  return { blob: png, filename: "picture.png" };
}
