import path from "node:path";

import { readTaskClock } from "./taskClock.js";

export type CliChildEnvironmentIntent = Readonly<{
  dbusSessionBusAddress?: string;
  executablePath?: string;
  engineHomePath?: string;
  wakeId?: string;
}>;

export const DAIMON_WAKE_ID_ENV = "DAIMON_WAKE_ID" as const;

/**
 * The positive child environment every agent CLI gets; it never inherits host
 * secrets. The caller supplies its engine's own variables.
 */
export const buildCliChildEnvironment = <Intent extends CliChildEnvironmentIntent>(
  runtimeHomePath: string | undefined, intent: Intent, engineVariables?: (intent: Intent) => NodeJS.ProcessEnv
): NodeJS.ProcessEnv => {
  readTaskClock(); // Validate the contract, but provider CLIs always run on real time.
  if (runtimeHomePath === undefined) {
    // This legacy branch is only used by the standalone Pi helpers, which do
    // not claim production organization-runtime isolation.
    return { PATH: process.env.PATH, LANG: process.env.LANG ?? "C", LC_ALL: process.env.LC_ALL ?? "C", TZ: process.env.TZ ?? "UTC" };
  }
  const engineEnvironment = engineVariables?.(intent) ?? {};
  return {
    // The executable is pinned absolutely. PATH remains only for a trusted
    // interpreter in a local shebang (and never selects the engine itself).
    PATH: intent.executablePath === undefined ? process.env.PATH : `${path.dirname(intent.executablePath)}${path.delimiter}${path.dirname(process.execPath)}`,
    LANG: process.env.LANG ?? "C",
    LC_ALL: process.env.LC_ALL ?? "C",
    TZ: process.env.TZ ?? "UTC",
    HOME: runtimeHomePath,
    XDG_CONFIG_HOME: `${runtimeHomePath}/.config`,
    XDG_DATA_HOME: `${runtimeHomePath}/.local/share`,
    XDG_STATE_HOME: `${runtimeHomePath}/.local/state`,
    XDG_CACHE_HOME: `${runtimeHomePath}/.cache`,
    TMPDIR: `${runtimeHomePath}/.tmp`,
    ...engineEnvironment,
    ...(intent.wakeId === undefined ? {} : { [DAIMON_WAKE_ID_ENV]: intent.wakeId })
  };
};
