import type {
  CodeAccess,
  CodeHostCall,
  CommitData,
  CommitInput,
  ExecuteCode,
  ExecuteData,
  ExecuteInput,
  OperationResponse,
  RetrieveData,
  RetrieveInput,
} from "@executioncontrolprotocol/protocol"

/**
 * A code mode script and its pre-resolved reads (the `code` field of `execute`).
 * @category Code mode
 */
export type CodeInput = ExecuteCode

/**
 * Run identity and cancellation for one script.
 * @category Code mode
 */
export interface CodeRunContext {
  /** Run id; executions the script starts record it as their parent. Random when absent. */
  runId?: string
  /** Aborts the script and cancels executions it started. */
  signal?: AbortSignal
}

/**
 * Result data of one script.
 * @category Code mode
 */
export interface CodeData {
  /** Id of this code run. */
  runId: string
  /** Highest access the script used: `read`, `write` (committed) or `execute` (started executions). */
  access: CodeAccess
  /** The script's return value. */
  value: unknown
  /** Host calls made for this run, in order. */
  hostCalls: CodeHostCall[]
  /** Problems that did not fail the run, such as `ecp.retrieve` calls that were never awaited. */
  warnings?: string[]
  /** Wall time of the whole script in milliseconds. */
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
  /** Maximum number of `ecp` calls from inside the script. */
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
 * Runs one script. Failures carry `access` and `hostCalls` on the error.
 * @category Code mode
 */
export type CodeOperation = (input: CodeInput, context?: CodeRunContext) => Promise<OperationResponse<CodeData>>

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
