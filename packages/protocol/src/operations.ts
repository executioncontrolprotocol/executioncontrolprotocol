import type { ExecutionManifest } from "./manifest.js"
import type { ValidationIssue, ValidationResult } from "./validation.js"
import type { RunStatus, StepStatus, RunCodeInfo, RunKind } from "./objects.js"

/**
 * Success or refusal of an operation. A failed run is still `ok: true`.
 * @category Operations
 */
export type OperationResponse<T> = { ok: true; data: T } | { ok: false; error: OperationError }

/**
 * Refusal of an operation. The operation did not do the work.
 * @category Operations
 */
export interface OperationError {
  /** Catalogue code. */
  code: string
  /** One sentence. */
  message: string
  /** JSON Pointer, when the error is about one location. */
  path?: string
  /** Concrete fixes. */
  suggestions?: string[]
  /** Validation issues, when the manifest or input was rejected. */
  issues?: ValidationIssue[]
  /** Present for `ECP_HOST_RESTARTING`. */
  retryAfterMs?: number
}

/**
 * Object kinds `retrieve` can read.
 * @category Operations
 */
export type RetrieveType = "capability" | "execution" | "config" | "run" | "plugin" | "formatter" | "schema"

/**
 * Input of `retrieve`. `id` and `query` are mutually exclusive.
 * @category Operations
 */
export interface RetrieveInput {
  /** What to read. */
  type: RetrieveType
  /** Exactly one item, full detail. Executions: a stored id (working copies are not retrieved). */
  id?: string
  /** Case-insensitive search. Capabilities, executions and configs only. */
  query?: string
  /** List filters. */
  filter?: {
    /** Plugin id or short name. */
    plugin?: string
    /** Execution id, for runs. */
    executionId?: string
    /** Run status. */
    status?: RunStatus
    /** Client request id. */
    clientRequestId?: string
    /** List working copies (`*.ecp.json`) under this directory, as `{ path }` (execution list only). */
    dir?: string
    /** Run kind, for runs. */
    kind?: RunKind
    /** Runs a code run started, for runs. */
    parentRunId?: string
  }
  /** Extra sections for a run or execution. */
  include?: Array<"steps" | "events" | "manifest" | "state" | "document" | "scripts">
  /** Maximum items. Default 10, max 100. */
  limit?: number
  /** Formatter id. Default JSON. */
  format?: string
  /** Write the full result here and respond with a summary. */
  output?: { path: string }
}

/**
 * `retrieve` payload before formatting.
 * @category Operations
 */
export type RetrieveData =
  | { type: RetrieveType; item: unknown }
  | { type: RetrieveType; items: unknown[]; total: number }
  | { type: RetrieveType; format: string; text: string }
  | { type: RetrieveType; written: { path: string; bytes: number }; summary: string }

/**
 * How `execute` should treat the execution.
 * @category Operations
 */
export type ExecuteMode = "run" | "validate"

/**
 * One JSON Patch operation. Paths may contain a single `@<nodeId>` segment
 * immediately under `/steps`.
 * @category Operations
 */
export interface PatchOp {
  /** Patch operation. */
  op: "add" | "remove" | "replace" | "move" | "copy" | "test"
  /** JSON Pointer, with the `@nodeId` extension. */
  path: string
  /** Source pointer for `move` and `copy`. */
  from?: string
  /** Value for `add`, `replace` and `test`. */
  value?: unknown
}

/**
 * Where `execute` loads the manifest from.
 * @category Operations
 */
export type ExecuteExecution =
  | ExecutionManifest
  | { id: string }
  | { path: string }
  | { id: string; patch: PatchOp[] }

/**
 * A code mode script for `execute`. Runs in the host's sandbox, never inside an execution.
 * @category Operations
 */
export interface ExecuteCode {
  /** JavaScript async function body. Sees a frozen `reads` array and an `ecp` API; ends with `return <value>`. */
  script: string
  /** `retrieve` inputs resolved before the script starts. */
  reads?: RetrieveInput[]
}

/**
 * Input of `execute`. Exactly one of `execution`, `code`, `resume`, `cancel`.
 * @category Operations
 */
export interface ExecuteInput {
  /** Manifest, stored id, file path, or stored id plus an unsaved patch. */
  execution?: ExecuteExecution
  /** A code mode script, run as its own code run. */
  code?: ExecuteCode
  /** Run input, validated against `execution.accepts`. */
  input?: Record<string, unknown>
  /** Default `run`. `validate` does not start a run. */
  mode?: ExecuteMode
  /** Wait for the run to finish. Default true. */
  wait?: boolean
  /** How long to wait. Default 120000 for MCP and HTTP. Unlimited for the CLI. */
  waitTimeoutMs?: number
  /** Write the full result here and respond with a summary. */
  output?: { path: string }
  /** Idempotency key set by the relay or CLI. */
  clientRequestId?: string
  /** Resume this run id. */
  resume?: string
  /** Cancel this run id. */
  cancel?: string
}

