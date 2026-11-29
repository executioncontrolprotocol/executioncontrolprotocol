import { Handle, Position } from "@xyflow/react"
import { EMPTY_INPUT_PORT_ID, type ReactFlowPort } from "../../graph/index.js"
import type { FlowPortSpec } from "../../graph/flow-handles.js"

function handleClass(kind: "input" | "output", connected: boolean, empty: boolean): string {
  const state = connected ? "ecp-rf-handle--connected" : "ecp-rf-handle--idle"
  return `ecp-rf-handle ${state} ecp-rf-handle--${kind}${empty ? " ecp-rf-handle--empty" : ""}`
}

function dataPortTitle(port: ReactFlowPort, branchHint: string): string {
  const base = `${port.name}: ${port.typeLabel}${branchHint}`
  if (port.binding === "ref" && port.refPath) return `${base} \u2190 ${port.refPath}${port.refOptional ? "?" : ""}`
  if (port.binding === "script") return `${base} = script${port.scriptPath ? ` ${port.scriptPath}` : ""}`
  if (port.binding === "literal" && port.valuePreview !== undefined) return `${base} = ${port.valuePreview}`
  return base
}

function BindingText({ port }: { port: ReactFlowPort }) {
  if (port.binding === "ref" && port.refPath) {
    return (
      <span className="ecp-port-binding ecp-port-binding--ref" title={port.refPath}>
        {" \u2190 "}
        {port.refPath}
        {port.refOptional ? "?" : ""}
      </span>
    )
  }
  if (port.binding === "script") {
    return (
      <span className="ecp-port-binding ecp-port-binding--script" title={port.valueTitle}>
        {" = script"}
        {port.scriptPath ? ` ${port.scriptPath}` : ""}
      </span>
    )
  }
  if (port.binding === "literal" && port.valuePreview !== undefined) {
    return (
      <span className="ecp-port-binding ecp-port-binding--literal" title={port.valueTitle}>
        {" = "}
        {port.valuePreview}
      </span>
    )
  }
  return null
}

/**
 * Drag highlighting of a port while a connection is dragged.
 * @category App
 */
export type PortDragState = "compatible" | "incompatible" | "idle"

function dragClass(drag: PortDragState): string {
  if (drag === "incompatible") return " ecp-rf-port--incompatible"
  if (drag === "compatible") return " ecp-rf-port--compatible"
  return ""
}

/**
 * Data input port: handle on the left edge, `name: Type`, a literal or `$ref` inline. The empty multi-cardinal
 * port shows a hollow handle and an italic hint.
 * @category App
 */
export function InputPortRow({
  port,
  connected,
  connectable = false,
  drag = "idle",
}: {
  port: ReactFlowPort
  connected: boolean
  connectable?: boolean
  drag?: PortDragState
}) {
  const empty = port.id === EMPTY_INPUT_PORT_ID
  const branchHint =
    port.refBranchCount !== undefined && port.refBranchCount > 1 ? ` (${port.refBranchCount} branches)` : ""
  const allow = connectable && drag !== "incompatible"
  return (
    <div className="ecp-port-cell ecp-port-cell--in" data-port-id={port.id}>
      <Handle
        type="target"
        position={Position.Left}
        id={port.id}
        className={`${handleClass("input", connected, empty)}${dragClass(drag)}`}
        isConnectable={allow}
        isConnectableStart={allow}
        isConnectableEnd={allow}
        data-incompatible={drag === "incompatible" ? "true" : "false"}
      />
      {empty ? (
        <span className="ecp-port-label ecp-port-label--empty">+ connect to add an input</span>
      ) : (
        <span className="ecp-port-label" title={dataPortTitle(port, branchHint)}>
          <span className="ecp-port-name">{port.name}</span>
          <span className="ecp-port-type">: {port.typeLabel}</span>
          {branchHint ? <span className="ecp-port-binding">{branchHint}</span> : null}
          <BindingText port={port} />
        </span>
      )}
    </div>
  )
}

/**
 * Data output port: `name: Type`, handle on the right edge.
 * @category App
 */
export function OutputPortRow({
  port,
  connected,
  connectable = false,
  drag = "idle",
}: {
  port: ReactFlowPort
  connected: boolean
  connectable?: boolean
  drag?: PortDragState
}) {
  const allow = connectable && drag !== "incompatible"
  return (
    <div className="ecp-port-cell ecp-port-cell--out" data-port-id={port.id}>
      <span className="ecp-port-label" title={`${port.name}: ${port.typeLabel}`}>
        <span className="ecp-port-name">{port.name}</span>
        <span className="ecp-port-type">: {port.typeLabel}</span>
      </span>
      <Handle
        type="source"
        position={Position.Right}
        id={port.id}
        className={`${handleClass("output", connected, false)}${dragClass(drag)}`}
        isConnectable={allow}
        isConnectableStart={allow}
        isConnectableEnd={allow}
        data-incompatible={drag === "incompatible" ? "true" : "false"}
      />
    </div>
  )
}

/**
 * Flow in-port (`do`): handle on the left edge. A join shows a muted `(join)` suffix.
 * @category App
 */
export function FlowInPort({
  port,
  join = false,
  connectable = false,
}: {
  port: FlowPortSpec
  join?: boolean
  connectable?: boolean
}) {
  return (
    <div className="ecp-port-cell ecp-port-cell--in" data-flow-port={port.id}>
      <Handle
        type="target"
        position={Position.Left}
        id={port.id}
        className="ecp-rf-handle ecp-rf-handle--flow ecp-rf-handle--flow-plain ecp-rf-handle--input"
        isConnectable={connectable}
        isConnectableStart={connectable}
        isConnectableEnd={connectable}
      />
      <span className="ecp-flow-label ecp-flow-label--plain">
        {port.label}
        {join ? <span className="ecp-flow-join"> (join)</span> : null}
      </span>
    </div>
  )
}

/**
 * Flow out-port (`then`, `else`, `each`, `path N`): label then handle on the right edge.
 * @category App
 */
export function FlowOutPort({
  port,
  connectable = false,
}: {
  port: FlowPortSpec
  connectable?: boolean
}) {
  return (
    <div className="ecp-port-cell ecp-port-cell--out" data-flow-port={port.id}>
      <span className={`ecp-flow-label ecp-flow-label--${port.tone}`}>{port.label}</span>
      <Handle
        type="source"
        position={Position.Right}
        id={port.id}
        className={`ecp-rf-handle ecp-rf-handle--flow ecp-rf-handle--flow-${port.tone} ecp-rf-handle--output`}
        isConnectable={connectable}
        isConnectableStart={connectable}
        isConnectableEnd={connectable}
      />
    </div>
  )
}
