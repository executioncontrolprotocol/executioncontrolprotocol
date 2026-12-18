import commitInput from "@executioncontrolprotocol/protocol/schemas/commit.input.schema.json" with { type: "json" }
import executeInput from "@executioncontrolprotocol/protocol/schemas/execute.input.schema.json" with { type: "json" }
import retrieveInput from "@executioncontrolprotocol/protocol/schemas/retrieve.input.schema.json" with { type: "json" }
import type { CommitInput, ExecuteInput, OperationResponse, RetrieveInput } from "@executioncontrolprotocol/protocol"
// The package root pulls in Node-only modules; this subpath is safe in the browser.
import { COMMIT_DESCRIPTION, EXECUTE_DESCRIPTION, RETRIEVE_DESCRIPTION } from "@executioncontrolprotocol/protocol/tool-descriptions"

/**
 * One WebMCP tool, as passed to `document.modelContext.registerTool`.
 * @category App
 */
export interface WebMcpTool {
  /** Tool name. */
  name: string
  /** Agent-facing description. */
  description: string
  /** JSON Schema of the input. */
  inputSchema: Record<string, unknown>
  /** Hints the browser shows or acts on; `consequentialHint` makes it confirm with the person. */
  annotations: { readOnlyHint?: boolean; consequentialHint?: boolean }
  /** Runs the tool. */
  execute(input: unknown, options?: { signal?: AbortSignal }): Promise<unknown>
}

/**
 * The part of WebMCP's `document.modelContext` the App uses.
 * @category App
 */
export interface ModelContextLike {
  /** Register a tool until `signal` aborts. */
  registerTool(tool: WebMcpTool, options?: { signal?: AbortSignal }): void
}

/**
 * Operations the tools forward to: the App's host client.
 * @category App
 */
export interface WebMcpOperations {
  /** `POST /v1/retrieve`. */
  retrieve(input: RetrieveInput): Promise<OperationResponse<unknown>>
  /** `POST /v1/execute`. */
  execute(input: ExecuteInput): Promise<OperationResponse<unknown>>
  /** `POST /v1/commit`. */
  commit(input: CommitInput): Promise<OperationResponse<unknown>>
}

function schemaOf(schema: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...schema }
  delete rest.$schema
  delete rest.$id
  return rest
}

// Every outcome reaches the agent as an envelope, including a host the page can no longer reach.
async function envelope(call: () => Promise<OperationResponse<unknown>>): Promise<OperationResponse<unknown>> {
  try {
    return await call()
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown }
    return {
      ok: false,
      error: {
        code: typeof code === "string" ? code : "ECP_HOST_UNAVAILABLE",
        message: typeof message === "string" ? message : String(error),
      },
    }
  }
}

/**
 * The ECP tools for WebMCP: the same names, descriptions and input schemas as the MCP relay, forwarded to
 * the host the App is served from. Code mode is `execute` with `code`; the sandbox runs in the host.
 * @param ops Host operations (the App's host client).
 * @category App
 */
export function ecpWebMcpTools(ops: WebMcpOperations): WebMcpTool[] {
  return [
    {
      name: "retrieve",
      description: RETRIEVE_DESCRIPTION,
      inputSchema: schemaOf(retrieveInput as Record<string, unknown>),
      annotations: { readOnlyHint: true },
      execute: (input) => envelope(() => ops.retrieve(input as RetrieveInput)),
    },
    {
      name: "execute",
      description: EXECUTE_DESCRIPTION,
      inputSchema: schemaOf(executeInput as Record<string, unknown>),
      annotations: { consequentialHint: true },
      execute: (input) => envelope(() => ops.execute(input as ExecuteInput)),
    },
    {
      name: "commit",
      description: COMMIT_DESCRIPTION,
      inputSchema: schemaOf(commitInput as Record<string, unknown>),
      annotations: { consequentialHint: true },
      execute: (input) => envelope(() => ops.commit(input as CommitInput)),
    },
  ]
}

/**
 * Register the ECP tools on `modelContext` until `signal` aborts. Does nothing when the browser has no WebMCP.
 * @param modelContext `document.modelContext`, when the browser has it.
 * @param ops Host operations.
 * @param signal Unregisters the tools when aborted.
 * @returns Whether tools were registered.
 * @category App
 */
export function registerEcpWebMcpTools(
  modelContext: ModelContextLike | undefined,
  ops: WebMcpOperations,
  signal: AbortSignal,
): boolean {
  if (!modelContext || typeof modelContext.registerTool !== "function") return false
  for (const tool of ecpWebMcpTools(ops)) modelContext.registerTool(tool, { signal })
  return true
}
