/**
 * The wake is the only part of a world prompt that changes. Its headings are
 * part of the verb contract (`WORLD_VERBS_CONTRACT`): fixed, in this order,
 * printing "none" when empty, so every turn has the same shape. The world
 * builds the values; Daimon fixes the frame.
 */
export const WORLD_WAKE_HEADINGS = Object.freeze(["Rules", "People", "Things", "Holding", "Reach", "New", "Exits"] as const);
export type WorldWakeHeading = typeof WORLD_WAKE_HEADINGS[number];

export const WORLD_WAKE_NONE = "none" as const;
export const WORLD_WAKE_QUESTION = "What do you do?" as const;

export interface WorldWake {
  /** Clock and day, such as "16:05 Thursday". */
  readonly time: string;
  /** Where the agent stands, such as "You are in Brewed Awakening (cafe), at the counter." */
  readonly where: string;
  /** House rules texts, joined in bundle order. */
  readonly rules?: readonly string[];
  readonly people?: readonly string[];
  readonly things?: readonly string[];
  readonly holding?: readonly string[];
  /** Networks reached, such as "Internet (phone)". */
  readonly reach?: readonly string[];
  /** Counts of what is new, plus any line that named the agent. */
  readonly news?: readonly string[];
  readonly exits?: readonly string[];
}

const clean = (values: readonly string[] | undefined): string[] =>
  (values ?? []).map((value) => value.replace(/\s+/gu, " ").trim()).filter((value) => value.length > 0);
const sentence = (value: string): string => /[.!?"]$/u.test(value) ? value : `${value}.`;
const list = (values: readonly string[] | undefined): string => {
  const items = clean(values);
  return items.length === 0 ? WORLD_WAKE_NONE : sentence(items.join(", "));
};
const texts = (values: readonly string[] | undefined): string => {
  const items = clean(values);
  return items.length === 0 ? WORLD_WAKE_NONE : items.map(sentence).join(" ");
};

/** Prints a wake in the contract's fixed shape. */
export const formatWorldWake = (wake: WorldWake): string => {
  const values: Record<WorldWakeHeading, string> = {
    Rules: texts(wake.rules),
    People: list(wake.people),
    Things: list(wake.things),
    Holding: list(wake.holding),
    Reach: list(wake.reach),
    New: texts(wake.news),
    Exits: list(wake.exits)
  };
  const opening = `${sentence(wake.time.trim())} ${sentence(wake.where.replace(/\s+/gu, " ").trim())}`;
  return [opening, ...WORLD_WAKE_HEADINGS.map((heading) => `${heading}: ${values[heading]}`), WORLD_WAKE_QUESTION].join("\n");
};

export interface ParsedWorldWake {
  readonly opening: string;
  readonly headings: Readonly<Record<WorldWakeHeading, string>>;
}

/**
 * Reads a wake back and checks its shape: one opening line, every heading
 * once in order with a value, and the closing question. Undefined when any
 * part is missing, so a world can test that its wake keeps the contract.
 */
export const parseWorldWake = (text: string): ParsedWorldWake | undefined => {
  const lines = text.split("\n");
  if (lines.length !== WORLD_WAKE_HEADINGS.length + 2 || lines.at(-1) !== WORLD_WAKE_QUESTION) return undefined;
  const opening = lines[0]!.trim();
  if (opening.length === 0) return undefined;
  const headings: Partial<Record<WorldWakeHeading, string>> = {};
  for (const [index, heading] of WORLD_WAKE_HEADINGS.entries()) {
    const line = lines[index + 1]!;
    const prefix = `${heading}: `;
    if (!line.startsWith(prefix) || line.slice(prefix.length).trim().length === 0) return undefined;
    headings[heading] = line.slice(prefix.length);
  }
  return Object.freeze({ opening, headings: Object.freeze(headings as Record<WorldWakeHeading, string>) });
};
