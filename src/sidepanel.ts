import { loadIdentifier, type FontHit, type Identifier } from "./fontid/identify.js";
import type { EngineIn, EngineOut, EngineResult, Preset } from "./engine/protocol.js";
import { PENDING_KEY, type Pending } from "./shared.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const els = {
  empty: $("empty"), preview: $<HTMLImageElement>("preview"), file: $<HTMLInputElement>("file"), drop: $("drop"),
  identify: $<HTMLButtonElement>("identify"), trace: $<HTMLButtonElement>("trace"), preset: $<HTMLSelectElement>("preset"),
  status: $("status"), fonts: $("fonts"), hits: $("hits"), svg: $("svg"), svgview: $<HTMLImageElement>("svgview"),
  svginfo: $("svginfo"), download: $<HTMLAnchorElement>("download"), about: $("about"),
};

interface Current { blob: Blob; filename: string; url: string }
let current: Current | null = null;
let busy = false;

function say(text: string, error = false) {
  els.status.textContent = text;
  els.status.classList.toggle("error", error);
}

function setBusy(value: boolean) {
  busy = value;
  els.identify.disabled = value || !current;
  els.trace.disabled = value || !current;
}

async function setPicture(blob: Blob, filename: string) {
  if (current) URL.revokeObjectURL(current.url);
  current = { blob, filename, url: URL.createObjectURL(blob) };
  els.preview.src = current.url;
  els.preview.hidden = false;
  els.empty.hidden = true;
  els.fonts.hidden = true;
  els.svg.hidden = true;
  say("");
  setBusy(false);
}

/* -------------------------------- font ID --------------------------------- */

let identifier: Promise<Identifier> | undefined;
let googleFamilies: Promise<Set<string>> | undefined;

function getIdentifier() {
  identifier ??= loadIdentifier(chrome.runtime.getURL("fontid/"), chrome.runtime.getURL("ort/"))
    .catch(error => { identifier = undefined; throw error; });
  return identifier;
}

function getGoogleFamilies() {
  googleFamilies ??= fetch(chrome.runtime.getURL("fontid/google-catalog.json"))
    .then(r => r.json() as Promise<Array<{ family: string }>>)
    .then(list => new Set(list.map(entry => entry.family)))
    .catch(() => new Set<string>());
  return googleFamilies;
}

async function toCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

export function renderHits(list: HTMLElement, hits: FontHit[], google: ReadonlySet<string>) {
  list.replaceChildren();
  for (const hit of hits) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = hit.family_name;
    const score = document.createElement("span");
    score.className = "score";
    score.textContent = `${hit.style_name} · ${Math.round(Math.max(0, hit.score) * 100)}% similar`;
    item.append(name, score);
    if (google.has(hit.family_name)) {
      const link = document.createElement("a");
      link.href = `https://fonts.google.com/specimen/${encodeURIComponent(hit.family_name).replace(/%20/g, "+")}`;
      link.target = "_blank";
      link.rel = "noreferrer noopener";
      link.textContent = "Google Fonts";
      item.append(link);
    }
    list.append(item);
  }
}

async function runIdentify() {
  if (!current || busy) return;
  setBusy(true);
  try {
    say("Loading the font model (first time only)…");
    const [model, google] = await Promise.all([getIdentifier(), getGoogleFamilies()]);
    say("Comparing…");
    const hits = await model.identify(await toCanvas(current.blob));
    renderHits(els.hits, hits, google);
    els.fonts.hidden = false;
    say(hits.length ? `Compared with ${model.styleCount.toLocaleString()} font styles.` : "No match found.");
  } catch (error) {
    say(`Could not identify the font: ${(error as Error).message}`, true);
  } finally {
    setBusy(false);
  }
}

/* ------------------------------- SVG tracing ------------------------------ */

let worker: Worker | undefined;
let nextId = 1;
const waiting = new Map<number, { resolve(r: EngineResult): void; reject(e: Error): void }>();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(chrome.runtime.getURL("engine-worker.js"), { type: "module" });
  worker.addEventListener("message", (event: MessageEvent<EngineOut>) => {
    const message = event.data;
    if (message.type === "status") say(`${message.note}…`);
    else if (message.type === "result") waiting.get(message.id)?.resolve(message.result);
    else if (message.type === "error") {
      if (message.id !== undefined) waiting.get(message.id)?.reject(new Error(message.message));
      else say(message.message, true);
    }
  });
  const init: EngineIn = { type: "init", baseUrl: chrome.runtime.getURL("") };
  worker.postMessage(init);
  return worker;
}

