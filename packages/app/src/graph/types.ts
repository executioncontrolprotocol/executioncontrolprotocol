import type { CommitMode, JsonSchema } from "@executioncontrolprotocol/protocol"

/**
 * How a step input is supplied on the graph: a literal value, a `$ref` / `$state`
 * path, or a `$script` value.
 * @category App
 */
export type ReactFlowPortBinding = "literal" | "ref" | "script"

/**
 * Port on a React Flow step or I/O node.
 * @category App
 */
export interface ReactFlowPort {
  /** Handle id (matches edge `sourceHandle` / `targetHandle`). */
  id: string
  /** Parameter or field name. Dotted for nested paths. */
  name: string
  /** Human-readable type (`string`, `file!`, or `unknown`). A trailing `!` marks required. */
  typeLabel: string
  /**
   * Portable JSON Schema hint for the port value (primitives and constraints).
   * Never includes UI widget names; viewers map this to controls.
   */
  valueSchema?: Record<string, unknown>
  /** Whether the field is required (inputs only). */
  required?: boolean
  /** How this input is supplied. Absent when the input is not set. */
  binding?: ReactFlowPortBinding
  /** Truncated display for literal values. */
  valuePreview?: string
  /** Full literal string for tooltips and the node panel. */
  valueTitle?: string
  /** Short `$ref` / `$state` path without `state.` (for example `summary.text`). */
  refPath?: string
  /** True when the `$ref` is `optional`. */
  refOptional?: boolean
  /** Number of branches when `binding` is a merge-port `$ref` list (at least 2). */
  refBranchCount?: number
  /** `$script.source`, when `binding` is `script` and the script is inline. */
  scriptSource?: string
  /** `$script.path`, when `binding` is `script` and the script is a file. */
  scriptPath?: string
}

/**
 * Step node payload.
 * @category App
 */
export interface ReactFlowStepData {
  /** True when this node's `do` is the join of an `if` or `parallel`. */
  flowJoinTarget?: boolean
  /** One-line capability summary (definition line), when the catalogue has it. */
  summary?: string
  /** True when the step is listed under manifest `detached`. */
  detached?: boolean
  /** Display label (`label`, else the node id). */
  label: string
  /** Capability id (`uses`). */
  uses: string
  /** Commit key (`as`). */
  as?: string
  /** Commit mode, when set. */
  mode?: CommitMode
  /** Config object id, when set. */
  config?: string
  /** Input handles. */
  inputs: ReactFlowPort[]
  /** Output handles. */
  outputs: ReactFlowPort[]
}

/**
 * Execution I/O projection (`execution.accepts` / `execution.returns`); not a capability step.
 * @category App
 */
export type ReactFlowIoKind = "accepts" | "returns"

/**
 * Payload for the projected Inputs and Outputs nodes.
 * @category App
 */
export interface ReactFlowIoData {
  /** Display label (`Inputs` / `Outputs`). */
  label: string
  /** Which execution contract this node shows. */
  kind: ReactFlowIoKind
  /** Input handles (Outputs node only). */
  inputs: ReactFlowPort[]
  /** Output handles (Inputs node only). */
  outputs: ReactFlowPort[]
}

/**
 * Kind label shown on the unified control node.
 * @category App
 */
export type ReactFlowControlKind = "if" | "forEach" | "for" | "parallel"

/**
 * Unified payload for `if`, `loop`, and `parallel` control nodes on the graph.
 * @category App
 */
export interface ReactFlowControlData {
  /** True when this node's `do` is the join of an `if` or `parallel`. */
  flowJoinTarget?: boolean
  /** True when the control is listed under manifest `detached`. */
  detached?: boolean
  /** Kind shown read-only in the App. */
  controlKind: ReactFlowControlKind
  /** Display label (`label`, else the node id). */
  label: string
  /** `if` condition expression, when set. */
  expression?: string
  /** `if` condition script source (shown when there is no expression), when set. */
  script?: string
  /** Configured `parallel` max concurrency, when set. */
  maxConcurrency?: number
  /** Loop state key (`as`), when set. */
  as?: string
  /** Parallel path count. */
  pathCount?: number
  /** Configured concurrency (`forEach`, default 1). */
  concurrency?: number
  /** Item error policy (`forEach`). */
  onError?: "fail" | "continue"
  /** Input handles. */
  inputs: ReactFlowPort[]
  /** Output handles. */
  outputs: ReactFlowPort[]
}

