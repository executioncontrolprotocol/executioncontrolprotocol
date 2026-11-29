import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { validateExecution } from "../src/index.js"
import { manifestWithSteps } from "./manifest-helpers.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const invalidDir = path.resolve(here, "../../../fixtures/manifests/invalid")
const validDir = path.resolve(here, "../../../fixtures/manifests/valid")
const validNames = readdirSync(validDir).filter((name) => name.endsWith(".ecp.json")).sort()

function stubCapability(id: string) {
  return {
    id,
    plugin: id.split(".")[0] ?? id,
    package: id.split(".")[0] ?? id,
    pluginVersion: "0.0.0",
    summary: "",
    description: "",
    useCases: [],
    projections: [],
    accepts: { type: "object" },
    returns: { type: "object" },
  }
}

const echoCapability = stubCapability("@executioncontrolprotocol/test.echo")
const validationCapabilities = [
  echoCapability,
  stubCapability("@executioncontrolprotocol/core.transform"),
  stubCapability("@executioncontrolprotocol/test.bounded"),
  stubCapability("@executioncontrolprotocol/test.stage"),
  stubCapability("@executioncontrolprotocol/anthropic.generate"),
  stubCapability("@executioncontrolprotocol/adobe-firefly-services.photoshop-actions"),
]

const graphInvalid = [
  "l2-if-empty-then",
  "schema-loop-ref-and-expr",
  "schema-loop-ref-neither",
  "schema-loop-foreach-maxrounds",
  "schema-loop-foreach-throttle",
  "schema-loop-while-collect",
  "schema-loop-concurrency-zero",
  "schema-maxrounds-zero",
  "ref-parallel-sibling",
  "ref-maybe-branch",
  "ref-maybe-missing",
  "commit-loop",
  "commit-parallel",
  "schema-until",
  "schema-when",
  "schema-type-foreach",
  "detached",
  "expr-syntax",
  "expr-async",
  "expr-two-params",
  "ref-unresolved",
  "schema-empty-steps",
  "returns-unresolved",
  "duplicate-id",
] as const

function loadManifest(name: string): ExecutionManifest {
  return JSON.parse(readFileSync(path.join(invalidDir, `${name}.ecp.json`), "utf8")) as ExecutionManifest
}

function loadExpected(name: string): Array<{ code: string; path: string; severity?: string }> {
  return JSON.parse(readFileSync(path.join(invalidDir, `${name}.expected.json`), "utf8"))
}

