import { copyFileSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import { executionToReactFlow } from "../../src/graph/index.js"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { appUrl, startAppHarness, type AppE2eHarness } from "./support.js"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const nestedParallelSource = path.join(repoRoot, "examples/patterns/nested-parallel.ecp.json")
const nestedForeachSource = path.join(repoRoot, "examples/patterns/nested-foreach-branch.ecp.json")
const ifInLoopSource = path.join(repoRoot, "examples/patterns/if-in-loop.ecp.json")

test.describe("Graph nodes (no structural edge labels)", () => {
  test.describe.configure({ mode: "serial" })

  let harness: AppE2eHarness
  let nestedParallelPath: string
  let nestedForeachPath: string
  let ifInLoopPath: string

  test.beforeAll(async () => {
    harness = await startAppHarness()
    nestedParallelPath = path.join(harness.workDir, "nested-parallel.ecp.json")
    nestedForeachPath = path.join(harness.workDir, "nested-foreach-branch.ecp.json")
    ifInLoopPath = path.join(harness.workDir, "if-in-loop.ecp.json")
    copyFileSync(nestedParallelSource, nestedParallelPath)
    copyFileSync(nestedForeachSource, nestedForeachPath)
    copyFileSync(ifInLoopSource, ifInLoopPath)
  })

  test.afterAll(async () => {
    await harness.stop()
  })

  async function open(page: Page, manifestPath: string): Promise<void> {
    await page.goto(appUrl(harness.baseUrl, harness.token, { open: manifestPath, dir: harness.workDir }))
    await expect(page.getByTestId("workspace")).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-version", /.+/, { timeout: 30_000 })
  }

  test("nested parallel draws flow lines, with no rail, tunnels or end markers", async ({ page }) => {
    await open(page, nestedParallelPath)
    const manifest = JSON.parse(readFileSync(nestedParallelSource, "utf8")) as ExecutionManifest
    const doc = executionToReactFlow(manifest)
    expect(doc.edges.every((edge) => edge.data.kind === "data" || edge.data.kind === "flow")).toBe(true)
    await expect(page.getByTestId("ecp-flow-edge-flow:work:flow-path-1:depth")).toBeAttached({ timeout: 15_000 })
    await expect(page.getByTestId("ecp-flow-edge-flow:work:flow-path-2:each-file")).toBeAttached()
    await expect(page.getByTestId("ecp-flow-edge-flow:file-checks:flow-path-2:scan")).toBeAttached()
    await expect(page.locator('[data-testid^="ecp-tunnel-"], [data-testid^="ecp-end-"], [data-testid="ecp-rail-layer"]')).toHaveCount(0)
  })

  test("nested foreach-branch draws each, then and join lines for the loop", async ({ page }) => {
    await open(page, nestedForeachPath)
    const flow = executionToReactFlow(JSON.parse(readFileSync(nestedForeachSource, "utf8")) as ExecutionManifest).edges.filter(
      (edge) => edge.data.kind === "flow",
    )
    expect(flow.some((edge) => edge.sourceHandle === "flow-each")).toBe(true)
    const each = flow.find((edge) => edge.sourceHandle === "flow-each")!
    await expect(page.getByTestId(`ecp-flow-edge-${each.id}`)).toBeAttached({ timeout: 15_000 })
    await expect(page.locator('[data-testid^="ecp-end-"]')).toHaveCount(0)
  })

  test("a step shows FLOW then DATA sections with its handles", async ({ page }) => {
    await open(page, ifInLoopPath)
    const ship = page.getByTestId("ecp-step-ship")
    await expect(ship).toBeVisible({ timeout: 15_000 })
    await expect(ship.getByTestId("ecp-flow-ship")).toContainText("do")
    await expect(ship.getByTestId("ecp-flow-ship")).toContainText("then")
    await expect(ship.getByTestId("ecp-data-ship")).toBeVisible()
    const flowBox = await ship.getByTestId("ecp-flow-ship").boundingBox()
    const dataBox = await ship.getByTestId("ecp-data-ship").boundingBox()
    expect(flowBox && dataBox).toBeTruthy()
    expect(flowBox!.y).toBeLessThan(dataBox!.y)
    // ship is a join target: its do handle is drawn as a join.
    await expect(ship.getByTestId("ecp-flow-ship")).toContainText("(join)")
  })

  test("if-in-loop: flow lines run from each if side to Ship; Ship merges both picks; Notify reads after the loop", async ({ page }) => {
    await open(page, ifInLoopPath)
    const manifest = JSON.parse(readFileSync(ifInLoopSource, "utf8")) as ExecutionManifest
    const doc = executionToReactFlow(manifest)
    const shipInputs = doc.edges.filter((edge) => edge.data.kind === "data" && edge.target === "ship")
    const pickSources = new Set(shipInputs.map((edge) => edge.source))
    expect(pickSources.has("pick-fast")).toBe(true)
    expect(pickSources.has("pick-standard")).toBe(true)
    const notifyFromShip = doc.edges.some(
      (edge) => edge.data.kind === "data" && edge.source === "ship" && edge.target === "notify",
    )
    expect(notifyFromShip).toBe(true)
    await expect(page.getByTestId("ecp-step-ship")).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId("ecp-step-notify")).toBeVisible()
    await expect(page.locator(".react-flow__edge").first()).toBeVisible({ timeout: 10_000 })
    const ids = await page.locator(".react-flow__edge").evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-id") ?? ""),
    )
    expect(ids).toEqual(
      expect.arrayContaining([
        "flow:express:flow-then:pick-fast",
        "flow:express:flow-else:pick-standard",
        "flow:pick-fast:flow-then:ship",
        "flow:pick-standard:flow-then:ship",
        "flow:each-order:flow-each:express",
        "flow:each-order:flow-then:notify",
      ]),
    )
    expect(ids.some((id) => id.includes("pick-fast") && id.includes("ship") && !id.startsWith("flow:"))).toBe(true)
    expect(ids.some((id) => id.includes("ship") && id.includes("notify") && !id.startsWith("flow:"))).toBe(true)
    // Side tints: green then, red else, indigo loop body; grey for the loop's own then.
    await expect(page.getByTestId("ecp-flow-edge-flow:express:flow-then:pick-fast")).toHaveAttribute("data-tint", "then")
    await expect(page.getByTestId("ecp-flow-edge-flow:express:flow-else:pick-standard")).toHaveAttribute("data-tint", "else")
    await expect(page.getByTestId("ecp-flow-edge-flow:pick-standard:flow-then:ship")).toHaveAttribute("data-tint", "else")
    await expect(page.getByTestId("ecp-flow-edge-flow:each-order:flow-each:express")).toHaveAttribute("data-tint", "loop")
    await expect(page.getByTestId("ecp-flow-edge-flow:each-order:flow-then:notify")).toHaveAttribute("data-tint", "sequence")
    // The then side sits above its if, the else side below it.
    const fast = await page.getByTestId("ecp-step-pick-fast").boundingBox()
    const standard = await page.getByTestId("ecp-step-pick-standard").boundingBox()
    const control = await page.getByTestId("ecp-if-express").boundingBox()
    expect(fast && standard && control).toBeTruthy()
    expect(fast!.y + fast!.height / 2).toBeLessThan(control!.y + control!.height / 2)
    expect(standard!.y + standard!.height / 2).toBeGreaterThan(control!.y + control!.height / 2)
    const shipPort = page.getByTestId("ecp-step-ship").getByText(/value.*\(2 branches\)/)
    await expect(shipPort).toBeVisible()
    const notifyPort = page.getByTestId("ecp-step-notify").getByText(/value:.*\[\]/)
    await expect(notifyPort).toBeVisible()
  })
})
