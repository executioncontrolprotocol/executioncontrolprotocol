import type { CSSProperties, ReactNode } from "react"
import { flowPortsForNode } from "../../graph/flow-handles.js"
import { dataSectionHeight, flowSectionHeight, nodeBodyMetrics } from "../../graph/node-body-metrics.js"
import type { ReactFlowNode, ReactFlowPort } from "../../graph/types.js"
import { DragInputPort, DragOutputPort } from "./drag-port.js"
import { FlowInPort, FlowOutPort } from "./ports.js"

/** Border family of a node card. @category App */
export type NodeCardTone = "step" | "control" | "loop" | "io"

/**
 * Card frame of a node body: fixed size from {@link nodeBodyMetrics}, slate or indigo border.
 * @category App
 */
export function NodeCard({
  node,
  tone,
  className,
  children,
  ...attrs
}: {
  node: Pick<ReactFlowNode, "type" | "data">
  tone: NodeCardTone
  className?: string
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const metrics = nodeBodyMetrics(node)
  const style: CSSProperties = { width: metrics.width, height: metrics.height }
  return (
    <div {...attrs} className={`ecp-node-card ecp-node-card--${tone}${className ? ` ${className}` : ""}`} style={style}>
      <div className="ecp-node-inner">{children}</div>
    </div>
  )
}

/**
 * Title, capability line and one definition line (the top block of every node body).
 * @category App
 */
export function NodeHeader({
  title,
  capability,
  capabilityTitle,
  capabilityTone,
  definition,
  chips,
  corner,
  titleTooltip,
}: {
  title: ReactNode
  /** Tooltip for the title line when `title` is not a plain string. */
  titleTooltip?: string
  capability: string
  capabilityTitle?: string
  capabilityTone?: "default" | "loop"
  definition?: string
  chips?: ReactNode
  corner?: ReactNode
}) {
  const titleTitle = typeof title === "string" ? title : titleTooltip
  return (
    <div className="ecp-node-header" data-testid="ecp-node-header">
      <div className="ecp-node-title" title={titleTitle}>
        {title}
      </div>
      <div
        className={`ecp-node-capability${capabilityTone === "loop" ? " ecp-node-capability--loop" : ""}`}
        title={capabilityTitle ?? capability}
      >
        {capability}
      </div>
      <div className="ecp-node-definition" title={definition}>
        {definition ?? ""}
      </div>
      {chips ? <div className="ecp-node-chips">{chips}</div> : null}
      {corner ? <div className="ecp-node-corner">{corner}</div> : null}
    </div>
  )
}

/**
 * FLOW section: `do` on the left, the outs on the right, one row per port.
 * @category App
 */
export function FlowSection({
  nodeId,
  node,
  join,
  connectable,
}: {
  nodeId: string
  node: Pick<ReactFlowNode, "type" | "data">
  join: boolean
  connectable: boolean
}) {
  const { ins, outs } = flowPortsForNode(node)
  const rows = Math.max(ins.length, outs.length, 1)
  return (
    <div
      className="ecp-node-section ecp-node-section--flow"
      data-testid={`ecp-flow-${nodeId}`}
      style={{ height: flowSectionHeight(rows) }}
    >
      <span className="ecp-node-section-label">FLOW</span>
      {Array.from({ length: rows }, (_, i) => (
        <div className="ecp-port-row" key={`flow-${i}`}>
          {ins[i] ? <FlowInPort port={ins[i]} join={join} connectable={connectable} /> : <span className="ecp-port-cell ecp-port-cell--in" />}
          {outs[i] ? <FlowOutPort port={outs[i]} connectable={connectable} /> : null}
        </div>
      ))}
    </div>
  )
}

/**
 * DATA section: inputs on the left, outputs on the right, one row per pair. Omitted when there are no data rows.
 * @category App
 */
export function DataSection({
  nodeId,
  inputs,
  outputs,
  connectable,
  inputConnectable,
  outputConnectable,
  targets,
  sources,
}: {
  nodeId: string
  inputs: readonly ReactFlowPort[]
  outputs: readonly ReactFlowPort[]
  connectable: boolean
  inputConnectable?: boolean
  outputConnectable?: boolean
  targets: ReadonlySet<string>
  sources: ReadonlySet<string>
}) {
  const rows = Math.max(inputs.length, outputs.length)
  if (rows === 0) return null
  return (
    <div
      className="ecp-node-section ecp-node-section--data"
      data-testid={`ecp-data-${nodeId}`}
      style={{ height: dataSectionHeight(rows) }}
    >
      <span className="ecp-node-section-label">DATA</span>
      {Array.from({ length: rows }, (_, i) => {
        const input = inputs[i]
        const output = outputs[i]
        return (
          <div className="ecp-port-row" key={`data-${i}`}>
            {input ? (
              <DragInputPort
                nodeId={nodeId}
                port={input}
                connected={input.binding === "ref" || targets.has(input.id)}
                connectable={inputConnectable ?? connectable}
              />
            ) : null}
            {output ? (
              <DragOutputPort
                nodeId={nodeId}
                port={output}
                connected={sources.has(output.id)}
                connectable={outputConnectable ?? connectable}
              />
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
