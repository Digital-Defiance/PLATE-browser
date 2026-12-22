export type Mode = "font" | "trace";
export const PENDING_KEY = "plate:pending";

/** A picture waiting in the side panel. */
export interface Pending {
  id: number;
  mode: Mode;
  dataUrl: string | null;
  source: "image" | "region";
  error?: string;
}

export interface RegionMessage {
  type: "plate:region";
  mode: Mode;
  rect: { x: number; y: number; width: number; height: number };
  dpr: number;
}
