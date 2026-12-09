import type {
  MemoryPrepareTurnResult,
  MemoryRuntime,
  MemoryWakeMode,
  readMemoryContext
} from "@noopolis/mneme";

import type { WakeEvent } from "./types.js";

/** Turn-local world binding, handed to the artifact sink with each wake. */
export interface WorldTurnContext {
  readonly decisionToken?: string;
  readonly requestId: string;
  readonly runId?: string;
  readonly tick?: number;
  readonly wakeId: string;
}

/** Synchronous SHA-256 as lowercase hex over UTF-8 text. */
export interface HashPort {
  sha256Hex(text: string): string;
}

/** Random bytes as lowercase hex. */
export interface EntropyPort {
  randomHex(bytes: number): string;
}

export interface TurnPromptOptions {
  expandPromptTemplates?: boolean;
}

/** One model session. Node: Pi `AgentSession`; browser: a Pi agent-core session. */
export interface SessionPort<TEvent = unknown> {
  subscribe(listener: (event: TEvent) => void): () => void;
  prompt(text: string, options?: TurnPromptOptions): Promise<void>;
  /** Optional per-turn context for isolated CLI child environments. */
  bindWake?(event?: WakeEvent): void;
  /** Kept synchronous for existing Pi session implementations. */
  dispose(): void;
  /** Optional additive hook for sessions that must asynchronously quiesce children. */
  disposeAsync?(): Promise<void>;
}

/** Reads the reply text and tool summaries out of a session's event stream. */
export interface TurnEventReader<TEvent> {
  replyText(event: TEvent): string | undefined;
  toolEvent(event: TEvent): TurnToolEvent | undefined;
}

export interface TurnToolEvent {
  contentCount?: number;
  decision?: string;
  durationMs?: number;
  error?: string;
  kind: "memory" | "session";
  name: string;
  redactionCount?: number;
  status?: string;
  type?: string;
}

export interface TurnMemoryPrepareTrace {
  durationMs?: number;
  prepared?: MemoryPrepareTurnResult;
  status: "completed" | "failed";
}

export interface TurnSessionSummary {
  disposeAfterWake: boolean;
  mode: MemoryWakeMode;
  threadId: string;
}

export interface TurnInputStamp {
  agentId: string;
  event: WakeEvent;
  prepared?: MemoryPrepareTurnResult;
  promptText: string;
  runtimeHomePath: string;
  runId?: string;
}

export interface TurnOutputStamp {
  agentId: string;
  causeEventId: string;
  outputText: string;
  runtimeHomePath: string;
  turnId: string;
  runId?: string;
}

export interface TurnTraceInput<TModel> {
  agentId: string;
  enginePromptMs?: number;
  error?: { message: string; stage: string };
  event: WakeEvent;
  memoryEnabled: boolean;
  memoryPrepare?: TurnMemoryPrepareTrace;
  model: TModel;
  outputText: string;
  promptText: string;
  runtimeHomePath: string;
  session?: TurnSessionSummary;
  startedAt: Date;
  status: "completed" | "failed";
  tools: TurnToolEvent[];
  totalMs: number;
  worldContextBound?: boolean;
}

/** Causal stamps and turn traces. Node: JSONL ledgers under the runtime home. */
export interface TurnRecorderPort<TModel> {
  stampTurnInputSubmitted(input: TurnInputStamp): Promise<{ readonly event_id: string }>;
  stampTurnOutputCompleted(input: TurnOutputStamp): Promise<unknown>;
  persistTrace(input: TurnTraceInput<TModel>): Promise<void>;
}

export interface TurnCapturePersistInput {
  completedAt: Date;
  includeSessionCapture: boolean;
  promptText: string;
  startedAt: Date;
  status: "completed" | "failed";
  totalMs: number;
}

/** Per-turn artifact capture (training captures, world trajectories). */
export interface TurnCapture<TEvent> {
  /** Called once a session is selected, before events are observed. */
  attach(): void;
  observe(event: TEvent): void;
  persist(input: TurnCapturePersistInput): Promise<void>;
  release(): void;
}

export interface ArtifactSinkPort<TEvent> {
  begin(input: { event: WakeEvent; worldContext?: WorldTurnContext }): TurnCapture<TEvent>;
}

export interface MemoryToolBindingInput {
  agentId: string;
  memory: MemoryRuntime;
  mode: MemoryWakeMode;
  observeTool: (event: TurnToolEvent) => void;
  prepared: MemoryPrepareTurnResult;
  threadId: string;
  wakeId: string;
}

/** Binds trusted per-turn memory context to the memory tools. */
export interface MemoryToolBindingPort {
  bind(input: MemoryToolBindingInput): void;
  release(): void;
}

/** Mneme's wake context reader, injected so core never loads the Mneme root at runtime. */
export type MemoryContextReader = typeof readMemoryContext;

/**
 * Files under one agent's runtime home, by POSIX path relative to that home.
 * Node: the runtime home directory on disk. Browser: a per-agent store that
 * exports the same relative paths and bytes.
 */
export interface RuntimeHomeFilesPort {
  /** Creates or replaces one private file. */
  write(relativePath: string, text: string): Promise<void>;
  /** Appends to one private file, creating it. */
  append(relativePath: string, text: string): Promise<void>;
  /** Publishes a new private directory of files at once: readers see all of them or none. */
  publish(relativePath: string, files: Readonly<Record<string, string>>): Promise<void>;
  /** Keeps only the last `keep` child directories of `relativePath` in name order. */
  prune(relativePath: string, keep: number): Promise<void>;
}
