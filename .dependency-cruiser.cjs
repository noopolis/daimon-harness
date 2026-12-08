/**
 * Architecture gates for Daimon. Run with `npm run check:deps`.
 *
 * - `src/core/` is the browser-safe core: no Node built-ins, no Node-only
 *   packages, no Pi, and no imports from the adapter folders.
 * - Pi packages are imported for their values only under `src/pi/`.
 * - Other folders reach core through its barrels.
 * - No circular imports anywhere, type-only ones included.
 * - Layers point down: contracts, core and host; then engines and gateway;
 *   then the pi and runtime adapters.
 *
 * Tests run in Node and may reach internals, so the core and barrel rules
 * skip `*.test.ts` files; the layer rules do too.
 */
const TEST = "\\.(test|testkit)\\.ts$";
const CORE = "^src/core/";
const ADAPTERS = "^src/(pi|runtime)/";
// Published ./runtime projections that resolve a whole organization config. They
// live under engines because engine ids may not be named outside it.
const PROJECTIONS = "^src/engines/(codex/codexSandboxProjection|grok/broker/grokBrokerProjection)\\.ts$";

/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular imports make load order fragile and block splitting the package.",
      from: {},
      to: { circular: true }
    },
    {
      name: "host-stays-low",
      severity: "error",
      comment: "src/host holds the process and file primitives every layer shares. It imports only "
        + "contracts, core and the engine data tables.",
      from: { path: "^src/host/", pathNot: TEST },
      to: { path: "^src/", pathNot: ["^src/(host|core|contracts)/", "^src/engines/(descriptors|turnUsageFields)\\.ts$"] }
    },
    {
      name: "engines-depend-downward",
      severity: "error",
      comment: "Engines and the gateway never import the pi or runtime adapters, which resolve engines. "
        + "Share through src/host, src/contracts or the engine contract files.",
      from: { path: "^src/(engines|gateway)/", pathNot: [TEST, PROJECTIONS] },
      to: { path: ADAPTERS }
    },
    {
      name: "projections-read-config-only",
      severity: "error",
      comment: "A projection may parse an organization config; it composes everything else from engines.",
      from: { path: PROJECTIONS },
      to: { path: ADAPTERS, pathNot: "^src/runtime/organizationRuntime\\.ts$" }
    },
    {
      name: "core-no-node-builtins",
      severity: "error",
      comment: "src/core must bundle for the browser: no node:* or other Node built-ins.",
      from: { path: CORE, pathNot: TEST },
      to: { dependencyTypes: ["core"] }
    },
    {
      name: "core-no-pi",
      severity: "error",
      comment: "The core contract stays independent of Pi types and values (daimon/AGENTS.md).",
      from: { path: CORE, pathNot: TEST },
      to: { path: "^@earendil-works/|node_modules/@earendil-works/" }
    },
    {
      name: "core-no-runtime-packages",
      severity: "error",
      comment: "src/core imports npm packages for types only; values come in through ports. "
        + "The Mneme root pulls in node:sqlite, the MCP SDK and ajv are Node or CSP bound.",
      from: { path: CORE, pathNot: TEST },
      to: { dependencyTypes: ["npm", "npm-dev", "npm-optional", "npm-peer", "npm-no-pkg", "npm-unknown"], dependencyTypesNot: ["type-only", "type-import"] }
    },
    {
      name: "core-no-adapters",
      severity: "error",
      comment: "src/core may not import src/pi, src/runtime, src/engines or any other adapter folder. "
        + "The one exception is the type-only engine descriptor table behind HarnessModelSpec.",
      from: { path: CORE, pathNot: TEST },
      to: {
        path: "^src/",
        pathNot: [CORE, "^src/engines/descriptors\\.ts$"]
      }
    },
    {
      name: "core-engine-descriptors-type-only",
      severity: "error",
      comment: "src/core may read the engine descriptor table as a type, never as a value.",
      from: { path: CORE, pathNot: TEST },
      to: { path: "^src/engines/descriptors\\.ts$", dependencyTypesNot: ["type-only", "type-import"] }
    },
    {
      name: "pi-browser-no-node-builtins",
      severity: "error",
      comment: "src/pi/browser is the in-page Pi session. It must not import node:*; the esbuild gate covers the bundle.",
      from: { path: "^src/pi/browser/", pathNot: TEST },
      to: { dependencyTypes: ["core"] }
    },
    {
      name: "browser-no-node-builtins",
      severity: "error",
      comment: "src/browser is the Pi-free browser harness. It must not import node:*; the esbuild gate covers the bundle.",
      from: {
        path: "^src/browser/",
        pathNot: [TEST, "^src/browser/fixtures/", "^src/browser/chromePage\\.ts$"]
      },
      to: { dependencyTypes: ["core"] }
    },
    {
      name: "pi-values-stay-in-pi",
      severity: "error",
      comment: "Pi-specific logic belongs under src/pi/; other folders may only name Pi types.",
      from: { path: "^src/", pathNot: ["^src/pi/", TEST] },
      to: { path: "^@earendil-works/|node_modules/@earendil-works/", dependencyTypesNot: ["type-only", "type-import"] }
    },
    {
      name: "core-through-barrel",
      severity: "error",
      comment: "Other folders import src/core through src/core/index.ts. The package root "
        + "barrel (src/index.ts) keeps re-exporting core/types.ts so the root API stays unchanged.",
      from: { path: "^src/", pathNot: [CORE, TEST, "^src/index\\.ts$"] },
      to: { path: CORE, pathNot: "^src/core/index\\.ts$" }
    },
    {
      name: "core-tools-through-barrel",
      severity: "error",
      comment: "Files outside src/core/tools import it through src/core/tools/index.ts.",
      from: { path: "^src/", pathNot: ["^src/core/tools/", TEST] },
      to: { path: "^src/core/tools/", pathNot: "^src/core/tools/index\\.ts$" }
    }
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^(dist|dist-test-runtime|\\.runtime|\\.tmp)/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    combinedDependencies: false,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".js", ".mjs", ".cjs", ".json", ".d.ts"]
    },
    reporterOptions: {
      text: { highlightFocused: true }
    }
  }
};
