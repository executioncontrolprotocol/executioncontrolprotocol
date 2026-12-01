import { copyFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import { appUrl, startAppHarness, type AppE2eHarness } from "./support.js"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const ifElseSource = path.join(repoRoot, "examples/patterns/if-else.ecp.json")

test.use({ viewport: { width: 1500, height: 800 } })

test.describe("App layout: no header, resizable panel, canvas controls", () => {
  test.describe.configure({ mode: "serial" })

  let harness: AppE2eHarness
  let manifestPath: string

  test.beforeAll(async () => {
    harness = await startAppHarness()
    manifestPath = path.join(harness.workDir, "layout-if-else.ecp.json")
    copyFileSync(ifElseSource, manifestPath)
  })

  test.afterAll(async () => {
    await harness.stop()
  })

  async function open(page: Page): Promise<void> {
    await page.goto(appUrl(harness.baseUrl, harness.token, { open: manifestPath, dir: harness.workDir }))
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-version", /.+/, { timeout: 30_000 })
  }

  async function panelWidth(page: Page): Promise<number> {
    const box = await page.getByTestId("side-panel").boundingBox()
    if (!box) throw new Error("missing side panel")
    return Math.round(box.width)
  }

  test("has no top header or Home button", async ({ page }) => {
    await open(page)
    await expect(page.locator("header")).toHaveCount(0)
    await expect(page.getByTestId("nav-home")).toHaveCount(0)
  })

  test("dragging the panel's left edge resizes it, the width survives a reload, double-click resets", async ({ page }) => {
    await open(page)
    await page.evaluate(() => localStorage.removeItem("ecp.app.panelWidth"))
    await page.reload()
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-version", /.+/, { timeout: 30_000 })
    expect(await panelWidth(page)).toBe(420)

    const handle = page.getByTestId("side-panel-resize")
    const box = await handle.boundingBox()
    if (!box) throw new Error("missing resize handle")
    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 150, box.y + 200, { steps: 10 })
    await page.mouse.up()
    expect(await panelWidth(page)).toBe(570)

    await page.reload()
    await expect(page.getByTestId("workspace")).toHaveAttribute("data-version", /.+/, { timeout: 30_000 })
    expect(await panelWidth(page)).toBe(570)

    await page.getByTestId("side-panel-resize").dblclick()
    expect(await panelWidth(page)).toBe(420)
  })

  test("the selected tab's underline keeps a gap from the panel's left edge", async ({ page }) => {
    await open(page)
    const panel = await page.getByTestId("side-panel").boundingBox()
    const underline = await page.getByTestId("tab-underline").boundingBox()
    if (!panel || !underline) throw new Error("missing panel or underline")
    expect(underline.x - panel.x).toBeGreaterThanOrEqual(8)
    await expect(page.getByTestId("tab-underline")).toHaveCount(1)
  })

  test("the resize handle works from the keyboard and stops at the minimum", async ({ page }) => {
    await open(page)
    const handle = page.getByTestId("side-panel-resize")
    await handle.dblclick()
    await handle.focus()
    await page.keyboard.press("ArrowLeft")
    expect(await panelWidth(page)).toBe(444)
    for (let index = 0; index < 20; index += 1) await page.keyboard.press("ArrowRight")
    expect(await panelWidth(page)).toBe(320)
    await page.keyboard.press("Home")
    expect(await panelWidth(page)).toBe(420)
  })

  test("canvas controls are zoom in, zoom out, fit view, undo, redo, auto layout, with no duplicates", async ({ page }) => {
    await open(page)
    const titles = await page.locator(".react-flow__controls button").evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("title")),
    )
    expect(titles).toEqual(["Zoom in", "Zoom out", "Fit view", "Undo", "Redo", "Auto layout"])
    await expect(page.locator(".react-flow__controls-zoomin, .react-flow__controls-fitview")).toHaveCount(0)
    // Line icons are not filled.
    const fill = await page.locator('[data-testid="canvas-undo"] svg').evaluate((svg) => getComputedStyle(svg).fill)
    expect(fill).toBe("none")

    const zoom = () =>
      page.locator(".react-flow__viewport").evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a)
    const before = await zoom()
    await page.getByTestId("canvas-zoom-in").click()
    await expect.poll(zoom).toBeGreaterThan(before)
  })
})
