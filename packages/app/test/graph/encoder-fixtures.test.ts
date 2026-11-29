import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import { executionToReactFlow, extractDataEdges, flowEdges, walkManifestPlacements } from "../../src/graph/index.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const validDir = path.resolve(here, "../../../../fixtures/manifests/valid")
const examplesDir = path.resolve(here, "../../../../examples")
const validNames = readdirSync(validDir).filter((name) => name.endsWith(".ecp.json")).sort()

function listExampleEcpFiles(dir: string, prefix = ""): string[] {
  const names = readdirSync(dir).sort()
  const out: string[] = []
  for (const name of names) {
    const rel = prefix ? `${prefix}/${name}` : name
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) out.push(...listExampleEcpFiles(full, rel))
    else if (name.endsWith(".ecp.json")) out.push(rel)
  }
  return out
}

const exampleNames = listExampleEcpFiles(examplesDir)

function loadValid(name: string): ExecutionManifest {
  return JSON.parse(readFileSync(path.join(validDir, name), "utf8")) as ExecutionManifest
}

function loadExample(rel: string): ExecutionManifest {
  return JSON.parse(readFileSync(path.join(examplesDir, rel), "utf8")) as ExecutionManifest
}

const NODE_TYPES = new Set(["ecp-step", "ecp-io", "ecp-loop", "ecp-if", "ecp-parallel"])

function assertEncoded(manifest: ExecutionManifest): void {
  const doc = executionToReactFlow(manifest)
  expect(doc.nodes.length).toBeGreaterThan(0)
  expect(doc.nodes.every((node) => NODE_TYPES.has(node.type))).toBe(true)
  expect(doc.edges.every((edge) => edge.data.kind === "data" || edge.data.kind === "flow")).toBe(true)
  const ids = new Set(doc.nodes.map((node) => node.id))
  expect(doc.edges.every((edge) => ids.has(edge.source) && ids.has(edge.target))).toBe(true)
  const flow = doc.edges.filter((edge) => edge.data.kind === "flow").map((edge) => edge.id)
  expect(flow).toEqual(flowEdges(manifest).map((edge) => edge.id))
  expect(new Set(doc.edges.map((edge) => edge.id)).size).toBe(doc.edges.length)
}

describe("executionToReactFlow fixture sweep", () => {
  it.each(validNames)("valid %s encodes data branches and derived flow lines", (name) => {
    const manifest = loadValid(name)
    assertEncoded(manifest)
    const walked = walkManifestPlacements(manifest.steps ?? [])
    expect(walked.placements.length).toBeGreaterThan(0)
    expect(extractDataEdges(manifest.steps ?? [], new Set()).length).toBeGreaterThanOrEqual(0)
  })

  it.each(exampleNames)("example %s encodes data branches and derived flow lines", (rel) => {
    const manifest = loadExample(rel)
    assertEncoded(manifest)
    walkManifestPlacements(manifest.steps ?? [])
    extractDataEdges(manifest.steps ?? [], new Set())
  })
})
