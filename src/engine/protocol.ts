/** Messages between the side panel and the worker that runs the PLATE engine. */

export type Preset = "logo" | "smooth" | "illustration" | "lineart" | "compact";

export interface EngineConfig {
  preset?: Preset;
  removeBackground?: boolean;
}

export type EngineIn =
  | { type: "init"; baseUrl: string }
  | { type: "convert"; id: number; bytes: Uint8Array; filename: string; config: EngineConfig };

export interface EngineResult {
  svg: string;
  stats: Record<string, number>;
  warnings: string[];
}

export type EngineOut =
  | { type: "status"; note: string }
  | { type: "result"; id: number; result: EngineResult }
  | { type: "error"; id?: number; message: string };
