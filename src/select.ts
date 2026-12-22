/** Content script: lets the person drag a box over the page. Injected only when they ask. */
import type { Mode, RegionMessage } from "./shared.js";

const flag = "__plateSelecting";
const w = window as unknown as Record<string, unknown>;

if (!w[flag]) {
  w[flag] = true;
  chrome.runtime.onMessage.addListener((message: { type?: string; mode?: Mode }) => {
    if (message?.type === "plate:select" && message.mode) begin(message.mode);
  });
}

function begin(mode: Mode) {
  const overlay = document.createElement("div");
  Object.assign(overlay.style, {
    position: "fixed", inset: "0", zIndex: "2147483647", cursor: "crosshair",
    background: "rgba(20,20,30,.25)", userSelect: "none",
  });
  const box = document.createElement("div");
  Object.assign(box.style, { position: "fixed", border: "2px solid #4f8cff", background: "rgba(79,140,255,.15)", display: "none" });
  const hint = document.createElement("div");
  hint.textContent = mode === "font" ? "Drag a box around the lettering. Esc to cancel." : "Drag a box around the picture. Esc to cancel.";
  Object.assign(hint.style, {
    position: "fixed", top: "12px", left: "50%", transform: "translateX(-50%)", font: "14px system-ui, sans-serif",
    background: "#111", color: "#fff", padding: "6px 12px", borderRadius: "6px",
  });
  overlay.append(box, hint);
  document.documentElement.append(overlay);

  let start: { x: number; y: number } | null = null;
  const rectOf = (x: number, y: number) => ({
    x: Math.min(start!.x, x), y: Math.min(start!.y, y), width: Math.abs(x - start!.x), height: Math.abs(y - start!.y),
  });
  const finish = () => { overlay.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); finish(); } };
  document.addEventListener("keydown", onKey, true);

  overlay.addEventListener("mousedown", event => { start = { x: event.clientX, y: event.clientY }; event.preventDefault(); });
  overlay.addEventListener("mousemove", event => {
    if (!start) return;
    const r = rectOf(event.clientX, event.clientY);
    Object.assign(box.style, { display: "block", left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
  });
  overlay.addEventListener("mouseup", event => {
    if (!start) return;
    const rect = rectOf(event.clientX, event.clientY);
    finish();
    if (rect.width < 4 || rect.height < 4) return;
    // Let the page repaint without the overlay before the screenshot is taken.
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
      const message: RegionMessage = { type: "plate:region", mode, rect, dpr: window.devicePixelRatio };
      void chrome.runtime.sendMessage(message);
    }, 60)));
  });
}
