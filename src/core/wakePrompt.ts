import type { WakeEvent } from "./types.js";

const attribution = (event: WakeEvent): string =>
  event.from === undefined ? "[no attribution supplied] (absence)" : JSON.stringify(event.from);

export const formatWakePrompt = (event: WakeEvent): string => `Wake event:
- id: ${event.id}
- kind: ${event.kind}
- from: ${attribution(event)}

${event.text}`;

const WAKE_HEADER_PATTERN = /(^|\r?\n)## Wake\r?\nid: ([^\r\n]*)(?=\r?\n|$)/u;

const formatAuthoritativeWakeIdentity = (event: WakeEvent): string => [
  "Wake identity:",
  "Use this exact wake id as the delivery id/event key when a tool asks for event_key.",
  `- id: ${event.id}`,
  `- kind: ${event.kind}`,
  `- from: ${attribution(event)}`
].join("\n");

export const preserveModelFacingWakeIdentity = (
  promptText: string,
  event: WakeEvent,
  memoryEventId: string
): string => {
  if (event.id === memoryEventId) return promptText;

  const match = WAKE_HEADER_PATTERN.exec(promptText);
  if (match === null) {
    return `${formatAuthoritativeWakeIdentity(event)}\n\n${promptText}`;
  }

  const currentId = match[2];
  if (currentId === event.id) return promptText;

  if (currentId !== memoryEventId) {
    throw new Error("memory-prepared wake prompt carried an unexpected wake id");
  }

  const idStart = match.index + match[0].length - currentId.length;
  return `${promptText.slice(0, idStart)}${event.id}${promptText.slice(idStart + currentId.length)}`;
};

export const formatDreamPrompt = (promptText: string, threadId: string): string => [
  "## Dream Mode",
  "",
  "This is a one-off memory consolidation session. Use Mneme tools to audit, summarize, promote, or retire memories with explicit evidence. Do not treat this as a normal chat reply.",
  `dream_thread: ${threadId}`,
  "",
  promptText
].join("\n");
