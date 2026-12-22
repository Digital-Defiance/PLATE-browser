declare module "dom-to-svg/src/content.js" {
  export function toggleInspect(options?: {
    onConvert?: (svg: string, element: Element) => void | Promise<void>;
    label?: string;
  }): void;
}
