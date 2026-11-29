import { copyFileSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import type { ExecutionManifest, IfNode } from "@executioncontrolprotocol/protocol"
const CONNECTION_LINE_INVALID_RGBA = "rgba(248, 81, 73, 0.4)"
import { appUrl, startAppHarness, clickBranch, selectFlowEdge, type AppE2eHarness } from "./support.js"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const ifElseSource = path.join(repoRoot, "examples/patterns/if-else.ecp.json")
const mod = process.platform === "darwin" ? "Meta" : "Control"

test.describe("Flow line editing", () => {
  let harness: AppE2eHarness

  test.beforeAll(async () => {
    harness = await startAppHarness()
  })

  test.afterAll(async () => {
    await harness.stop()
  })

  function workPath(name: string): string {
    return path.join(harness.workDir, `flow-edit-${name}.ecp.json`)
  }

  function seedIfElse(targetPath: string): void {
    copyFileSync(ifElseSource, targetPath)
  }

  const manifestAt = (manifestPath: string) => (): ExecutionManifest =>
    JSON.parse(readFileSync(manifestPath, "utf8")) as ExecutionManifest

  async function open(page: Page, manifestPath: string): Promise<void> {
    await page.goto(appUrl(harness.baseUrl, harness.token, { open: manifestPath, dir: harness.workDir }))
    await expect(page.getByTestId("workspace")).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-version", /.+/, { timeout: 30_000 })
  }

  async function dragFlowHandle(
    page: Page,
    sourceSelector: string,
    targetSelector: string,
  ): Promise<void> {
    const source = page.locator(sourceSelector).first()
    const target = page.locator(targetSelector).first()
    let last = ""
    await expect
      .poll(async () => {
        const next = JSON.stringify(await source.boundingBox())
        const stable = next !== "null" && next === last
        last = next
        return stable
      }, { intervals: [150] })
      .toBe(true)
    const from = await source.boundingBox()
    const to = await target.boundingBox()
    if (!from || !to) throw new Error("missing handle bounds")
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 24 })
    await page.mouse.up()
  }

  function flowEdge(page: Page, edgeId: string) {
    return page.locator(`.react-flow__edge[data-id="${edgeId}"]`)
  }

  async function dragFlowHandleHold(
    page: Page,
    sourceSelector: string,
    targetSelector: string,
  ): Promise<void> {
    const source = page.locator(sourceSelector).first()
    const target = page.locator(targetSelector).first()
    const from = await source.boundingBox()
    const to = await target.boundingBox()
    if (!from || !to) throw new Error("missing handle bounds")
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 24 })
  }

  test("draws then onto a detached root and updates list order", async ({ page }) => {
    const manifestPath = workPath("connect-detached")
    seedIfElse(manifestPath)
    const manifest = manifestAt(manifestPath)
    await open(page, manifestPath)

    const before = manifest()
    const express = before.steps.find((node) => node.id === "express")
    expect(express?.type).toBe("if")
    if (express?.type !== "if") return
    const pickFast = express.then.find((node) => node.id === "pick-fast")
    expect(pickFast).toBeDefined()
    const expressShrunk = {
      ...express,
      then: express.then.filter((node) => node.id !== "pick-fast"),
    }
    const detachedOnly = {
      ...before,
      steps: before.steps.map((node) => (node.id === "express" ? expressShrunk : node)),
      detached: [structuredClone(pickFast!)],
    }
    writeFileSync(manifestPath, JSON.stringify(detachedOnly, null, 2))
    await page.reload()
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-version", /.+/, { timeout: 30_000 })

    await dragFlowHandle(
      page,
      '.react-flow__node[data-id="express"] .react-flow__handle[data-handleid="flow-then"]',
      '.react-flow__node[data-id="pick-fast"] .react-flow__handle[data-handleid="flow-do"]',
    )
    await expect.poll(() => manifest().detached?.length ?? 0, { timeout: 20_000 }).toBe(0)
    const afterExpress = manifest().steps.find((node) => node.id === "express") as {
      type?: string
      then?: { id: string }[]
    }
    expect(afterExpress.type).toBe("if")
    if (afterExpress.type !== "if") return
    expect(afterExpress.then.map((node) => node.id)).toContain("pick-fast")
  })

  test("refuses an invalid flow draw and leaves the file unchanged", async ({ page }) => {
    const manifestPath = workPath("invalid-draw")
    seedIfElse(manifestPath)
    await open(page, manifestPath)
    const snapshot = readFileSync(manifestPath, "utf8")
    await dragFlowHandle(
      page,
      '.react-flow__node[data-id="express"] .react-flow__handle[data-handleid="flow-do"]',
      '.react-flow__node[data-id="pick-fast"] .react-flow__handle[data-handleid="flow-do"]',
    )
    await page.waitForTimeout(800)
    expect(readFileSync(manifestPath, "utf8")).toBe(snapshot)
  })

  test("valid flow drag uses a non-invalid connection line stroke", async ({ page }) => {
    const manifestPath = workPath("connection-valid")
    seedIfElse(manifestPath)
    await open(page, manifestPath)
    await dragFlowHandleHold(
      page,
      '.react-flow__node[data-id="express"] .react-flow__handle[data-handleid="flow-then"]',
      '.react-flow__node[data-id="pick-fast"] .react-flow__handle[data-handleid="flow-do"]',
    )
    await expect
      .poll(async () => page.getByTestId("ecp-connection-line").getAttribute("style"), { timeout: 5_000 })
      .not.toContain(CONNECTION_LINE_INVALID_RGBA)
    await expect
      .poll(async () => page.getByTestId("ecp-connection-line").getAttribute("style"), { timeout: 5_000 })
      .toContain("stroke-width: 3")
    await page.mouse.up()
  })

  test("invalid flow drag uses the invalid connection line stroke", async ({ page }) => {
    const manifestPath = workPath("connection-invalid")
    seedIfElse(manifestPath)
    await open(page, manifestPath)
    await dragFlowHandleHold(
      page,
      '.react-flow__node[data-id="express"] .react-flow__handle[data-handleid="flow-do"]',
      '.react-flow__node[data-id="pick-fast"] .react-flow__handle[data-handleid="flow-do"]',
    )
    await expect
      .poll(async () => page.getByTestId("ecp-connection-line").getAttribute("style"), { timeout: 5_000 })
      .toContain(CONNECTION_LINE_INVALID_RGBA)
    await expect
      .poll(async () => page.getByTestId("ecp-connection-line").getAttribute("style"), { timeout: 5_000 })
      .toContain("stroke-width: 2")
    await page.mouse.up()
  })

  test("Delete on a selected flow line detaches the suffix and undo restores", async ({ page }) => {
    const manifestPath = workPath("delete-key")
    seedIfElse(manifestPath)
    const manifest = manifestAt(manifestPath)
    await open(page, manifestPath)
    const before = readFileSync(manifestPath, "utf8")
    await selectFlowEdge(page, "flow:express:flow-then:pick-fast")
    await page.keyboard.press("Delete")
    await expect.poll(() => {
      const file = manifest()
      const express = file.steps.find((node) => node.id === "express") as IfNode | undefined
      return (
        express?.type === "if" &&
        !express.then.some((node) => node.id === "pick-fast") &&
        file.detached?.some((node) => node.id === "pick-fast")
      )
    }, { timeout: 20_000 }).toBe(true)
    await page.keyboard.press(`${mod}+KeyZ`)
    await expect.poll(() => readFileSync(manifestPath, "utf8"), { timeout: 20_000 }).toBe(before)
  })

  test("edge panel Detach on a flow line detaches the suffix and undo restores", async ({ page }) => {
    const manifestPath = workPath("detach-panel")
    seedIfElse(manifestPath)
    const manifest = manifestAt(manifestPath)
    await open(page, manifestPath)
    const before = readFileSync(manifestPath, "utf8")
    await selectFlowEdge(page, "flow:express:flow-then:pick-fast")
    await expect(page.getByTestId("edge-panel")).toBeVisible()
    await page.getByTestId("edge-delete").click()
    await expect.poll(() => {
      const file = manifest()
      const express = file.steps.find((node) => node.id === "express") as IfNode | undefined
      return (
        express?.type === "if" &&
        !express.then.some((node) => node.id === "pick-fast") &&
        file.detached?.some((node) => node.id === "pick-fast")
      )
    }, { timeout: 20_000 }).toBe(true)
    await page.keyboard.press(`${mod}+KeyZ`)
    await expect.poll(() => readFileSync(manifestPath, "utf8"), { timeout: 20_000 }).toBe(before)
  })

  test("canvas menu on a flow line inserts echo before the target step", async ({ page }) => {
    const manifestPath = workPath("add-on-line")
    seedIfElse(manifestPath)
    const manifest = manifestAt(manifestPath)
    await open(page, manifestPath)
    const edge = flowEdge(page, "flow:express:flow-then:pick-fast")
    await clickBranch(page, edge, { button: "right" })
    await expect(page.getByTestId("capability-menu")).toBeVisible()
    await page.getByTestId("capability-menu-search").fill("echo")
    await page.getByTestId("capability-menu-item-@executioncontrolprotocol/test.echo").click()
    await expect.poll(() => {
      const file = manifest()
      const express = file.steps.find((node) => node.id === "express") as IfNode | undefined
      if (express?.type !== "if") return false
      return (
        express.then.length >= 2 &&
        express.then[0]?.uses === "@executioncontrolprotocol/test.echo" &&
        express.then[1]?.id === "pick-fast"
      )
    }, { timeout: 20_000 }).toBe(true)
  })
})