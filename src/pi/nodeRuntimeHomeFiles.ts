import { randomUUID } from "node:crypto";
import { appendFile, chmod, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { RuntimeHomeFilesPort } from "../core/index.js";
import { ensureRuntimeHomeDirectory } from "../host/runtimeHomeLayout.js";

const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_DIRECTORY_MODE = 0o700;

const parentOf = async (runtimeHomePath: string, relativePath: string): Promise<string> =>
  ensureRuntimeHomeDirectory(runtimeHomePath, path.posix.dirname(relativePath));

/**
 * The runtime home on disk: every directory below the home private (`0700`),
 * every file `0600`, and a published directory staged under a private
 * `.partial-*` name and renamed into view only once all its files are written.
 */
export const nodeRuntimeHomeFiles = (runtimeHomePath: string): RuntimeHomeFilesPort => ({
  write: async (relativePath, text) => {
    const directory = await parentOf(runtimeHomePath, relativePath);
    await writeFile(path.join(directory, path.posix.basename(relativePath)), text, { encoding: "utf8", mode: PRIVATE_FILE_MODE });
  },
  append: async (relativePath, text) => {
    const directory = await parentOf(runtimeHomePath, relativePath);
    await appendFile(path.join(directory, path.posix.basename(relativePath)), text, { encoding: "utf8", mode: PRIVATE_FILE_MODE });
  },
  publish: async (relativePath, files) => {
    const parent = await parentOf(runtimeHomePath, relativePath);
    const name = path.posix.basename(relativePath);
    const partial = path.join(parent, `.partial-${name}-${randomUUID()}`);
    await mkdir(partial, { mode: PRIVATE_DIRECTORY_MODE });
    try {
      await Promise.all(Object.entries(files).map(([file, text]) =>
        writeFile(path.join(partial, file), text, { encoding: "utf8", mode: PRIVATE_FILE_MODE })));
      await Promise.all([
        chmod(partial, PRIVATE_DIRECTORY_MODE),
        ...Object.keys(files).map((file) => chmod(path.join(partial, file), PRIVATE_FILE_MODE))
      ]);
      await rename(partial, path.join(parent, name));
    } catch (error) {
      await rm(partial, { force: true, recursive: true });
      throw error;
    }
  },
  prune: async (relativePath, keep) => {
    const directory = path.join(runtimeHomePath, relativePath);
    const names = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    await Promise.all(names.slice(0, Math.max(0, names.length - keep))
      .map((name) => rm(path.join(directory, name), { force: true, recursive: true })));
  }
});