async function convert(blob: Blob, filename: string, preset: Preset): Promise<EngineResult> {
  const id = nextId++;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const reply = new Promise<EngineResult>((resolve, reject) => waiting.set(id, { resolve, reject }));
  const message: EngineIn = { type: "convert", id, bytes, filename, config: { preset } };
  getWorker().postMessage(message, [bytes.buffer]);
  try { return await reply; } finally { waiting.delete(id); }
}

/** The engine reads PNG and JPEG. Anything else is re-encoded as PNG first. */
async function engineInput(item: Current): Promise<{ blob: Blob; filename: string }> {
  if (item.blob.type === "image/png") return { blob: item.blob, filename: "picture.png" };
  if (item.blob.type === "image/jpeg") return { blob: item.blob, filename: "picture.jpg" };
  const canvas = await toCanvas(item.blob);
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("Could not read the picture.")), "image/png"));
  return { blob: png, filename: "picture.png" };
}

let svgUrl: string | undefined;

async function runTrace() {
  if (!current || busy) return;
  setBusy(true);
  try {
    say("Starting the engine (first time only)…");
    const input = await engineInput(current);
    const result = await convert(input.blob, input.filename, els.preset.value as Preset);
    if (svgUrl) URL.revokeObjectURL(svgUrl);
    svgUrl = URL.createObjectURL(new Blob([result.svg], { type: "image/svg+xml" }));
    els.svgview.src = svgUrl;
    els.download.href = svgUrl;
    const shapes = result.stats.shapes, anchors = result.stats.anchors;
    els.svginfo.textContent = [shapes !== undefined ? `${shapes} shapes` : "", anchors !== undefined ? `${anchors} anchor points` : "", ...result.warnings]
      .filter(Boolean).join(" · ");
    els.svg.hidden = false;
    say("Done.");
  } catch (error) {
    say(`Could not trace the picture: ${(error as Error).message}`, true);
  } finally {
    setBusy(false);
  }
}

/* --------------------------------- inputs --------------------------------- */

async function fromDataUrl(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

async function takePending(pending: Pending | undefined) {
  if (!pending || pending.id === lastPending) return;
  lastPending = pending.id;
  if (pending.error || !pending.dataUrl) {
    say(pending.error ?? "No picture was captured.", true);
    return;
  }
  await setPicture(await fromDataUrl(pending.dataUrl), "picture.png");
  if (pending.mode === "font") await runIdentify(); else await runTrace();
}
let lastPending = 0;

els.identify.addEventListener("click", () => void runIdentify());
els.trace.addEventListener("click", () => void runTrace());
els.file.addEventListener("change", () => {
  const file = els.file.files?.[0];
  if (file) void setPicture(file, file.name);
});
for (const type of ["dragenter", "dragover"]) els.drop.addEventListener(type, event => { event.preventDefault(); els.drop.classList.add("over"); });
for (const type of ["dragleave", "drop"]) els.drop.addEventListener(type, () => els.drop.classList.remove("over"));
els.drop.addEventListener("drop", event => {
  event.preventDefault();
  const file = event.dataTransfer?.files[0];
  if (file?.type.startsWith("image/")) void setPicture(file, file.name);
});
document.addEventListener("paste", event => {
  const file = [...(event.clipboardData?.files ?? [])].find(f => f.type.startsWith("image/"));
  if (file) void setPicture(file, file.name || "pasted.png");
});

chrome.storage.session.onChanged.addListener(changes => {
  const change = changes[PENDING_KEY];
  if (change?.newValue) void takePending(change.newValue as Pending);
});
void chrome.storage.session.get(PENDING_KEY).then(stored => {
  const pending = stored[PENDING_KEY] as Pending | undefined;
  // A picture left from earlier is shown but not analysed again.
  if (pending && Date.now() - pending.id < 15_000) void takePending(pending);
});

els.about.textContent = `PLATE ${chrome.runtime.getManifest().version}`;
