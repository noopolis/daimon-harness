/** A JSON Schema object describing a tool's parameters. */
export type JsonSchema = Readonly<Record<string, unknown>>;

export interface ToolTextContent {
  readonly type: "text";
  readonly text: string;
}

export interface ToolResult<TDetails = unknown> {
  content: ToolTextContent[];
  details: TDetails;
}

/**
 * A runtime-neutral tool: plain JSON Schema parameters and an `execute`
 * function. `src/pi/` lifts specs into Pi `ToolDefinition`s; a browser
 * session can lift the same specs into Pi agent-core `AgentTool`s.
 */
export interface ToolSpec<TParams = Record<string, unknown>, TDetails = unknown> {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly promptSnippet?: string;
  readonly promptGuidelines?: readonly string[];
  readonly parameters: JsonSchema;
  execute(toolCallId: string, params: TParams, signal?: AbortSignal): Promise<ToolResult<TDetails>>;
}
