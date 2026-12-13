import type {
  CommitData,
  CommitInput,
  ExecuteData,
  ExecuteInput,
  OperationResponse,
  RetrieveData,
  RetrieveInput,
} from "@executioncontrolprotocol/protocol"

/**
 * Code mode access, cumulative: `read` allows `ecp.retrieve`, `write` adds `ecp.commit` (executions only),
 * `execute` adds `ecp.execute` (stored executions only). Set by whoever runs the host, never by the call.
 * @category Code mode
 */
export type CodeAccess = "read" | "write" | "execute"

/**
 * Input of the `code` tool.
 * @category Code mode
 */
export interface CodeInput {
  /** JavaScript function body. Sees a frozen `reads` array and returns a JSON value. */
  script: string
  /** `retrieve` inputs resolved before the script starts. */
  reads?: RetrieveInput[]
}

/**
 * One host call a code run made on the script's behalf.
 * @category Code mode
 */
export interface CodeHostCall {
  /** Operation verb. */
  verb: "retrieve" | "commit" | "execute"
  /** The arguments the host used. */
  input: RetrieveInput | CommitInput | ExecuteInput
  /** Whether the operation succeeded. */
  ok: boolean
  /** Error code when `ok` is false. */
  errorCode?: string
  /** JSON size of the result in characters. */
  size: number
}

/**
 * Result data of the `code` tool.
 * @category Code mode
 */
export interface CodeData {
  /** Id of this code run. Executions it started carry `clientRequestId` `code:<runId>:<n>`. */
  runId: string
  /** Highest access the script used: `read`, `write` (committed) or `execute` (started executions). */
  access: CodeAccess
  /** The script's return value. */
  value: unknown
  /** Host calls made for this run, in order. */
  hostCalls: CodeHostCall[]
  /** Problems that did not fail the run, such as `ecp.retrieve` calls that were never awaited. */
  warnings?: string[]
  /** Wall time of the whole call in milliseconds. */
  durationMs: number
}

/**
 * Limits for one code run.
 * @category Code mode
 */
export interface CodeLimits {
  /** CPU time the script may use in milliseconds. Time spent awaiting host calls is not counted. */
  timeoutMs: number
  /** Wall-clock cap for the whole script, including awaited host calls and the runs it waits for. */
  wallMs: number
  /** Maximum number of `ecp.retrieve` calls from inside the script. */
  maxHostCalls: number
  /** Runtime memory cap in bytes. */
  memoryBytes: number
  /** Maximum JSON length of the returned value. */
  maxResultBytes: number
  /** Maximum number of `reads` entries. */
  maxReads: number
  /** Maximum `ecp.commit` calls per run. */
  maxCommits: number
  /** Maximum `ecp.execute` calls per run. */
  maxExecutes: number
}

/**
 * The `code` operation: validates input, resolves reads, runs the sandbox.
 * @category Code mode
 */
export type CodeOperation = (input: CodeInput) => Promise<OperationResponse<CodeData>>

/**
 * The retrieve function behind `ecp.retrieve`.
 * @category Code mode
 */
export type RetrieveFn = (input: RetrieveInput) => Promise<OperationResponse<RetrieveData>>

/**
 * The commit function behind `ecp.commit`, used when the host allows `write`.
 * @category Code mode
 */
export type CommitFn = (input: CommitInput) => Promise<OperationResponse<CommitData>>

/**
 * The execute function behind `ecp.execute`, used when the host allows `execute`.
 * @category Code mode
 */
export type ExecuteFn = (input: ExecuteInput) => Promise<OperationResponse<ExecuteData>>

/**
 * Everything a code run can reach. Anything not listed here does not exist for the script.
 * @category Code mode
 */
export interface CodeHost {
  /** Always present. */
  retrieve: RetrieveFn
  /** Present when the host can commit. */
  commit?: CommitFn
  /** Present when the host can execute. */
  execute?: ExecuteFn
  /** What scripts may do on this host. Default `read`. */
  access?: CodeAccess
}