/**
 * One step line in an execute response.
 * @category Operations
 */
export interface ExecuteStepSummary {
  /** Node id. */
  nodeId: string
  /** Loop round, when the step ran inside a loop. */
  round?: number
  /** Step status. */
  status: StepStatus
  /** Wall time in milliseconds. */
  durationMs?: number
}

/**
 * `execute` payload.
 * @category Operations
 */
export type ExecuteData =
  | { validation: ValidationResult }
  | {
      runId: string
      /** `code` for code runs; absent for executions. */
      kind?: RunKind
      status: RunStatus
      validation: ValidationResult
      result?: Record<string, unknown>
      error?: ValidationIssue
      steps: ExecuteStepSummary[]
      warnings?: ValidationIssue[]
      /** Code runs: access used, host calls and non-fatal warnings. The script's value is `result.value`. */
      code?: Omit<RunCodeInfo, "script" | "reads">
    }

/**
 * Object kinds `commit` can write. Other retrieve kinds are read-only.
 * @category Operations
 */
export type CommitType = "execution" | "config"

/**
 * Create, replace or delete.
 * @category Operations
 */
export type CommitAction = "create" | "update" | "delete"

/**
 * Input of `commit`.
 * @category Operations
 */
export interface CommitInput {
  /** Execution or config. */
  type: CommitType
  /** What to do. */
  action: CommitAction
  /**
   * The stored record for update and delete. Executions never take an id on create: storage assigns
   * one and returns it. Configs keep their id in the object.
   */
  id?: string
  /** Full object for create, or a full replacement for update. */
  object?: unknown
  /** JSON Patch for update. Mutually exclusive with `object`. */
  patch?: PatchOp[]
  /** Required for update and delete: the stored version being replaced. */
  ifVersion?: number
  /**
   * Execution only: a working copy (`.ecp.json`) to read and save, with every script it references.
   * Never written. Exclusive with `object`, `patch` and `scripts`.
   */
  path?: string
  /** Store despite L2/L3 validation errors when L1 passes (execution create/update only). */
  draft?: boolean
  /**
   * Relative script paths to write into the stored execution's folder, with `object` or `patch`
   * (execution create/update only), for callers that cannot share files with the host.
   */
  scripts?: Record<string, string>
}

/**
 * One execution: a stored execution from `retrieve` (`id`, numeric `version`), or a working copy
 * from the App's working-copy route (`path`, opaque string `version`).
 * @category Operations
 */
export interface ExecutionItem {
  /** Stored execution id. */
  id?: string
  /** Working-copy file path. */
  path?: string
  /** Numeric for a stored execution; opaque string for a working copy. */
  version: number | string
  /** Parsed manifest. */
  manifest: ExecutionManifest
  /** Current L0–L3 validation (errors and warnings). */
  issues: ValidationIssue[]
  /** Warning-severity issues from validation or stored meta. */
  warnings: ValidationIssue[]
  /** Last update time (ISO-8601). */
  updatedAt: string
  /**
   * Referenced script file contents (`script.path` on steps and `if`, `$script.path` in input) when
   * `include` contains `scripts`. Keys are the paths as written in the manifest.
   */
  scripts?: Record<string, string>
  /**
   * Script paths from the manifest that could not be read (missing, outside the execution folder,
   * too large), with the reason. Present with `scripts` when any read failed.
   */
  scriptErrors?: Record<string, string>
}

/**
 * `commit` payload. `version` is null after delete.
 * @category Operations
 */
export interface CommitData {
  /** Object kind. */
  type: CommitType
  /** Object id when stored by id. */
  id?: string
  /** New version, or null after delete. */
  version: number | null
  /** Warnings stored with the object. */
  warnings?: ValidationIssue[]
  /** Validation issues when `draft: true` was used. */
  issues?: ValidationIssue[]
}

/**
 * Read a working copy (App working-copy route, not an operation).
 * @category Operations
 */
export interface WorkingCopyReadInput {
  /** Absolute path of the `.ecp.json`. */
  path: string
  /** `scripts` adds the referenced script files. */
  include?: Array<"scripts">
}

/**
 * Write a working copy (App working-copy route, not an operation).
 * @category Operations
 */
export interface WorkingCopyWriteInput {
  /** Absolute path of an existing `.ecp.json`. */
  path: string
  /** Opaque version the edit was made against. */
  ifVersion: string
  /** Full manifest to write. */
  manifest: ExecutionManifest
  /** Referenced script files to write (relative path → text), under the script folder rule. */
  scripts?: Record<string, string>
  /** Write despite L2/L3 errors when the base structure passes. */
  draft?: boolean
}

/**
 * Result of a working-copy write.
 * @category Operations
 */
export interface WorkingCopyWriteData {
  /** New opaque version. */
  version: string
  /** Warning-severity issues. */
  warnings: ValidationIssue[]
  /** Validation issues when `draft` was used. */
  issues?: ValidationIssue[]
}
