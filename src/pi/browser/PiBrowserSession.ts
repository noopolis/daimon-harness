import {
  Agent,
  JsonlSessionRepo,
  uuidv7,
  type AgentEvent,
  type AgentMessage,
  type AgentTool,
  type StreamFn
} from "@earendil-works/pi-agent-core/base";
import type { Model } from "@earendil-works/pi-ai/base";

import type { SessionPort, TurnPromptOptions } from "../../core/index.js";
import type { PiRawTrainingSource } from "../turnArtifacts.js";

export type BrowserSessionEvent = Exclude<AgentEvent, { type: "agent_end" }> | {
  type: "agent_end";
  messages: AgentMessage[];
  willRetry: false;
};

export interface PiBrowserSessionOptions {
  getApiKey?: (provider: string) => string | undefined;
  model: Model<string>;
  streamFn?: StreamFn;
  systemPrompt?: string;
  tools?: AgentTool[];
  /** The session header's `cwd`; Node writes the agent workspace there. */
  cwd?: string;
}

/**
 * The slice of Pi's `FileSystem` its JSONL session repo uses, over in-memory
 * text files: the session file holds the bytes Pi writes to disk on Node.
 */
const memorySessionFiles = () => {
  const files = new Map<string, string>();
  const ok = <T>(value: T) => ({ ok: true as const, value });
  const text = (content: string | Uint8Array): string => typeof content === "string" ? content : new TextDecoder().decode(content);
  return {
    read: (path: string): string => files.get(path) ?? "",
    fs: {
      cwd: "/",
      absolutePath: async (path: string) => ok(path),
      joinPath: async (parts: string[]) => ok(parts.join("/")),
      createDir: async () => ok(undefined),
      exists: async (path: string) => ok(files.has(path)),
      listDir: async () => ok([]),
      remove: async (path: string) => { files.delete(path); return ok(undefined); },
      readTextFile: async (path: string) => ok(files.get(path) ?? ""),
      readTextLines: async (path: string) => ok((files.get(path) ?? "").split("\n").filter((line) => line.length > 0)),
      writeFile: async (path: string, content: string | Uint8Array) => { files.set(path, text(content)); return ok(undefined); },
      appendFile: async (path: string, content: string | Uint8Array) => { files.set(path, (files.get(path) ?? "") + text(content)); return ok(undefined); }
    }
  };
};

/**
 * Entry ids as Node's `SessionManager` makes them: the first 8 hex digits of a
 * random UUID, unique in the session. The base storage takes them from a
 * time-ordered UUID instead, which differs from the Node file.
 */
const nodeEntryIds = (storage: { createEntryId(): Promise<string>; getEntry(id: string): Promise<unknown> }): void => {
  storage.createEntryId = async () => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const id = globalThis.crypto.randomUUID().slice(0, 8);
      if (await storage.getEntry(id) === undefined) return id;
    }
    return globalThis.crypto.randomUUID();
  };
};

/**
 * In-page Pi session over `pi-agent-core/base` and `pi-ai/base`.
 * `agent_end` carries `willRetry: false`, matching the Node AgentSession forward.
 * Like Node's `AgentSession`, it keeps Pi's JSONL session file: the model and
 * thinking level when it opens, then every user, assistant and tool-result
 * message at `message_end`.
 */
export class PiBrowserSession implements SessionPort<BrowserSessionEvent> {
  readonly agent: Agent;
  readonly sessionId = uuidv7();
  readonly #files = memorySessionFiles();
  #log: Promise<{ path: string; append: (message: AgentMessage) => Promise<unknown> }>;

  constructor(options: PiBrowserSessionOptions) {
    this.agent = new Agent({
      getApiKey: options.getApiKey ?? (() => "browser"),
      initialState: {
        model: options.model,
        systemPrompt: options.systemPrompt ?? "",
        thinkingLevel: "off",
        tools: options.tools ?? []
      },
      streamFn: options.streamFn
    });
    const thinkingLevel = this.agent.state.thinkingLevel;
    this.#log = (async () => {
      const repo = new JsonlSessionRepo({ fs: this.#files.fs as never, sessionsRoot: "/sessions" });
      const session = await repo.create({ cwd: options.cwd ?? "browser:/workspace", id: this.sessionId });
      nodeEntryIds(session.getStorage());
      await session.appendModelChange(options.model.provider, options.model.id);
      await session.appendThinkingLevelChange(thinkingLevel);
      return { path: (await session.getMetadata()).path, append: (message) => session.appendMessage(message) };
    })();
    this.agent.subscribe((event) => {
      if (event.type !== "message_end") return;
      const { role } = event.message;
      if (role !== "user" && role !== "assistant" && role !== "toolResult") return;
      const message = event.message;
      this.#log = this.#log.then(async (log) => {
        await log.append(message);
        return log;
      });
    });
  }

  subscribe(listener: (event: BrowserSessionEvent) => void): () => void {
    return this.agent.subscribe((event) => {
      listener(event.type === "agent_end" ? { ...event, willRetry: false } : event);
    });
  }

  async prompt(text: string, _options?: TurnPromptOptions): Promise<void> {
    await this.agent.prompt(text);
  }

  /** Pi's JSONL session file so far, once every observed message is written. */
  async nativeSession(): Promise<string> {
    return this.#files.read((await this.#log).path);
  }

  /** What a raw training capture reads from this session after a turn. */
  rawTrainingSource(): PiRawTrainingSource {
    return {
      identity: () => ({ model: this.agent.state.model, sessionId: this.sessionId, thinkingLevel: this.agent.state.thinkingLevel }),
      nativeSession: () => this.nativeSession()
    };
  }

  dispose(): void {
    this.agent.abort();
  }
}
