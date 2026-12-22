/**
 * Tests the page side of the extension: picking a picture and dragging a box.
 * The real menus can't be clicked in automation, so a test copy of the build
 * gets host access to localhost and a hook into the background script.
 */
import { chromium } from "playwright";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.CHROMIUM_PATH
  || ["/opt/pw-browsers/chromium-1243/chrome-linux64/chrome"].find(p => fs.existsSync(p));

const failures = [];
const check = (ok, message) => { console.log(`${ok ? "PASS" : "FAIL"}  ${message}`); if (!ok) failures.push(message); };

// A test copy of the extension without the large model and runtime files.
const copy = fs.mkdtempSync(path.join(os.tmpdir(), "plate-ext-"));
for (const name of ["background.js", "select.js", "sidepanel.html", "sidepanel.js", "sidepanel.css", "icons"]) {
  fs.cpSync(path.join(root, "dist", name), path.join(copy, name), { recursive: true });
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
manifest.version_name = "test";
manifest.host_permissions = ["<all_urls>"]; // test copy only: real use relies on activeTab
fs.writeFileSync(path.join(copy, "manifest.json"), JSON.stringify(manifest));

const picture = fs.readFileSync(path.join(root, "test", "fixtures", "dejavu-serif.png")); // 900 x 150
const servers = [];
const listen = handler => new Promise(resolve => {
  const server = http.createServer(handler).listen(0, "127.0.0.1", () => { servers.push(server); resolve(server.address().port); });
});
const otherPort = await listen((req, res) => { res.writeHead(200, { "content-type": "image/png" }); res.end(picture); });
const pagePort = await listen((req, res) => {
  if (req.url === "/same.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(picture); return; }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<body style="margin:0;background:#fff">
    <img id="same" src="/same.png" style="position:absolute;left:40px;top:30px;width:450px">
    <img id="cross" src="http://localhost:${otherPort}/cross.png" style="position:absolute;left:40px;top:200px;width:450px">`);
});

const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "plate-")), {
  ...(executablePath ? { executablePath } : {}),
  headless: true,
  viewport: { width: 800, height: 500 },
  args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`, "--headless=new", "--no-sandbox"],
});

const dims = async (page, dataUrl) => page.evaluate(async url => {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  return { width: bitmap.width, height: bitmap.height };
}, dataUrl);

try {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent("serviceworker", { timeout: 20000 });
  const page = await context.newPage();
  await page.goto(`http://localhost:${pagePort}/`);
  await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
  await page.bringToFront();
  const dpr = await page.evaluate(() => devicePixelRatio);

  const pending = async previousId => {
    for (let i = 0; i < 60; i++) {
      const value = await worker.evaluate(() => chrome.storage.session.get("plate:pending"));
      const p = value["plate:pending"];
      if (p && p.id !== previousId) return p;
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error("nothing was captured");
  };
  const tab = await worker.evaluate(async url => {
    const [t] = await chrome.tabs.query({ url });
    return { id: t.id, windowId: t.windowId };
  }, `http://localhost:${pagePort}/*`);

  // 1. A picture from the same site is kept at its original size.
  let before = 0;
  await worker.evaluate(({ tab, url }) => plateTest.captureImage(tab.id, tab.windowId, "font", url), { tab, url: `http://localhost:${pagePort}/same.png` });
  let got = await pending(before);
  let size = got.dataUrl ? await dims(page, got.dataUrl) : null;
  check(got.source === "image" && size?.width === 900 && size?.height === 150, `same-site picture kept at original size (${JSON.stringify(size)}, ${got.error ?? "ok"})`);
  before = got.id;

  // 2. A picture from another site can't be read, so it is cropped from a screenshot.
  await worker.evaluate(({ tab, url }) => plateTest.captureImage(tab.id, tab.windowId, "trace", url), { tab, url: `http://localhost:${otherPort}/cross.png` });
  got = await pending(before);
  size = got.dataUrl ? await dims(page, got.dataUrl) : null;
  const expected = { width: Math.round(450 * dpr), height: Math.round(75 * dpr) };
  check(got.mode === "trace" && size && Math.abs(size.width - expected.width) <= 2 && Math.abs(size.height - expected.height) <= 2,
    `cross-site picture cropped from the page (${JSON.stringify(size)}, expected about ${JSON.stringify(expected)}, ${got.error ?? "ok"})`);
  before = got.id;

  // 3. Dragging a box captures exactly that area.
  await worker.evaluate(tab => plateTest.startSelection(tab.id, "font"), tab);
  await page.waitForTimeout(300);
  check(await page.evaluate(() => !!document.querySelector("div[style*='crosshair']")), "selection overlay appears");
  await page.mouse.move(100, 60);
  await page.mouse.down();
  await page.mouse.move(300, 140, { steps: 5 });
  await page.mouse.up();
  got = await pending(before);
  size = got.dataUrl ? await dims(page, got.dataUrl) : null;
  check(got.source === "region" && size && Math.abs(size.width - 200 * dpr) <= 2 && Math.abs(size.height - 80 * dpr) <= 2,
    `dragged box captured (${JSON.stringify(size)}, expected ${200 * dpr}x${80 * dpr}, ${got.error ?? "ok"})`);
  check(await page.evaluate(() => !document.querySelector("div[style*='crosshair']")), "overlay removed afterwards");
  if (got.dataUrl) {
    fs.mkdirSync(path.join(root, ".cache", "out"), { recursive: true });
    fs.writeFileSync(path.join(root, ".cache", "out", "region.png"), Buffer.from(got.dataUrl.split(",")[1], "base64"));
  }

  // 4. Escape cancels.
  await worker.evaluate(tab => plateTest.startSelection(tab.id, "font"), tab);
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  check(await page.evaluate(() => !document.querySelector("div[style*='crosshair']")), "Escape cancels the selection");
} finally {
  await context.close();
  servers.forEach(s => s.close());
}
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log("\nAll checks passed");
