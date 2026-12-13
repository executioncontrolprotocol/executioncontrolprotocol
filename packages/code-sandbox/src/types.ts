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
 * What a code run may do. Tiers are cumulative: 1 adds `commit` (executions only), 2 adds `execute` (stored executions only).
 * @category Code mode
 */
export type CodeTier = 0 | 1 | 2

/**
 * Input of the `code` tool.
 * @category Code mode
 */
export interface CodeInput {
  /** JavaScript function body. Sees a frozen `reads` array and returns a JSON value. */
  script: string
  /** `retrieve` inputs resolved before the script starts. */
  reads?: RetrieveInput[]
  /** Default 0 (retrieve only). Tiers 1 and 2 need a host ceiling and an approval of this exact call. */
  tier?: CodeTier
  /** Approval id returned by an earlier refusal of this same call, once a person has approved it. */
  approval?: string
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
  /** Wall-clock cap for the whole script, including awaited host calls. */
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
 * The retrieve function a code run gets at every tier.
 * @category Code mode
 */
export type RetrieveFn = (input: RetrieveInput) => Promise<OperationResponse<RetrieveData>>

/**
 * Commit function offered at tier 1 and above.
 * @category Code mode
 */
export type CommitFn = (input: CommitInput) => Promise<OperationResponse<CommitData>>

/**
 * Execute function offered at tier 2.
 * @category Code mode
 */
export type ExecuteFn = (input: ExecuteInput) => Promise<OperationResponse<ExecuteData>>

/**
 * Where approvals of tier 1 and 2 calls are recorded. A person approves out of band; the agent cannot.
 * @category Code mode
 */
export interface CodeApprovals {
  /** Record a request and return its id. The same digest returns the same pending id. */
  request(request: { tier: CodeTier; digest: string; script: string; reads: RetrieveInput[] }): string
  /** Check an id against the call's digest. `approved` consumes it: an approval works once. */
  check(id: string, digest: string): "approved" | "pending" | "denied" | "unknown" | "mismatch"
}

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
  /** Present when a person can approve; required for tiers 1 and 2. */
  approvals?: CodeApprovals
  /** Highest tier the host allows. Default 0. */
  maxTier?: CodeTier
}
