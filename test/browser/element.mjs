/**
 * Page element to SVG, then tracing the pictures inside it. Uses the full build,
 * so run `npm run build` first. A test copy gets host access and a hook into the
 * background script, because real menus can't be clicked in automation.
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

const copy = fs.mkdtempSync(path.join(os.tmpdir(), "plate-ext-"));
fs.cpSync(path.join(root, "dist"), copy, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
manifest.version_name = "test";
manifest.host_permissions = ["<all_urls>"]; // test copy only: real use relies on activeTab
fs.writeFileSync(path.join(copy, "manifest.json"), JSON.stringify(manifest));

const badge = fs.readFileSync(path.join(root, "test", "fixtures", "badge.png"));
const server = http.createServer((req, res) => {
  if (req.url === "/badge.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(badge); return; }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<body style="margin:0;font:20px sans-serif">
    <div id="card" style="position:absolute;left:30px;top:30px;width:320px;padding:16px;background:#f4f1e6;border:2px solid #123;border-radius:12px">
      <h1 style="margin:0 0 8px">Hello PLATE</h1>
      <img src="/badge.png" width="160" height="160" style="display:block">
      <p style="margin:8px 0 0">A card with a picture.</p>
    </div>`);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `http://localhost:${server.address().port}/`;

const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "plate-")), {
  ...(executablePath ? { executablePath } : {}),
  headless: true,
  viewport: { width: 800, height: 600 },
  args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`, "--headless=new", "--no-sandbox"],
});
const readSvg = page => page.evaluate(async () => (await fetch(document.getElementById("download").href)).text());

try {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent("serviceworker", { timeout: 20000 });
  const id = new URL(worker.url()).host;

  const panel = await context.newPage();
  const errors = [];
  panel.on("pageerror", e => errors.push(String(e)));
  await panel.goto(`chrome-extension://${id}/sidepanel.html`);

  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
  const tab = await worker.evaluate(async pattern => {
    const [t] = await chrome.tabs.query({ url: pattern });
    return { id: t.id };
  }, `${url}*`);

  // 1. Pick an element and get an SVG with real text.
  await worker.evaluate(tab => plateTest.startElementPicker(tab.id), tab);
  await page.waitForTimeout(300);
  await page.mouse.move(60, 20);
  await page.mouse.move(38, 38); // the card's own padding, so the card itself is picked
  await page.mouse.click(38, 38);
  await panel.waitForFunction(() => !document.getElementById("svg").hidden, null, { timeout: 30000 });
  let svg = await readSvg(panel);
  check(/<text[\s>]/.test(svg) && svg.includes("Hello PLATE"), "the heading stays real SVG text");
  check(/<image[\s>]/.test(svg) && svg.includes("data:image/png"), "the picture is embedded as pixels");
  check(await panel.isVisible("#tracepics"), `the "trace the picture" button appears: ${await panel.textContent("#tracepics")}`);
  check((await panel.textContent("#svginfo")).includes("<div#card>") || (await panel.textContent("#svginfo")).includes("div#card"), `result is labelled with its element (${await panel.textContent("#svginfo")})`);
  await page.waitForFunction(() => !document.querySelector("[data-dom-to-svg]"), null, { timeout: 8000 }).then(
    () => check(true, "the picker cleans up the page"), () => check(false, "the picker cleans up the page"));

  // 2. Trace the pictures inside.
  await panel.click("#tracepics");
  await panel.waitForFunction(() => document.getElementById("tracepics").hidden || document.getElementById("status").classList.contains("error"), null, { timeout: 300000 });
  const status = await panel.textContent("#status");
  svg = await readSvg(panel);
  check(!status.includes("Could not"), `tracing finished: ${status}`);
  check(!(await panel.isVisible("#tracepics")), "the trace button is gone once nothing is left to trace");
  check(!/<image[\s>]/.test(svg), "no pixel picture is left");
  check(svg.includes('data-plate="traced-picture"') && /<path[\s>]/.test(svg), "the picture was replaced by traced vector shapes");
  check(svg.includes("Hello PLATE"), "the text is untouched");
  check((await panel.textContent("#svginfo")).includes("traced"), `info line: ${await panel.textContent("#svginfo")}`);

  fs.mkdirSync(path.join(root, ".cache", "out"), { recursive: true });
  fs.writeFileSync(path.join(root, ".cache", "out", "element.svg"), svg);
  await panel.screenshot({ path: path.join(root, ".cache", "out", "element-panel.png") });
  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 3).join(" ; ") : ""}`);
} finally {
  await context.close();
  server.close();
}
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log("\nAll checks passed");
