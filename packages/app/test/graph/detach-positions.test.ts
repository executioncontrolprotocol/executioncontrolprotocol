import type { ExecutionManifest, Node } from "@executioncontrolprotocol/protocol"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  deleteFlow,
  deleteParallelLine,
  executionToReactFlow,
  flowEdges,
  nodeIdsNewlyDetached,
  positionOverridesAfterStructuralEdit,
  positionOverridesForNodeIds,
} from "../../src/graph/index.js"
import type { ReactFlowEdge } from "../../src/graph/types.js"

const echo = "@executioncontrolprotocol/test.echo"
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")

function step(id: string): Node {
  return { id, uses: echo, as: id.replace(/-/g, "_") }
}

function manifest(steps: Node[], extra: Partial<ExecutionManifest> = {}): ExecutionManifest {
  return { schema: "@executioncontrolprotocol.execution", version: "2.0", steps, ...extra } as ExecutionManifest
}

describe("detach position helpers", () => {
  it("lists ids detached by a join flow-line delete", () => {
    const base = manifest([
      { type: "if", id: "g", expression: "true", then: [step("yes")], else: [step("no")] },
      step("join"),
      step("tail"),
    ])
    const edge = flowEdges(base).find((entry) => entry.data.joinTarget)!
    const result = deleteFlow(base, edge)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect([...nodeIdsNewlyDetached(base, result.manifest)].sort()).toEqual(["join", "tail"])
  })

  it("lists nested ids under a control node moved to detached", () => {
    const base = manifest([
      step("a"),
      {
        type: "if",
        id: "inner",
        expression: "true",
        then: [step("child")],
      },
      step("tail"),
    ])
    const edge = flowEdges(base).find((entry) => entry.target === "inner")!
    const result = deleteFlow(base, edge)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect([...nodeIdsNewlyDetached(base, result.manifest)].sort()).toEqual(["child", "inner", "tail"])
  })

  it("captures on-screen positions for detached ids", () => {
    const base = manifest([step("a"), step("b")])
    const edge = flowEdges(base).find((entry) => entry.target === "b")!
    const document = executionToReactFlow(base)
    document.nodes.find((node) => node.id === "b")!.position = { x: 400, y: 220 }
    const preview = deleteFlow(base, edge)
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    const overrides = positionOverridesAfterStructuralEdit(base, preview.manifest, document, {})
    expect(overrides.b).toEqual({ x: 400, y: 220 })
  })

  it("covers parallel path removal", () => {
    const base = manifest([
      {
        type: "parallel",
        id: "p",
        paths: [[step("left")], [step("right")]],
      },
      step("after"),
    ])
    const result = deleteParallelLine(base, "p", 1)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect([...nodeIdsNewlyDetached(base, result.manifest)]).toEqual(["right"])
    const document = executionToReactFlow(base)
    const pin = positionOverridesForNodeIds(document, ["right"])
    expect(pin.right).toBeDefined()
  })

  it("matches nested-foreach pick to ship detach suffix", () => {
    const nested = JSON.parse(
      readFileSync(path.join(repoRoot, "examples/patterns/nested-foreach-branch.ecp.json"), "utf8"),
    ) as ExecutionManifest
    const pickToShip = flowEdges(nested).find(
      (edge) => edge.source === "pick" && edge.target === "ship",
    ) as ReactFlowEdge | undefined
    expect(pickToShip).toBeDefined()
    const result = deleteFlow(nested, pickToShip!)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.detached?.map((node) => node.id)).toEqual(["ship"])
  })
})