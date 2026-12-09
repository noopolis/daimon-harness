import type { AttentionConfig } from "../../contracts/attentionContract.js";

export function parseAttention(value: unknown): AttentionConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("attention must be an object");
  const result = value as Record<string, unknown>;
  const bounds = { maxBatchMessages: [1, 32], maxBatchBytes: [1024, 12000], maxExecutions: [1, Number.MAX_SAFE_INTEGER], maxTokens: [1, Number.MAX_SAFE_INTEGER] } as const;
  for (const [key, value] of Object.entries(result)) {
    const bound = bounds[key as keyof typeof bounds];
    if (!Object.hasOwn(bounds, key) || !bound || typeof value !== "number" || !Number.isSafeInteger(value) || value < bound[0] || value > bound[1]) throw new TypeError(`attention.${key} is outside its bound`);
  }
  return { ...result } as AttentionConfig;
}
