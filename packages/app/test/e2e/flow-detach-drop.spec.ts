import { copyFileSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { flowEdges } from "../../src/graph/index.js"
import { appUrl, startAppHarness, selectFlowEdge, type AppE2eHarness } from "./support.js"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const nestedSource = path.join(repoRoot, "examples/patterns/nested-foreach-branch.ecp.json")

test.describe("Flow detach position and canvas drop", () => {
  test.describe.configure({ mode: "serial" })

  let harness: AppE2eHarness
  let manifestPath: string

  test.beforeAll(async () => {
    harness = await startAppHarness()
    manifestPath = path.join(harness.workDir, "flow-detach-drop.ecp.json")
    copyFileSync(nestedSource, manifestPath)
  })

  test.beforeEach(() => {
    copyFileSync(nestedSource, manifestPath)
  })

  test.afterAll(async () => {
    await harness.stop()
  })

  async function open(page: Page): Promise<void> {
    await page.goto(appUrl(harness.baseUrl, harness.token, { open: manifestPath, dir: harness.workDir }))
    await expect(page.getByTestId("workspace")).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-version", /.+/, { timeout: 30_000 })
  }

  async function flowTranslate(page: Page, nodeId: string): Promise<{ x: number; y: number } | null> {
    return page.evaluate((id) => {
      const el = document.querySelector(`.react-flow__node[data-id="${id}"]`) as HTMLElement | null
      if (!el) return null
      const match = /translate\(([-0-9.]+)px,\s*([-0-9.]+)px\)/.exec(el.style.transform)
      if (!match) return null
      return { x: Number.parseFloat(match[1]!), y: Number.parseFloat(match[2]!) }
    }, nodeId)
  }

  async function settledTranslate(page: Page, nodeId: string): Promise<{ x: number; y: number } | null> {
    let last = await flowTranslate(page, nodeId)
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await page.waitForTimeout(300)
      const next = await flowTranslate(page, nodeId)
      if (next && last && next.x === last.x && next.y === last.y) return next
      last = next
    }
    return last
  }

  function pickToShipEdgeId(manifest: ExecutionManifest): string {
    const edge = flowEdges(manifest).find((entry) => entry.source === "pick" && entry.target === "ship")
    if (!edge) throw new Error("pick to ship edge missing")
    return edge.id
  }

  test("detach keeps ship on screen with badge; undo restores", async ({ page }) => {
    await open(page)
    await expect(page.getByTestId("ecp-step-ship")).toBeVisible({ timeout: 15_000 })
    const before = await settledTranslate(page, "ship")
    expect(before).not.toBeNull()

    const edgeId = pickToShipEdgeId(JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest)
    await selectFlowEdge(page, edgeId)
    await page.keyboard.press("Delete")

    await expect.poll(() => {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest
      return parsed.detached?.some((node) => node.id === "ship") === true
    }).toBe(true)
    await expect(page.getByTestId("ecp-step-ship").getByText("disconnected")).toBeVisible()
    const after = await settledTranslate(page, "ship")
    expect(after).not.toBeNull()
    expect(Math.abs(after!.x - before!.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(2)

    await page.getByTestId("canvas-undo").click()
    await expect.poll(() => {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest
      return !parsed.detached
    }).toBe(true)
    const restored = await settledTranslate(page, "ship")
    expect(restored).not.toBeNull()
    expect(Math.abs(restored!.x - before!.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(restored!.y - before!.y)).toBeLessThanOrEqual(2)
  })

  /** Whether any stored position override in this browser pins `nodeId`. */
  async function hasPositionOverride(page: Page, nodeId: string): Promise<boolean> {
    return page.evaluate((id) => {
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)
        if (!key) continue
        try {
          const value = JSON.parse(localStorage.getItem(key) ?? "null") as unknown
          if (value && typeof value === "object" && id in (value as Record<string, unknown>)) return true
        } catch {
          // not a JSON entry
        }
      }
      return false
    }, nodeId)
  }

  test("reconnecting a detached node drops its pinned position", async ({ page }) => {
    await open(page)
    await expect(page.getByTestId("ecp-step-ship")).toBeVisible({ timeout: 15_000 })
    const edgeId = pickToShipEdgeId(JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest)
    await selectFlowEdge(page, edgeId)
    await page.keyboard.press("Delete")
    await expect.poll(() => hasPositionOverride(page, "ship")).toBe(true)

    // Draw the loop body's last node back to ship: ship rejoins the flow and lays out with it again.
    const source = page.locator('[data-testid="ecp-loop-batch-wait"] .react-flow__handle[data-handleid="flow-then"]').first()
    const target = page.locator('[data-testid="ecp-step-ship"] .react-flow__handle[data-handleid="flow-do"]').first()
    const a = await source.boundingBox()
    const b = await target.boundingBox()
    if (!a || !b) throw new Error("missing handles")
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 24 })
    await page.mouse.up()

    await expect.poll(() => {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest
      return parsed.detached?.some((node) => node.id === "ship") === true
    }).toBe(false)
    await expect.poll(() => hasPositionOverride(page, "ship")).toBe(false)
    await expect(page.getByTestId("ecp-step-ship").getByText("disconnected")).toHaveCount(0)
  })

  async function dragFlowToCanvas(page: Page, sourceSelector: string, offsetX: number, offsetY: number): Promise<void> {
    const source = page.locator(sourceSelector).first()
    // Wait until the canvas has finished fitting the view, so the drop lands on empty canvas.
    let last = ""
    await expect
      .poll(
        async () => {
          const next = JSON.stringify(await source.boundingBox())
          const stable = next !== "null" && next === last
          last = next
          return stable
        },
        { intervals: [150] },
      )
      .toBe(true)
    const box = await source.boundingBox()
    if (!box) throw new Error("missing flow handle")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + offsetX, box.y + offsetY, { steps: 18 })
    await page.mouse.up()
  }

  test("flow then drop on canvas inserts echo after loop", async ({ page }) => {
    await open(page)
    await dragFlowToCanvas(
      page,
      '[data-testid="ecp-loop-each-order"] .react-flow__handle[data-handleid="flow-then"][data-handlepos="right"]',
      260,
      40,
    )
    await expect(page.getByTestId("capability-menu")).toBeVisible()
    await page.getByTestId("capability-menu-search").fill("echo")
    const row = page.getByTestId("capability-menu-item-@executioncontrolprotocol/test.echo")
    await expect(row).toHaveAttribute("data-active", "true", { timeout: 15_000 })
    await row.click()
    await expect.poll(() => {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest
      const ids = parsed.steps.map((node) => node.id)
      const eachIndex = ids.indexOf("each-order")
      const echoIndex = ids.findIndex((id) => id === "echo" || id.startsWith("echo"))
      return echoIndex === eachIndex + 1
    }).toBe(true)
  })

  test("flow each drop on canvas inserts echo at loop body start", async ({ page }) => {
    await open(page)
    await dragFlowToCanvas(
      page,
      '[data-testid="ecp-loop-each-order"] .react-flow__handle[data-handleid="flow-each"][data-handlepos="right"]',
      120,
      100,
    )
    await expect(page.getByTestId("capability-menu")).toBeVisible()
    await page.getByTestId("capability-menu-search").fill("echo")
    const row = page.getByTestId("capability-menu-item-@executioncontrolprotocol/test.echo")
    await row.click()
    await expect.poll(() => {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest
      const loop = parsed.steps.find((node) => node.id === "each-order")
      if (!loop || loop.type !== "loop") return false
      return loop.steps[0]?.id.startsWith("echo")
    }).toBe(true)
  })
})