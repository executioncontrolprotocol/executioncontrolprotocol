import type { NodeProps } from "@xyflow/react"
import type { ReactFlowIoData } from "../../graph/index.js"
import { DataSection, FlowSection, NodeCard, NodeHeader } from "./node-body.js"

/**
 * Data for {@link EcpIoNode}.
 * @category App
 */
export interface EcpIoNodeData extends ReactFlowIoData {
  /** When true, ports accept connection gestures. */
  dataConnectable?: boolean
  /** True when this node's `do` is the join of an `if` or `parallel` (Outputs as the root join). */
  flowJoinTarget?: boolean
  /** Input port ids with an incoming data edge. */
  connectedTargetHandles?: string[]
  /** Output port ids with an outgoing data edge. */
  connectedSourceHandles?: string[]
}

/**
 * Projected Inputs (`execution.accepts`: `then` out, data out) or Outputs (`execution.returns`: `do` in, data in).
 * @category App
 */
export function EcpIoNode({ id, data }: NodeProps) {
  const io = data as unknown as EcpIoNodeData
  const connectable = io.dataConnectable ?? false
  const targets = new Set(io.connectedTargetHandles ?? [])
  const sources = new Set(io.connectedSourceHandles ?? [])
  const flowNode = { type: "ecp-io" as const, data: io }
  return (
    <NodeCard
      node={flowNode}
      tone="io"
      className="ecp-rf-node ecp-rf-node--io"
      data-testid={`ecp-io-${io.kind}`}
      data-node-id={id}
    >
      <NodeHeader title={io.label} capability={`execution ${io.kind === "accepts" ? "inputs" : "outputs"}`} />
      <FlowSection nodeId={id} node={flowNode} join={io.flowJoinTarget === true} connectable={false} />
      <DataSection
        nodeId={id}
        inputs={io.inputs}
        outputs={io.outputs}
        connectable={connectable}
        inputConnectable={false}
        outputConnectable={connectable && io.kind === "accepts"}
        targets={targets}
        sources={sources}
      />
    </NodeCard>
  )
}
