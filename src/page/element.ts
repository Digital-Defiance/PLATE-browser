/**
 * Injected into a page when the person chooses "convert a page element to SVG".
 *
 * The hover-and-click picker and the converter come from dom-to-svg. Here the result is
 * sent to the PLATE side panel instead of being downloaded.
 */
import { toggleInspect } from "dom-to-svg/src/content.js";
import type { ElementSvgMessage } from "../shared.js";

toggleInspect({
  label: "PLATE",
  onConvert: async (svg, element) => {
    const message: ElementSvgMessage = {
      type: "plate:element-svg",
      svg,
      tag: element.tagName.toLowerCase(),
      id: element.id || "",
    };
    await chrome.runtime.sendMessage(message);
  },
});
