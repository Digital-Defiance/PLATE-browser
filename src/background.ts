/**
 * Service worker: menus, screenshot capture and handing the picture to the side panel.
 *
 * The extension asks for no website permissions. It acts only on the tab the person
 * clicked in (`activeTab`), and the picture never leaves the device.
 */
import { PENDING_KEY, type Mode, type Pending, type RegionMessage } from "./shared.js";

const MENUS: Array<{ id: string; title: string; contexts: [`${chrome.contextMenus.ContextType}`, ...`${chrome.contextMenus.ContextType}`[]] }> = [
  { id: "font-region", title: "PLATE: identify a font in this page…", contexts: ["page", "action"] },
  { id: "font-image", title: "PLATE: identify the font in this image", contexts: ["image"] },
  { id: "trace-region", title: "PLATE: trace part of this page to SVG…", contexts: ["page", "action"] },
  { id: "trace-image", title: "PLATE: trace this image to SVG", contexts: ["image"] },
  { id: "element-page", title: "PLATE: convert a page element to SVG…", contexts: ["page", "frame", "selection", "link", "editable", "image", "action"] },
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const menu of MENUS) chrome.contextMenus.create(menu);
  });
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});

chrome.action.onClicked.addListener(tab => {
  if (tab.id !== undefined) void chrome.sidePanel.open({ tabId: tab.id });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const tabId = tab?.id;
  if (tabId === undefined || tab?.windowId === undefined) return;
  // The panel must be opened straight from the click, before any await.
  void chrome.sidePanel.open({ tabId });
  if (info.menuItemId === "element-page") { void startElementPicker(tabId); return; }
  const [kind, target] = String(info.menuItemId).split("-") as [Mode, string];
  if (target === "image" && info.srcUrl) void captureImage(tabId, tab.windowId, kind, info.srcUrl);
  else void startSelection(tabId, kind);
});

async function startSelection(tabId: number, mode: Mode) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["select.js"] });
  await chrome.tabs.sendMessage(tabId, { type: "plate:select", mode });
}

/** The hover-and-click picker from dom-to-svg. A second click on the menu cancels it. */
async function startElementPicker(tabId: number) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["element.js"] });
}

chrome.runtime.onMessage.addListener((message: RegionMessage, sender) => {
  if (message?.type !== "plate:region" || !sender.tab?.id || sender.tab.windowId === undefined) return;
  void captureRegion(sender.tab.windowId, message.mode, message.rect, message.dpr);
});

/** Largest picture we keep as the original file. Bigger ones are cropped from a screenshot instead. */
const MAX_ORIGINAL_BYTES = 6_000_000;

interface Found { rect: Rect; dataUrl: string | null }
type Rect = { x: number; y: number; width: number; height: number };

async function captureImage(tabId: number, windowId: number, mode: Mode, srcUrl: string) {
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [srcUrl, MAX_ORIGINAL_BYTES],
    // Runs inside the page, so it cannot use anything defined outside it.
    func: (url: string, maxBytes: number): (Found & { dpr: number }) | null => {
      const images = [...document.images].filter(img => img.currentSrc === url || img.src === url);
      const visible = (img: HTMLImageElement) => {
        const r = img.getBoundingClientRect();
        const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
        const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
        return Math.max(0, w) * Math.max(0, h);
      };
      images.sort((a, b) => visible(b) - visible(a));
      const img = images[0];
      if (!img) return null;
      const box = img.getBoundingClientRect();
      const rect = {
        x: Math.max(0, box.left), y: Math.max(0, box.top),
        width: Math.min(box.right, innerWidth) - Math.max(0, box.left),
        height: Math.min(box.bottom, innerHeight) - Math.max(0, box.top),
      };
      let dataUrl: string | null = null;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
        canvas.getContext("2d")!.drawImage(img, 0, 0);
        const url2 = canvas.toDataURL("image/png"); // throws for pictures from other sites
        dataUrl = url2.length < maxBytes * 1.37 ? url2 : null;
      } catch { dataUrl = null; }
      return { rect, dataUrl, dpr: devicePixelRatio };
    },
  });
  const found = injected?.result;
  if (found?.dataUrl) return publish({ id: Date.now(), mode, dataUrl: found.dataUrl, source: "image" });
  if (found && found.rect.width > 4 && found.rect.height > 4) {
    return captureRegion(windowId, mode, found.rect, found.dpr);
  }
  await publish({ id: Date.now(), mode, dataUrl: null, source: "image", error: "Could not find that picture on the page. Try selecting an area instead." });
}

async function captureRegion(windowId: number, mode: Mode, rect: Rect, dpr: number) {
  try {
    const shot = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
    const bitmap = await createImageBitmap(await (await fetch(shot)).blob());
    const x = Math.max(0, Math.round(rect.x * dpr)), y = Math.max(0, Math.round(rect.y * dpr));
    const width = Math.min(bitmap.width - x, Math.round(rect.width * dpr));
    const height = Math.min(bitmap.height - y, Math.round(rect.height * dpr));
    if (width < 4 || height < 4) throw new Error("That area is too small.");
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    await publish({ id: Date.now(), mode, dataUrl: await toDataUrl(blob), source: "region" });
  } catch (error) {
    await publish({ id: Date.now(), mode, dataUrl: null, source: "region", error: String((error as Error)?.message ?? error) });
  }
}

async function toDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(binary)}`;
}

async function publish(pending: Pending) {
  await chrome.storage.session.set({ [PENDING_KEY]: pending });
}

// Lets the browser test call the capture code, which no real menu click can reach in automation.
if (chrome.runtime.getManifest().version_name === "test") {
  Object.assign(globalThis, { plateTest: { captureImage, startSelection, startElementPicker } });
}