describe("graph model invalid manifests", () => {
  it.each(graphInvalid)("%s matches expected validation issues", async (name) => {
    const manifest = loadManifest(name)
    const expected = loadExpected(name)
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
    for (const issue of expected) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ code: issue.code, path: issue.path, severity: issue.severity ?? "error" }),
      )
    }
  })

  it("rejects parallel with fewer than two paths", async () => {
    const manifest = manifestWithSteps([
      {
        type: "parallel",
        id: "p",
        paths: [[{ id: "only", uses: echoCapability.id, input: { value: "x" } }]],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.path.includes("/paths"))).toBe(true)
  })

  it("rejects for loop without count", async () => {
    const manifest = manifestWithSteps([
      {
        type: "loop",
        id: "f",
        mode: "for",
        as: "i",
        steps: [{ id: "b", uses: echoCapability.id, input: { value: "x" } }],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.path.includes("/count"))).toBe(true)
  })

  it("rejects forEach without items or as", async () => {
    const manifest = manifestWithSteps([
      {
        type: "loop",
        id: "fe",
        mode: "forEach",
        steps: [],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
  })

  it("rejects if with both expression and script", async () => {
    const manifest = manifestWithSteps([
      {
        type: "if",
        id: "both",
        expression: "true",
        script: { source: "return true", lang: "js" },
        then: [{ id: "t", uses: echoCapability.id, input: { value: "t" } }],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
  })

  it("rejects nested step id collision across parallel paths", async () => {
    const manifest = manifestWithSteps([
      {
        type: "parallel",
        id: "p",
        paths: [
          [{ id: "dup", uses: echoCapability.id, input: { value: "a" } }],
          [{ id: "dup", uses: echoCapability.id, input: { value: "b" } }],
        ],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
    expect(result.issues.length).toBeGreaterThan(0)
  })

  it.each(
    validNames.filter(
      (name) =>
        !name.startsWith("script-") &&
        name !== "localize-banner.ecp.json" &&
        name !== "loop-foreach.ecp.json" &&
        name !== "markers.ecp.json",
    ),
  )("valid fixture %s has no validation errors", async (name) => {
    const manifest = JSON.parse(readFileSync(path.join(validDir, name), "utf8")) as ExecutionManifest
    const result = await validateExecution(manifest, { capabilities: validationCapabilities })
    expect(result.issues.filter((issue) => issue.severity === "error")).toEqual([])
  })

  it("rejects parallel maxConcurrency below one", async () => {
    const manifest = manifestWithSteps([
      {
        type: "parallel",
        id: "p",
        maxConcurrency: 0,
        paths: [
          [{ id: "a", uses: echoCapability.id, input: { value: "a" } }],
          [{ id: "b", uses: echoCapability.id, input: { value: "b" } }],
        ],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path?.includes("maxConcurrency"))).toBe(true)
  })

  it("rejects forEach loop with throttle", async () => {
    const manifest = manifestWithSteps([
      {
        type: "loop",
        mode: "forEach",
        id: "fe",
        as: "row",
        input: { items: { $ref: "state.rows" } },
        throttle: 1,
        steps: [],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
  })

  it("rejects retired if as and parallel pass-through at the schema with a suggestion", async () => {
    const removedSuggestion = "if and parallel no longer pass values through; read the source output."
    const cases: Array<{ steps: ExecutionManifest["steps"]; path: string }> = [
      {
        steps: [
          {
            type: "if",
            id: "g",
            expression: "true",
            as: "ctx",
            then: [{ id: "t", uses: echoCapability.id, input: { value: "t" } }],
          },
        ],
        path: "/steps/0/as",
      },
      {
        steps: [
          {
            type: "parallel",
            id: "p",
            as: "ctx",
            paths: [
              [{ id: "a", uses: echoCapability.id, input: { value: "a" } }],
              [{ id: "b", uses: echoCapability.id, input: { value: "b" } }],
            ],
          },
        ],
        path: "/steps/0/as",
      },
      {
        steps: [
          {
            type: "parallel",
            id: "p",
            accepts: { type: "object" },
            paths: [
              [{ id: "a", uses: echoCapability.id, input: { value: "a" } }],
              [{ id: "b", uses: echoCapability.id, input: { value: "b" } }],
            ],
          },
        ],
        path: "/steps/0/accepts",
      },
      {
        steps: [
          {
            type: "parallel",
            id: "p",
            input: { q: { $ref: "state.q" } },
            paths: [
              [{ id: "a", uses: echoCapability.id, input: { value: "a" } }],
              [{ id: "b", uses: echoCapability.id, input: { value: "b" } }],
            ],
          },
        ],
        path: "/steps/0/input",
      },
    ]
    for (const { steps, path } of cases) {
      const result = await validateExecution(manifestWithSteps(steps), { capabilities: [echoCapability] })
      const hit = result.issues.find((issue) => issue.path === path)
      expect(hit).toMatchObject({ suggestions: [removedSuggestion] })
      expect(hit?.code).toBe("ECP_MANIFEST_INVALID")
    }
  })

  it("gives no pass-through suggestion for other unknown properties", async () => {
    const onIf = await validateExecution(
      manifestWithSteps([
        { type: "if", id: "g", expression: "true", foo: 1, then: [{ id: "t", uses: echoCapability.id, input: { value: "t" } }] } as never,
      ]),
      { capabilities: [echoCapability] },
    )
    const ifHit = onIf.issues.find((issue) => issue.path === "/steps/0/foo")
    expect(ifHit?.code).toBe("ECP_MANIFEST_INVALID")
    expect(ifHit?.suggestions ?? []).toEqual([])
    const atRoot = await validateExecution(
      { ...manifestWithSteps([{ id: "t", uses: echoCapability.id, input: { value: "t" } }]), as: "x" } as never,
      { capabilities: [echoCapability] },
    )
    const rootHit = atRoot.issues.find((issue) => issue.path === "/as")
    expect(rootHit?.code).toBe("ECP_MANIFEST_INVALID")
    expect(rootHit?.suggestions ?? []).toEqual([])
  })

  it("still accepts if accepts and input and a parallel with only paths", async () => {
    const validIf = await validateExecution(
      {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        execution: {
          accepts: { type: "object", properties: { n: { type: "number" } }, required: ["n"] },
        },
        steps: [
          {
            type: "if",
            id: "g",
            accepts: { type: "object", properties: { n: { type: "number" } } },
            input: { n: { $ref: "state.n" } },
            expression: "input.n > 0",
            then: [{ id: "t", uses: echoCapability.id, input: { value: { $ref: "state.n" } } }],
          },
        ],
      },
      { capabilities: [echoCapability] },
    )
    expect(validIf.issues.filter((issue) => issue.severity === "error")).toEqual([])
    const parallelOnly = await validateExecution(
      manifestWithSteps([
        {
          type: "parallel",
          id: "p",
          paths: [
            [{ id: "a", uses: echoCapability.id, input: { value: "a" }, as: "a" }],
            [{ id: "b", uses: echoCapability.id, input: { value: "b" }, as: "b" }],
          ],
        },
      ]),
      { capabilities: [echoCapability] },
    )
    expect(parallelOnly.issues.filter((issue) => issue.severity === "error")).toEqual([])
  })

  it("rejects malformed if expression syntax", async () => {
    const manifest = manifestWithSteps([
      {
        type: "if",
        id: "g",
        expression: "(((",
        then: [{ id: "t", uses: echoCapability.id, input: { value: "t" } }],
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.issues.some((issue) => issue.code === "ECP_EXPR_INVALID")).toBe(true)
  })

  it("warns on unreachable returns properties", async () => {
    const manifest: ExecutionManifest = {
      schema: "@executioncontrolprotocol.execution",
      version: "2.0",
      execution: { returns: { type: "object", properties: { ghost: { type: "string" } } } },
      steps: [{ id: "only", uses: echoCapability.id, input: { value: "x" }, as: "only" }],
    }
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.issues.some((issue) => issue.code === "ECP_RETURNS_UNRESOLVED")).toBe(true)
  })

  it("rejects a capability step without uses", async () => {
    const manifest = manifestWithSteps([
      { id: "orphan", input: { value: "x" }, as: "orphan" } as ExecutionManifest["steps"][0],
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
  })

  it("rejects while loop mode, end, and maxRounds", async () => {
    const manifest = manifestWithSteps([
      {
        type: "loop",
        id: "w",
        mode: "while",
        maxRounds: 2,
        as: "i",
        input: { count: 1 },
        steps: [],
        end: { input: { repeat: false } },
      },
    ])
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path === "/steps/0/mode")).toBe(true)
  })

  it("accepts ref-maybe-loop when for count is zero", async () => {
    const manifest = JSON.parse(
      readFileSync(path.join(validDir, "ref-maybe-loop.ecp.json"), "utf8"),
    ) as ExecutionManifest
    const result = await validateExecution(manifest, { capabilities: [echoCapability] })
    expect(result.issues.filter((issue) => issue.severity === "error")).toEqual([])
  })
})