/**
 * Payload for an `if` condition node on the graph.
 * @category App
 */
export type ReactFlowIfData = ReactFlowControlData & { controlKind: "if" }

/**
 * Payload for a loop start node on the graph.
 * @category App
 */
export type ReactFlowLoopItemsData = ReactFlowControlData & { controlKind: "forEach" | "for" }

/**
 * Payload for a parallel start node on the graph.
 * @category App
 */
export type ReactFlowParallelData = ReactFlowControlData & { controlKind: "parallel" }

/** Target handle id for an unused multi-cardinal input slot (not stored in the manifest). @category App */
export const EMPTY_INPUT_PORT_ID = "__empty"

/** Target handle for a `forEach` loop's `items` input. @category App */
export const LOOP_ITEMS_HANDLE = "items"

/** Target handle for a `for` loop's `count` input. @category App */
export const LOOP_COUNT_HANDLE = "count"

/** Source handle for a loop's current item (`forEach`). @category App */
export const LOOP_ITEM_HANDLE = "item"

/** Source handle for a loop's iteration index (`for` / `forEach`). @category App */
export const LOOP_INDEX_HANDLE = "index"

/** Handle id of an `if` then-side scope (a read-order scope key; an `if` has no data port). @category App */
export const IF_THEN_HANDLE = "then"

/** Handle id of an `if` else-side scope (a read-order scope key; an `if` has no data port). @category App */
export const IF_ELSE_HANDLE = "else"

/** Prefix of a `parallel` path scope key (`path-1`, ...; a `parallel` has no data port). @category App */
export const PARALLEL_PATH_HANDLE_PREFIX = "path-"

/**
 * React Flow node.
 * @category App
 */
export interface ReactFlowNode {
  /** Node id: the execution step id, or a synthetic `ecp:` id for I/O nodes. */
  id: string
  /** Node type for the viewer. */
  type:
    | "ecp-step"
    | "ecp-io"
    | "ecp-loop"
    | "ecp-if"
    | "ecp-parallel"
  /** Layout position (absolute; the canvas is the execution surface). */
  position: { x: number; y: number }
  /** Node payload. */
  data:
    | ReactFlowStepData
    | ReactFlowIoData
    | ReactFlowLoopItemsData
    | ReactFlowIfData
    | ReactFlowParallelData
  /** Soft size hint from layout. */
  style?: { width?: number; height?: number; pointerEvents?: string }
  /** Draw order. */
  zIndex?: number
}

/**
 * Edge kind: `data` is a `$ref` binding; `flow` is derived from the tree.
 * @category App
 */
export type ReactFlowEdgeKind = "data" | "flow"

/**
 * Data edge payload (published `$ref` bindings).
 * @category App
 */
export interface ReactFlowDataEdgeData {
  /** Discriminator. */
  kind: "data"
  /** Dotted input path on the target step (`targetHandle`). */
  inputPath: string
  /** Manifest binding path (`walkInputRefs` path) for edits. */
  bindingPath?: string
  /** `$script.params` key when the binding is a script param ref. */
  paramKey?: string
  /** State path the edge reads (after `parseStateRef`). */
  statePath: string
}

/** Stroke colour family for a derived flow edge. @category App */
export type FlowEdgeTint = "sequence" | "then" | "else" | "loop" | "parallel"

/**
 * Derived flow edge (manifest tree order).
 * @category App
 */
export interface ReactFlowFlowEdgeData {
  /** Discriminator. */
  kind: "flow"
  /** Stroke colour family. */
  tint: FlowEdgeTint
  /** Target `do` is a join for an `if` / `parallel`. */
  joinTarget?: boolean
  /**
   * Absolute Y for a loop `then` detour (horizontal segment below the loop body). Set during layout when the body
   * is non-empty.
   */
  detourY?: number
}

