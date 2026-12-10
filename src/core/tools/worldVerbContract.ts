import type { JsonSchema } from "./toolSpec.js";

/**
 * The fixed world verbs: one versioned tool contract every agent gets on
 * every turn in every world. Names, argument shapes and descriptions never
 * change between turns; only the targets do, and those live in the wake
 * text, never in a schema. Daimon knows one agent and no places: a verb is
 * handed to a world port, and the world decides what it reaches.
 */
export const WORLD_VERBS_CONTRACT = "daimon.world-verbs.v1" as const;

export const WORLD_VERB_NAMES = Object.freeze(["read", "say", "go", "leave", "wait", "use", "hand", "take"] as const);
export type WorldVerbName = typeof WORLD_VERB_NAMES[number];

export const WORLD_VOLUMES = Object.freeze(["whisper", "normal", "shout"] as const);
export type WorldVolume = typeof WORLD_VOLUMES[number];

/** One verb call with its arguments, checked against the contract. */
export type WorldVerbCall =
  | { readonly verb: "read"; readonly from?: string }
  | { readonly verb: "say"; readonly text: string; readonly to?: string; readonly on?: string; readonly volume?: WorldVolume }
  | { readonly verb: "go"; readonly to: string }
  | { readonly verb: "leave" }
  | { readonly verb: "wait"; readonly for?: string }
  | { readonly verb: "use"; readonly thing: string; readonly action: string }
  | { readonly verb: "hand"; readonly item: string; readonly to: string }
  | { readonly verb: "take"; readonly item: string };

interface Argument {
  readonly name: string;
  readonly required: boolean;
  readonly description: string;
  readonly maximum: number;
  readonly values?: readonly string[];
}

interface VerbShape {
  readonly label: string;
  readonly description: string;
  readonly arguments: readonly Argument[];
}

const NAME = 256;
const TEXT = 4_096;
const arg = (name: string, required: boolean, description: string, maximum = NAME, values?: readonly string[]): Argument =>
  Object.freeze({ name, required, description, maximum, ...(values === undefined ? {} : { values }) });

export const WORLD_VERB_SHAPES: Readonly<Record<WorldVerbName, VerbShape>> = Object.freeze({
  read: {
    label: "Read",
    description: "Everything new in reach since your last read, in one digest: nearby speech, the room's chat, signs and notices here, networks you reach, messages to your phone. `from` reads further back in one source.",
    arguments: [arg("from", false, "One source to read further back in, as the wake names it.")]
  },
  say: {
    label: "Say",
    description: "Speak, aloud where you stand by default. `to` is an @name. `on` writes instead: a network you reach, or phone for a message to `to`. `volume` is whisper, normal or shout.",
    arguments: [
      arg("text", true, "What you say.", TEXT),
      arg("to", false, "An @name to address."),
      arg("on", false, "A network you reach, or phone."),
      arg("volume", false, "whisper, normal or shout.", NAME, WORLD_VOLUMES)
    ]
  },
  go: {
    label: "Go",
    description: "Walk or ride to a place in the city, move to a spot in the room, or step into something right here, such as the bus at its stop.",
    arguments: [arg("to", true, "A place, spot or thing the wake lists.")]
  },
  leave: {
    label: "Leave",
    description: "Step out of the place you are inside: off the bus at this stop, out of the cafe to the street.",
    arguments: []
  },
  wait: {
    label: "Wait",
    description: "Stay put, optionally until something happens: a line, your @name, a time. You are woken when it does.",
    arguments: [arg("for", false, "What to wait for.")]
  },
  use: {
    label: "Use",
    description: "Do one of a thing's listed actions: make a flat white at the machine, sit at a table, buy a ticket, drink the coffee you hold.",
    arguments: [arg("thing", true, "A thing the wake lists, or one you hold."), arg("action", true, "One of that thing's actions.")]
  },
  hand: {
    label: "Hand",
    description: "Hold out an item or money to someone next to you. The item moves when they take it.",
    arguments: [arg("item", true, "An item or money you hold."), arg("to", true, "The @name of someone next to you.")]
  },
  take: {
    label: "Take",
    description: "Take what someone holds out to you, or an item left on the spot or thing you stand at.",
    arguments: [arg("item", true, "The item to take.")]
  }
});

const schemaOf = (shape: VerbShape): JsonSchema => Object.freeze({
  type: "object",
  properties: Object.fromEntries(shape.arguments.map((entry) => [entry.name, entry.values === undefined
    ? { type: "string", minLength: 1, maxLength: entry.maximum, description: entry.description }
    : { type: "string", enum: [...entry.values], description: entry.description }])),
  ...(shape.arguments.some((entry) => entry.required)
    ? { required: shape.arguments.filter((entry) => entry.required).map((entry) => entry.name) }
    : {}),
  additionalProperties: false
});

/** The verbs' parameters as plain JSON Schema, identical on every turn. */
export const WORLD_VERB_SCHEMAS: Readonly<Record<WorldVerbName, JsonSchema>> = Object.freeze(Object.fromEntries(
  WORLD_VERB_NAMES.map((verb) => [verb, schemaOf(WORLD_VERB_SHAPES[verb])])
) as Record<WorldVerbName, JsonSchema>);

export const isWorldVerbName = (value: unknown): value is WorldVerbName =>
  typeof value === "string" && (WORLD_VERB_NAMES as readonly string[]).includes(value);

const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object"
  && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

/**
 * Checks one call against the contract: only declared arguments, every
 * required one present, trimmed non-empty text within its bound, a volume
 * from its list, and a phone message addressed to someone. Undefined when
 * the call breaks the contract.
 */
export const parseWorldVerbCall = (verb: unknown, params: unknown): WorldVerbCall | undefined => {
  if (!isWorldVerbName(verb) || !plain(params)) return undefined;
  const shape = WORLD_VERB_SHAPES[verb];
  const call: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const entry = shape.arguments.find((candidate) => candidate.name === key);
    if (entry === undefined || typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > entry.maximum) return undefined;
    if (entry.values !== undefined && !entry.values.includes(trimmed)) return undefined;
    call[key] = trimmed;
  }
  if (shape.arguments.some((entry) => entry.required && call[entry.name] === undefined)) return undefined;
  if (verb === "say" && call.on === "phone" && call.to === undefined) return undefined;
  return Object.freeze({ verb, ...call }) as WorldVerbCall;
};

/** `@name` and `name` address the same someone; worlds get the bare name. */
export const worldVerbAddressee = (value: string): string => value.startsWith("@") ? value.slice(1) : value;
