# Privacy

PLATE runs entirely on your device. It has no server, no account, no analytics and no tracking.

**What it does with your data**
- When you pick a picture, drag an area or choose a page element, PLATE reads only that picture, area or element, on the tab you used it on. It reads the page only when you start a command (the `activeTab` permission), and it has no standing access to any site.
- The picture is processed in the extension on your device, by the font model and the tracing engine bundled inside it. Nothing is sent anywhere.
- The picture you chose is held briefly in the browser's session storage so the side panel can show it. It is cleared when you close the browser.
- SVG files are saved only when you press Download or Copy.

**What it never does**
- It makes no network requests of its own. All code, models and data ship inside the extension and nothing is downloaded or run from a remote server.
- It doesn't read your browsing history, cookies, passwords or form contents.
- The only links it shows are plain links to Google Fonts or Adobe Fonts pages, which open in a new tab if you click them.

**Permissions and why**
- `activeTab`: read the picture or area you picked on the current tab.
- `scripting`: show the selection box and the element picker on that tab.
- `contextMenus`: the right-click commands.
- `sidePanel`: where results appear.
- `storage`: hand the chosen picture from the page to the side panel.

The source code is in this repository, so you can check all of this. Questions: info@digitaldefiance.org
