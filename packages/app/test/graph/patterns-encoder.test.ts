import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import {
  executionToReactFlow,
  flowEdges,
  LOOP_INDEX_HANDLE,
  LOOP_ITEM_HANDLE,
  LOOP_ITEMS_HANDLE,
  setLoopField,
  removeStructure,
  unwrapStructure,
  wrapSteps,
  STRUCTURE_EDIT_EMPTY_STEPS,
} from "../../src/graph/index.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const patternsDir = path.resolve(here, "../../../../examples/patterns")
const patternNames = readdirSync(patternsDir).filter((name) => name.endsWith(".ecp.json")).sort()

function load(name: string): ExecutionManifest {
  return JSON.parse(readFileSync(path.join(patternsDir, name), "utf8")) as ExecutionManifest
}

describe("executionToReactFlow pattern examples", () => {
  it.each(patternNames)("%s encodes data branches and derived flow lines only", (name) => {
    const manifest = load(name)
    const doc = executionToReactFlow(manifest)
    expect(doc.nodes.length).toBeGreaterThan(0)
    expect(doc.edges.every((e) => e.data.kind === "data" || e.data.kind === "flow")).toBe(true)
    expect(doc.edges.filter((e) => e.data.kind === "flow").map((e) => e.id)).toEqual(flowEdges(manifest).map((e) => e.id))
    expect(doc.nodes.every((n) => ["ecp-step", "ecp-io", "ecp-loop", "ecp-if", "ecp-parallel"].includes(n.type))).toBe(true)
  })

  it("for loop exposes count but not item ports", () => {
    const doc = executionToReactFlow(load("loop-for.ecp.json"))
    const loop = doc.nodes.find((n) => n.type === "ecp-loop")
    expect(loop).toBeDefined()
    const data = loop!.data as { inputs: Array<{ id: string }>; outputs: Array<{ id: string }> }
    expect(data.inputs.some((p) => p.id === LOOP_ITEMS_HANDLE)).toBe(false)
    expect(data.outputs.some((p) => p.id === LOOP_ITEM_HANDLE)).toBe(false)
    expect(data.inputs.some((p) => p.id === "count")).toBe(true)
    expect(data.outputs.some((p) => p.id === LOOP_INDEX_HANDLE)).toBe(true)
  })

  it("nested-foreach-branch has one node per structure and no end markers or tunnels", () => {
    const doc = executionToReactFlow(load("nested-foreach-branch.ecp.json"))
    const loops = doc.nodes.filter((n) => n.type === "ecp-loop")
    expect(loops.length).toBeGreaterThan(0)
    const ids = doc.nodes.map((n) => n.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.some((id) => id.startsWith("end:") || id.startsWith("ecp:tunnel:"))).toBe(false)
  })

  it("nested-parallel renders parallel start nodes", () => {
    const doc = executionToReactFlow(load("nested-parallel.ecp.json"))
    expect(doc.nodes.filter((n) => n.type === "ecp-parallel").length).toBeGreaterThan(0)
  })
})

describe("structure-edit loop panel fields", () => {
  const base: ExecutionManifest = {
    schema: "@executioncontrolprotocol.execution",
    version: "2.0",
    steps: [
      {
        type: "loop",
        id: "L",
        mode: "for",
        as: "i",
        input: { count: 3 },
        steps: [{ id: "S", uses: "@executioncontrolprotocol/test.echo", input: { value: "x" }, mode: "replace" }],
      },
    ],
  }

  it("setLoopField updates known fields and rejects unknown", () => {
    expect(setLoopField(base, "L", "as", "round").ok).toBe(true)
    expect(setLoopField(base, "L", "mode", "forEach").ok).toBe(true)
    expect(setLoopField(base, "missing", "as", "i")).toMatchObject({ ok: false })
    expect(setLoopField(base, "L", "bad", 1)).toMatchObject({ ok: false })
  })

  it("removeStructure and unwrapStructure on a wrapped if", () => {
    const flat: ExecutionManifest = {
      schema: "@executioncontrolprotocol.execution",
      version: "2.0",
      steps: [
        { id: "A", uses: "@executioncontrolprotocol/test.echo", input: { value: "a" } },
        { id: "B", uses: "@executioncontrolprotocol/test.echo", input: { value: "b" } },
      ],
    }
    const wrapped = wrapSteps(flat, ["A"], "if")
    expect(wrapped.ok).toBe(true)
    if (!wrapped.ok) return
    const ifId = wrapped.manifest.steps[0]!.id
    expect(unwrapStructure(wrapped.manifest, ifId).ok).toBe(true)
    const twoStepIf = wrapSteps(flat, ["A", "B"], "if")
    expect(twoStepIf.ok).toBe(true)
    if (twoStepIf.ok) {
      const id = twoStepIf.manifest.steps[0]!.id
      expect(removeStructure(twoStepIf.manifest, id)).toMatchObject({ ok: false, reason: STRUCTURE_EDIT_EMPTY_STEPS })
    }
  })
})