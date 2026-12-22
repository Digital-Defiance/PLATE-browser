/**
 * Loads the built extension in a real Chromium and drives the side panel.
 * Needs `npm run assets && npm run build` first. Set CHROMIUM_PATH to override the browser.
 */
import { chromium } from "playwright";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = path.join(root, "dist");
const fixture = name => path.join(root, "test", "fixtures", name);
const executablePath = process.env.CHROMIUM_PATH
  || ["/opt/pw-browsers/chromium-1243/chrome-linux64/chrome"].find(p => fs.existsSync(p));

const failures = [];
const check = (ok, message) => { console.log(`${ok ? "PASS" : "FAIL"}  ${message}`); if (!ok) failures.push(message); };

const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "plate-")), {
  ...(executablePath ? { executablePath } : {}),
  channel: executablePath ? undefined : "chromium",
  headless: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--headless=new", "--no-sandbox"],
});
try {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent("serviceworker", { timeout: 20000 });
  const id = new URL(worker.url()).host;
  check(/^[a-p]{32}$/.test(id), `extension loaded (${id})`);

  const page = await context.newPage();
  const errors = [];
  const outside = [];
  context.on("request", r => { if (!/^(chrome-extension|blob|data):/.test(r.url())) outside.push(r.url()); });
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`chrome-extension://${id}/sidepanel.html`);

  // --- font identification ---
  for (const [file, expected] of [["dejavu-serif.png", "DejaVu Serif"], ["inter-regular.png", "Inter"]]) {
    await page.setInputFiles("#file", fixture(file));
    await page.click("#identify");
    await page.waitForFunction(() => !document.getElementById("fonts").hidden || document.getElementById("status").classList.contains("error"), null, { timeout: 120000 });
    const status = await page.textContent("#status");
    const hits = await page.$$eval("#hits li", items => items.map(li => li.textContent));
    console.log(`  ${file}: ${hits.slice(0, 5).join(" | ")}`);
    const rank = hits.findIndex(h => h.startsWith(expected));
    check(rank >= 0 && rank < 5, `${file}: "${expected}" in the top 5 (rank ${rank + 1}) [${status}]`);
  }

  // --- SVG tracing ---
  await page.setInputFiles("#file", fixture("badge.png"));
  await page.click("#trace");
  await page.waitForFunction(() => !document.getElementById("svg").hidden || document.getElementById("status").classList.contains("error"), null, { timeout: 300000 });
  const traceStatus = await page.textContent("#status");
  const traced = await page.$eval("#svg", el => !el.hidden);
  check(traced, `badge.png traced to SVG [${traceStatus}] ${await page.textContent("#svginfo")}`);
  if (traced) {
    const href = await page.$eval("#download", a => a.href);
    const svg = await page.evaluate(async url => (await fetch(url)).text(), href);
    check(svg.startsWith("<?xml") || svg.includes("<svg"), `SVG text returned (${svg.length} bytes)`);
    fs.mkdirSync(path.join(root, ".cache", "out"), { recursive: true });
    fs.writeFileSync(path.join(root, ".cache", "out", "badge.svg"), svg);
  }
  await page.screenshot({ path: path.join(root, ".cache", "out", "sidepanel.png") });
  check(outside.length === 0, `no network requests${outside.length ? ": " + outside.slice(0, 3).join(" ; ") : ""}`);
  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 3).join(" ; ") : ""}`);
} finally {
  await context.close();
}
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log("\nAll checks passed");
