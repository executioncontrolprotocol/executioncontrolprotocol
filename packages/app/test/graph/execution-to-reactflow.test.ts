import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import {
  executionToReactFlow,
  EXECUTION_ACCEPTS_NODE_ID,
  EMPTY_INPUT_PORT_ID,
  flowEdges,
  joinTargetIds,
  LOOP_ITEMS_HANDLE,
} from "../../src/graph/index.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const patternsDir = path.resolve(here, "../../../../examples/patterns")
const patternNames = readdirSync(patternsDir).filter((name) => name.endsWith(".ecp.json")).sort()

function loadPattern(name: string): ExecutionManifest {
  return JSON.parse(readFileSync(path.join(patternsDir, name), "utf8")) as ExecutionManifest
}

describe("executionToReactFlow", () => {
  it.each(patternNames)("%s publishes data branches and derived flow lines only", (name) => {
    const doc = executionToReactFlow(loadPattern(name))
    expect(doc.nodes.length).toBeGreaterThan(0)
    expect(doc.edges.every((edge) => edge.data.kind === "data" || edge.data.kind === "flow")).toBe(true)
  })

  it("encodes the branch pattern with an if node, data edges and flow lines", () => {
    const doc = executionToReactFlow(loadPattern("branch.ecp.json"))
    expect(doc.nodes.some((n) => n.type === "ecp-if" && n.id === "by-tier")).toBe(true)
    expect(doc.edges.some((e) => e.data.kind === "data" && e.target === "start" && e.source === EXECUTION_ACCEPTS_NODE_ID)).toBe(true)
    // Flow lines never land on a data handle and data lines never land on a flow handle.
    for (const edge of doc.edges) {
      const flow = edge.data.kind === "flow"
      expect(String(edge.targetHandle).startsWith("flow-")).toBe(flow)
    }
    expect(doc.edges.some((e) => e.source === "by-tier" && e.sourceHandle === "flow-then" && e.target === "gold-offer")).toBe(true)
    expect(doc.edges.some((e) => e.source === "by-tier" && e.sourceHandle === "flow-else" && e.target === "by-tier-silver")).toBe(true)
  })

  it("encodes the foreach loop as one node with an items port and a flow-each line", () => {
    const doc = executionToReactFlow(loadPattern("loop-foreach.ecp.json"))
    const loop = doc.nodes.find((n) => n.type === "ecp-loop")
    expect(loop).toBeDefined()
    expect(doc.edges.some((e) => e.data.kind === "data" && e.targetHandle === LOOP_ITEMS_HANDLE)).toBe(true)
    expect(doc.edges.some((e) => e.source === loop!.id && e.sourceHandle === "flow-each" && e.target === "greet")).toBe(true)
    expect(doc.nodes.some((n) => n.id.startsWith("end:"))).toBe(false)
  })

  it("encodes parallel with one flow path line per path", () => {
    const doc = executionToReactFlow(loadPattern("parallel.ecp.json"))
    const parallel = doc.nodes.find((n) => n.type === "ecp-parallel")
    expect(parallel).toBeDefined()
    const handles = doc.edges.filter((e) => e.source === parallel!.id).map((e) => e.sourceHandle)
    expect(handles).toEqual(["flow-path-1", "flow-path-2", "flow-path-3"])
    expect(doc.nodes.some((n) => n.type === "ecp-tunnel" || n.type === "ecp-end")).toBe(false)
  })

  it.each(patternNames)("%s has only the five node types, unique ids, and no tunnels or end markers", (name) => {
    const doc = executionToReactFlow(loadPattern(name))
    for (const node of doc.nodes) {
      expect(["ecp-step", "ecp-io", "ecp-loop", "ecp-if", "ecp-parallel"]).toContain(node.type)
      expect(node.id.startsWith("ecp:tunnel:") || node.id.startsWith("end:")).toBe(false)
    }
    expect(new Set(doc.nodes.map((n) => n.id)).size).toBe(doc.nodes.length)
  })

  it.each(patternNames)("%s flags exactly the join targets of flowEdges on the nodes", (name) => {
    const manifest = loadPattern(name)
    const doc = executionToReactFlow(manifest)
    const joins = joinTargetIds(flowEdges(manifest))
    for (const node of doc.nodes) {
      const flagged = (node.data as { flowJoinTarget?: boolean }).flowJoinTarget === true
      expect(flagged, node.id).toBe(joins.has(node.id))
    }
  })

  it("branch pattern: both sides of the first if are on the document and the if has no join before done", () => {
    const doc = executionToReactFlow(loadPattern("branch.ecp.json"))
    const ids = doc.nodes.map((n) => n.id)
    expect(ids).toEqual(expect.arrayContaining(["by-tier", "gold-offer", "by-tier-silver", "silver-offer", "default-offer", "done"]))
    const joinTargets = joinTargetIds(flowEdges(loadPattern("branch.ecp.json")))
    expect(joinTargets).toEqual(new Set(["done"]))
  })

  it("places every node of a pattern at distinct positions", () => {
    for (const name of patternNames) {
      const doc = executionToReactFlow(loadPattern(name))
      const seen = new Set(doc.nodes.map((n) => `${n.position.x}:${n.position.y}`))
      expect(seen.size, name).toBe(doc.nodes.length)
    }
  })

  it("if-in-loop ship merge port shows two branches; notify input is array across loop", () => {
    const doc = executionToReactFlow(loadPattern("if-in-loop.ecp.json"))
    const ship = doc.nodes.find((n) => n.id === "ship")!
    const shipData = ship.data as { inputs: Array<{ id: string; refBranchCount?: number }> }
    const pickPort = shipData.inputs.find((p) => p.id === "value")
    expect(pickPort?.refBranchCount).toBe(2)
    const notify = doc.nodes.find((n) => n.id === "notify")!
    const notifyPort = (notify.data as { inputs: Array<{ id: string; typeLabel: string }> }).inputs.find(
      (p) => p.id === "value",
    )
    expect(notifyPort?.typeLabel).toMatch(/\[\]$/)
  })

  it("merge list ref on a step input sets refBranchCount on the port", () => {
    const manifest: ExecutionManifest = {
      schema: "@executioncontrolprotocol.execution",
      version: "2.0",
      steps: [
        {
          id: "reader",
          uses: "@executioncontrolprotocol/test.echo",
          input: { value: { $ref: ["state.a", "state.b"] } },
        },
      ],
    }
    const doc = executionToReactFlow(manifest)
    const port = (doc.nodes.find((n) => n.id === "reader")!.data as { inputs: Array<{ refBranchCount?: number }> }).inputs[0]
    expect(port?.refBranchCount).toBe(2)
  })

  it("if with a missing else still draws an else line and no end markers", () => {
    const manifest: ExecutionManifest = {
      schema: "@executioncontrolprotocol.execution",
      version: "2.0",
      steps: [
        { type: "if", id: "solo", expression: "true", then: [{ id: "t", uses: "@executioncontrolprotocol/test.echo", input: { value: "x" } }] },
        { id: "after", uses: "@executioncontrolprotocol/test.echo", input: { value: "y" } },
      ],
    }
    const doc = executionToReactFlow(manifest)
    expect(doc.edges.some((e) => e.source === "solo" && e.sourceHandle === "flow-else" && e.target === "after")).toBe(true)
    expect(doc.nodes.some((n) => n.id.startsWith("end:") || n.id.startsWith("ecp:tunnel:"))).toBe(false)
    const after = doc.nodes.find((n) => n.id === "after")!
    expect((after.data as { flowJoinTarget?: boolean }).flowJoinTarget).toBe(true)
  })

  it("if and parallel control nodes include an empty input port", () => {
    const doc = executionToReactFlow(loadPattern("branch.ecp.json"))
    const gate = doc.nodes.find((n) => n.id === "by-tier")
    const inputs = (gate!.data as { inputs: Array<{ id: string }> }).inputs
    expect(inputs.some((port) => port.id === EMPTY_INPUT_PORT_ID)).toBe(true)
  })

  it("transform steps show an empty port when capability metadata says script step", () => {
    const manifest: ExecutionManifest = {
      schema: "@executioncontrolprotocol.execution",
      version: "2.0",
      steps: [
        {
          id: "xf",
          uses: "@executioncontrolprotocol/core.transform",
          accepts: { type: "object", properties: { a: { type: "string" } } },
          script: { lang: "js", source: "return input" },
        },
      ],
    }
    const doc = executionToReactFlow(manifest, {
      capabilityMeta: { "@executioncontrolprotocol/core.transform": { contract: "step", code: "script" } },
    })
    const inputs = (doc.nodes.find((n) => n.id === "xf")!.data as { inputs: Array<{ id: string }> }).inputs
    expect(inputs.some((port) => port.id === EMPTY_INPUT_PORT_ID)).toBe(true)
  })

  it("literal-only steps have no data edges but still have flow lines", () => {
    const manifest = loadPattern("branch.ecp.json")
    const doc = executionToReactFlow(manifest)
    const literalOnly = doc.nodes.find((n) => n.id === "gold-offer")!
    const touching = doc.edges.filter((e) => e.source === literalOnly.id || e.target === literalOnly.id)
    expect(touching.length).toBeGreaterThan(0)
    expect(touching.every((e) => e.data.kind === "flow")).toBe(true)
  })
})