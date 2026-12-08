import { serveDaimonWorker, type DaimonWorkerScope } from "../../browser/index.js";
import { createPiBrowserMind } from "./piBrowserMind.js";

/** Dedicated worker entry, `@noopolis/daimon/browser/worker`: one Pi agent per worker. */
serveDaimonWorker(globalThis as unknown as DaimonWorkerScope, { mindFor: (selection) => createPiBrowserMind(selection) });
