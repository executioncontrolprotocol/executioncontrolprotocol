import { copyFileSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import { appUrl, startAppHarness, type AppE2eHarness } from "./support.js"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const branchLoopSource = path.join(repoRoot, "examples/branch-loop/branch-loop.ecp.json")

test.describe("Node drag", () => {
  test.describe.configure({ mode: "serial" })

  let harness: AppE2eHarness
  let dragPath: string
  let linearPath: string

  test.beforeAll(async () => {
    harness = await startAppHarness()
    dragPath = path.join(harness.workDir, "node-drag.ecp.json")
    linearPath = path.join(harness.workDir, "node-drag-linear.ecp.json")
    copyFileSync(branchLoopSource, dragPath)
    resetLinear()
  })

  function resetLinear(): void {
    writeFileSync(
      linearPath,
      `${JSON.stringify(
        {
          schema: "@executioncontrolprotocol.execution",
          version: "2.0",
          steps: [
            {
              id: "seed",
              uses: "@executioncontrolprotocol/test.echo",
              input: { value: "seed" },
              as: "seed",
            },
          ],
        },
        null,
        2,
      )}\n`,
      "utf8",
    )
  }

  test.beforeEach(() => {
    copyFileSync(branchLoopSource, dragPath)
    resetLinear()
  })

  test.afterAll(async () => {
    await harness.stop()
  })

  async function open(page: Page, manifestPath: string): Promise<void> {
    await page.goto(appUrl(harness.baseUrl, harness.token, { open: manifestPath, dir: harness.workDir }))
    await expect(page.getByTestId("workspace")).toBeVisible({ timeout: 20_000 })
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

  /** Position once it stops changing (capability schemas load after first paint and add ports, which re-lays the row). */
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

  async function dragStepBy(page: Page, stepTestId: string, dx: number): Promise<void> {
    const step = page.getByTestId(stepTestId)
    await expect(step).toBeVisible()
    const box = await step.boundingBox()
    expect(box).not.toBeNull()
    const startX = box!.x + box!.width / 2
    const startY = box!.y + box!.height / 2
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX + dx, startY, { steps: 25 })
    await page.mouse.up()
  }

  test("drag, reload, auto layout, replay, cursor insert, and click select", async ({ page }) => {
    await open(page, dragPath)
    const bytesBefore = readFileSync(dragPath)

    await expect.poll(() => flowTranslate(page, "tick")).not.toBeNull()
    const before = await settledTranslate(page, "tick")
    expect(before).not.toBeNull()

    const flowLine = page.getByTestId("ecp-flow-edge-flow:retry:flow-each:tick")
    await expect(flowLine).toBeAttached()
    const lineBefore = await flowLine.getAttribute("d")
    await dragStepBy(page, "ecp-step-tick", 200)
    const after = await flowTranslate(page, "tick")
    expect(after).not.toBeNull()
    expect(Math.abs(after!.x - before!.x)).toBeGreaterThan(150)
    // The derived flow line follows the dragged node.
    const lineAfter = await flowLine.getAttribute("d")
    expect(lineBefore).not.toBeNull()
    expect(lineAfter).not.toBeNull()
    expect(lineAfter).not.toBe(lineBefore)

    await page.reload()
    await expect(page.getByTestId("workspace")).toBeVisible({ timeout: 20_000 })
    // The workspace renders before React Flow has laid out its nodes; wait for the node itself.
    await expect.poll(() => flowTranslate(page, "tick")).not.toBeNull()
    const reloaded = await flowTranslate(page, "tick")
    expect(Math.abs(reloaded!.x - after!.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(reloaded!.y - after!.y)).toBeLessThanOrEqual(1)

    await page.getByTestId("canvas-auto-layout").click()
    const laidOut = await settledTranslate(page, "tick")
    expect(laidOut).not.toBeNull()
    expect(Math.abs(laidOut!.x - before!.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(laidOut!.y - before!.y)).toBeLessThanOrEqual(1)

    expect(readFileSync(dragPath)).toEqual(bytesBefore)

    await page.getByTestId("tab-run").click()
    await page.locator("#run-input-expand").selectOption("true")
    await page.getByTestId("ecp-run").click()
    await expect(page.getByTestId("run-status")).toHaveAttribute("data-status", "completed", { timeout: 20_000 })
    await page.getByTestId("tab-runs").click()
    await page.getByTestId("run-history-item").first().click()
    await expect(page.getByTestId("run-replay")).toBeVisible()

    const replayBefore = await flowTranslate(page, "tick")
    await dragStepBy(page, "ecp-step-tick", 120)
    const replayAfter = await flowTranslate(page, "tick")
    expect(Math.abs(replayAfter!.x - replayBefore!.x)).toBeGreaterThan(80)
    expect(readFileSync(dragPath)).toEqual(bytesBefore)

    await open(page, linearPath)
    const pane = page.locator(".react-flow__pane")
    const paneBox = await pane.boundingBox()
    expect(paneBox).not.toBeNull()
    // The App fits the view a frame or two after the graph appears; a right-click before that converts the cursor with
    // the identity transform and the fit then moves the node. Wait until the viewport is fitted and stable.
    const viewportTransform = (): Promise<string> =>
      page.evaluate(() => (document.querySelector(".react-flow__viewport") as HTMLElement | null)?.style.transform ?? "")
    let previous = ""
    await expect
      .poll(async () => {
        const current = await viewportTransform()
        const settled = current !== "" && current === previous && !/^translate\(0px, 0px\) scale\(1\)$/.test(current)
        previous = current
        return settled
      }, { timeout: 10_000, intervals: [100] })
      .toBe(true)
    const clickX = paneBox!.x + paneBox!.width - 48
    const clickY = paneBox!.y + paneBox!.height - 48
    await page.mouse.click(clickX, clickY, { button: "right" })
    await expect(page.getByTestId("capability-menu")).toBeVisible()
    await page.getByTestId("capability-menu-search").fill("echo")
    const row = page.getByTestId("capability-menu-item-@executioncontrolprotocol/test.echo")
    await expect(row).toHaveAttribute("data-active", "true", { timeout: 15_000 })
    await row.click()
    await expect.poll(() => readFileSync(linearPath, "utf8").includes('"id": "echo"'), { timeout: 20_000 }).toBe(true)
    await expect(page.getByTestId("ecp-step-echo")).toBeVisible({ timeout: 15_000 })
    // Check where the node settles. If it's off, report whether the node or the viewport moved, so a CI failure says why.
    const diagnose = async (): Promise<string> => {
      const box = await page.getByTestId("ecp-step-echo").boundingBox()
      const node = await flowTranslate(page, "echo")
      const viewport = await page.evaluate(
        () => (document.querySelector(".react-flow__viewport") as HTMLElement | null)?.style.transform ?? "",
      )
      return `screen ${JSON.stringify(box)} flow ${JSON.stringify(node)} viewport ${viewport} click ${clickX},${clickY}`
    }
    try {
      await expect
        .poll(
          async () => {
            const box = await page.getByTestId("ecp-step-echo").boundingBox()
            return box ? Math.hypot(box.x - clickX, box.y - clickY) : Number.POSITIVE_INFINITY
          },
          { timeout: 10_000 },
        )
        .toBeLessThanOrEqual(40)
    } catch (error) {
      throw new Error(`new node not under the cursor: ${await diagnose()}`, { cause: error })
    }

    await page.getByTestId("ecp-step-echo").click()
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-selected-node", "echo")
    await expect(page.getByTestId("ecp-step-echo")).toHaveAttribute("data-selected", "true")
  })
})