export const WORLD_TOOL_NAMES = Object.freeze([
  "world_claim",
  "world_status",
  "world_capabilities",
  "world_observe",
  "world_affordances",
  "world_act",
  "world_ledger"
] as const);

export type WorldToolName = typeof WORLD_TOOL_NAMES[number];
export interface WorldBinding {
  readonly url: string;
  readonly tokenEnv: string;
}
export type WorldFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
