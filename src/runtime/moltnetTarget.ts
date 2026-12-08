import type { OrganizationRuntimeMoltnet } from "./organizationRuntime.js";

type Network = OrganizationRuntimeMoltnet["networks"][number];

export type MoltnetTarget = Readonly<{
  network: Network;
  kind: "room" | "dm";
  id: string;
  /** `room:<id>` or `dm:<id>`, the one spelling receipts and the machine protocol see. */
  address: string;
}>;

const rooms = (networks: readonly Network[]): string =>
  [...new Set(networks.flatMap((network) => network.rooms))].map((room) => `room:${room}`).join(", ") || "none";

/**
 * The model names a room or a person. The network comes from the agent's own
 * bindings, which it is never told: `network` is only needed when the same
 * target exists on more than one of them.
 */
export function resolveMoltnetTarget(
  networks: readonly Network[],
  input: Readonly<{ network?: string; target: string }>
): MoltnetTarget {
  const candidates = input.network === undefined ? networks : networks.filter((entry) => entry.id === input.network);
  if (candidates.length === 0) {
    throw new Error(`Moltnet action exceeds declared scope: omit network, or use one of ${networks.map((entry) => entry.id).join(", ")}`);
  }
  const [first, second] = input.target.split(":", 2);
  const bare = second === undefined;
  const id = (bare ? first : second) ?? "";
  const kind = bare ? (candidates.some((entry) => entry.rooms.includes(id)) ? "room" : "dm") : first;
  const matches = id === "" ? [] : candidates.filter((entry) =>
    kind === "room" ? entry.rooms.includes(id) : kind === "dm" && entry.dms);
  if (matches.length === 0) {
    throw new Error(`Moltnet target is not declared: your rooms are ${rooms(candidates)}`);
  }
  if (matches.length > 1) {
    throw new Error(`Moltnet target is on more than one network: name one of ${matches.map((entry) => entry.id).join(", ")}`);
  }
  return { network: matches[0]!, kind: kind as "room" | "dm", id, address: `${kind}:${id}` };
}

/** The `network` and `target` arguments both Moltnet tools take. */
export function moltnetTargetProperties(networks: readonly Network[]) {
  return {
    network: { type: "string", description: "Leave this out unless the same target is on more than one of your networks." },
    target: {
      type: "string",
      description: `A room or a person: "room:<name>" or "dm:<agent id>". Your rooms: ${rooms(networks)}.`
    }
  } as const;
}