/**
 * Data or flow edge payload.
 * @category App
 */
export type ReactFlowPlainEdgeData = ReactFlowDataEdgeData | ReactFlowFlowEdgeData

/**
 * React Flow edge.
 * @category App
 */
export interface ReactFlowEdge {
  /** Edge id. */
  id: string
  /** Source node id. */
  source: string
  /** Target node id. */
  target: string
  /** Source handle id. */
  sourceHandle?: string
  /** Target handle id. */
  targetHandle?: string
  /** Edge metadata. */
  data: ReactFlowPlainEdgeData
}

/**
 * Encoded React Flow document.
 * @category App
 */
export interface ReactFlowDocument {
  /** Nodes. */
  nodes: ReactFlowNode[]
  /** Edges. */
  edges: ReactFlowEdge[]
}

/**
 * JSON Schema I/O for one capability, as `retrieve { type: "capability" }` returns it.
 * @category App
 */
export interface CapabilityIoSchemas {
  /** Capability input JSON Schema. */
  accepts?: JsonSchema
  /** Capability output JSON Schema. */
  returns?: JsonSchema
}

/**
 * Capability id to its JSON Schema I/O, used to draw typed ports.
 * @category App
 */
export type CapabilitySchemaIndex = Record<string, CapabilityIoSchemas>

/**
 * Options for {@link executionToReactFlow}.
 * @category App
 */
export interface ReactFlowEncodeOptions {
  /** Reserved for alternate layout directions. Default `LR`. */
  direction?: "LR" | "TB"
  /** Node width used for layout. */
  nodeWidth?: number
  /** Node height used for layout. */
  nodeHeight?: number
  /** Capability I/O JSON Schemas. Without them, ports come from `input` keys only. */
  capabilitySchemas?: CapabilitySchemaIndex
  /** Capability `contract` / `code` metadata for transform and multi-cardinal ports. */
  capabilityMeta?: Record<string, { contract?: "step"; code?: "script" | "expression"; summary?: string }>
}

/**
 * Step run status shown on the graph.
 * @category App
 */
export type ReactFlowStepStatus =
  | "idle"
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "cancelled"

/**
 * Detail for `step:status` progress events.
 * @category App
 */
export interface ReactFlowStepStatusDetail {
  /** Execution step id. */
  stepId: string
  /** Status. */
  status: ReactFlowStepStatus
  /** Loop round (0-based) when the step runs inside a loop. */
  round?: number
  /** Loop item index when the step runs inside a `forEach` loop body. */
  item?: number
  /** Failure message for hover tooltips. */
  message?: string
}

/**
 * Detail for `if:choice` progress events.
 * @category App
 */
export interface ReactFlowIfChoiceDetail {
  /** `if` node id. */
  ifId: string
  /** Taken side, or `null` when neither side ran. */
  side: "then" | "else" | null
}

/**
 * Detail for `loop:round` progress events.
 * @category App
 */
export interface ReactFlowLoopRoundDetail {
  /** Loop node id. */
  structureId: string
  /** Current round (0-based). */
  round: number
}

/**
 * Detail for `loop:progress` progress events (`forEach` loop mode).
 * @category App
 */
export interface ReactFlowLoopProgressDetail {
  /** Loop node id. */
  structureId: string
  /** Items completed so far. */
  done: number
  /** Total items (`loop.start` count). */
  count: number
  /** Failed items when `onError: continue`. */
  failed?: number
}

/**
 * Terminal or interrupted outcome of a run, as shown on the graph.
 * @category App
 */
export type ReactFlowRunOutcome = "completed" | "failed" | "cancelled" | "interrupted"

/**
 * Detail for `run:reset` / `run:done`.
 * @category App
 */
export interface ReactFlowRunLifecycleDetail {
  /** Run id when available. */
  runId?: string
  /** Terminal outcome when done. */
  outcome?: ReactFlowRunOutcome
}