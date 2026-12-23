# PLATE for the browser

A browser extension from [Digital Defiance](https://digitaldefiance.org) built on
[PLATE](https://github.com/Digital-Defiance/PLATE). It does two things, **entirely on your device**:

- **Identify the font** in any picture or part of a web page, by showing the closest matching typefaces
  (with a link to the free Google Font when there is one).
- **Trace a picture to layered SVG** with the PLATE engine, ready to open in Illustrator or Inkscape.
- **Convert a page element to SVG** (text stays text, boxes become shapes) using
  [dom-to-svg](https://github.com/Digital-Defiance/dom-to-svg), then optionally **trace the pictures inside it**
  into vector shapes with PLATE.

Nothing is uploaded. The font model, its index of known fonts and the PLATE engine (Python, run through
[Pyodide](https://pyodide.org)) are all packed inside the extension, so it also works offline.

> Status: first working version. It runs in Chrome and other Chromium browsers (version 116 or later).
> It has not been submitted to any extension store.

## Using it

- **Right-click a picture** on a page and choose *PLATE: identify the font in this image* or
  *PLATE: trace this image to SVG*.
- **Right-click the page** (or the toolbar button) and choose an *area* command, then drag a box over the lettering.
- **Right-click the page** and choose *PLATE: convert a page element to SVG…*, then hover and click the element
  (arrow keys move to the parent or child, Esc cancels). If it contains pictures, press *Trace the pictures inside*.
- Or open the side panel and drop, paste or choose a file.

## Permissions

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | To draw the selection box and read the picture on the page you clicked in, only when you ask. |
| `contextMenus` | The right-click commands. |
| `sidePanel` | Shows the results next to the page. |
| `storage` | Hands the captured picture from the background script to the side panel (session only, never saved). |

There are no website permissions and no network requests of its own. The only link it creates is the optional
"Google Fonts" link on a result, which you open yourself and which carries only the font's name.

## How it works

```
page ──(right-click or drag a box)──► background.ts ──► captures the picture (original file if the page
                                       service worker     allows it, otherwise a screenshot crop)
                                             │
                                             ▼  chrome.storage.session
                                       sidepanel.ts ──► fontid/identify.ts   ONNX model + font index
                                                   └──► engine/worker.ts     PLATE engine in Pyodide
```

- `src/page/element.ts` reuses dom-to-svg's hover-and-click picker and converter and sends the SVG to the side panel.
  dom-to-svg is a normal dependency (see `package.json`). Tracing the pictures inside an element is in `src/svg-pictures.ts`.
- `src/fontid/prep.ts` is copied unchanged from PLATE's `web/src/fontid-prep.ts`. The model was trained on exactly
  that image preparation, so keep the two in step.
- Manifest V3 forbids running code fetched at runtime, so nothing is loaded from a CDN. `npm run assets` gathers
  everything to pack, and the Pyodide worker runs under the normal extension security policy (no `unsafe-eval`).

## Build

You need Node 22, [`uv`](https://docs.astral.sh/uv/), `curl`, and a checkout of PLATE next to this repo
(or set `PLATE_DIR`).

```bash
npm ci
npm run assets      # Pyodide (from its GitHub release), the PLATE wheel, the font model. About 170 MB, cached in .cache/
npm run build       # writes the unpacked extension to dist/
npm run package     # optional: dist/ -> plate-browser.zip
```

Then open `chrome://extensions`, turn on *Developer mode*, choose *Load unpacked* and pick `dist/`.

`PYODIDE_DIST` and `PLATE_WHEEL` can point at an unpacked Pyodide release or a prebuilt wheel to skip those steps.

## Test

```bash
npm run typecheck
npm test                # unit tests
npm run test:browser    # loads dist/ in a real Chromium, identifies fonts and traces an image
node test/browser/capture.mjs   # picking a picture and dragging a box on a page
node test/browser/element.mjs   # converting a page element, then tracing the picture inside it
```

The browser tests need a Chromium that can load extensions. Set `CHROMIUM_PATH` if it is not found.

## About the font data

The font index in this version is the one PLATE publishes on its website: 9,122 styles from Google Fonts and
from fonts installed on the maintainer's computer. It contains only names and numeric descriptions of how
each typeface looks, no font files. See PLATE's
[`docs/LEGAL.md`](https://github.com/Digital-Defiance/PLATE/blob/main/docs/LEGAL.md) for what is published and why.
A match is an estimate of visual similarity, not proof of which font was used, and it grants no licence to any font.

## Known limits

- The package is large (about 170 MB) because it carries Python and its scientific libraries.
- The first trace of a session takes several seconds while the engine starts.
- A picture from another website cannot be read directly, so it is cropped from a screenshot. It is then only as sharp as it looks on screen.
- Only the part of a page that is visible can be captured.

## Licence

MIT, see [LICENSE](LICENSE). Pyodide, ONNX Runtime and the Python packages keep their own licences.

## Where to get a matched font

A match links to the family's page on Google Fonts. Index entries marked `"source": "adobe"` link to Adobe Fonts (`fonts.adobe.com/fonts/<slug>`) once an index that includes Adobe styles is bundled. The links are plain links, with no tracking.

See [PRIVACY.md](PRIVACY.md) for what the extension reads and why.
