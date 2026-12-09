import type { PiEngineHooks } from "../piHooks.js";
import { registerCliMcpServer } from "../../host/mcpRegistration.js";
import { agyChildEnvironment, agyEnvironmentVariables } from "./cliEnvironment.js";
import { renderAgyMcpAddArgs, renderAgyMcpRemoveArgs } from "./piMcpRegistration.js";
import { agyMcpSchemaDirectory, renderAgyArgs } from "./piArgs.js";
import { decodeAgyHeadlessTurn } from "./agyHeadlessResult.js";
import { createAgyTurnMeter } from "./agyTurnMeter.js";
import { createAgyOutputRetention } from "./agyOutputRetention.js";

export const AGY_MAX_TOOL_TURNS = 16;
export const agyPiHooks: PiEngineHooks = {
  environmentIntent: (options) => ({ dbusSessionBusAddress: options.engine === "agy" ? options.dbusSessionBusAddress : undefined }),
  environmentVariables: agyEnvironmentVariables,
  spawnPlan: (options, prompt, input, endpoint) => ({
    args: renderAgyArgs(options, prompt, undefined, endpoint === undefined || input.runtimeHomePath === undefined ? [] : [agyMcpSchemaDirectory(input.runtimeHomePath)])
  }),
  registerMcp: async ({ options, input, endpoint, onChild, onChildSettled, secretValues }) => {
    await options.verifyExecutable?.();
    return registerCliMcpServer({
      addArgs: renderAgyMcpAddArgs(options.commandArgs, endpoint),
      removeArgs: renderAgyMcpRemoveArgs(options.commandArgs), command: options.command ?? options.engine,
      cwd: input.cwd,
      env: agyChildEnvironment(input.runtimeHomePath, {
        ...(options.engine === "agy" && options.dbusSessionBusAddress !== undefined ? { dbusSessionBusAddress: options.dbusSessionBusAddress } : {}),
        executablePath: options.command, engineHomePath: options.engineHomePath
      }), onChild, onChildSettled, secretValues
    });
  },
  brokerTurn: () => undefined,
  childReadOptions: () => ({ retainNdjson: "agy" }),
  createOutputRetention: createAgyOutputRetention,
  decodeOutput: decodeAgyHeadlessTurn,
  createTurnMeter: createAgyTurnMeter,
  authenticationError: () => undefined,
  defaultRunOptions: () => ({ engine: "agy", maxToolTurns: AGY_MAX_TOOL_TURNS, timeoutMs: 180_000 }),
  taskClockGap: "no supported tool-only environment setting"
};
