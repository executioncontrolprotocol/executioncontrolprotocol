import type { OperationResponse, RetrieveData, RetrieveInput } from "@executioncontrolprotocol/protocol"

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
  /** Operation verb. Only `retrieve` exists in tier 0. */
  verb: "retrieve"
  /** The arguments the host used. */
  input: RetrieveInput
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
}

/**
 * The `code` operation: validates input, resolves reads, runs the sandbox.
 * @category Code mode
 */
export type CodeOperation = (input: CodeInput) => Promise<OperationResponse<CodeData>>

/**
 * The only host capability a tier 0 code run gets.
 * @category Code mode
 */
export type RetrieveFn = (input: RetrieveInput) => Promise<OperationResponse<RetrieveData>>
