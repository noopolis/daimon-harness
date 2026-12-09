export type RuntimeDirectoryEntry = Readonly<{ uid: number; gid: number; mode: number }>;
export type RuntimeDirectoryIdentity = Readonly<{ uid: number; gid: number; firstWorkerUid?: number }>;

/** What one engine requires of an agent's runtime home. */
export type EngineRuntimeHome = Readonly<{
  runtimeHomeShape: "private" | "worker-traversable";
  assertRuntimeHomeDirectory?(entry: RuntimeDirectoryEntry, label: string, runtime: RuntimeDirectoryIdentity): void;
}>;

export const privateRuntimeHome = { runtimeHomeShape: "private" } as const satisfies EngineRuntimeHome;
