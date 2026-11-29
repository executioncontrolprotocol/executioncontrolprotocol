import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import { executionToReactFlow, flowEdges } from "../../src/graph/index.js"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { appUrl, startAppHarness, type AppE2eHarness } from "./support.js"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const ifElseSource = path.join(repoRoot, "examples/patterns/if-else.ecp.json")
const ifInLoopSource = path.join(repoRoot, "examples/patterns/if-in-loop.ecp.json")
/** Review copies of the screenshots (outside the repo); only written when this directory exists. */
const REVIEW_DIR = "C:\\Workspaces\\agent-os\\work\\ecp\\cursor"

// Retina capture: the mockups are drawn at 1x and compared by eye.
test.use({ viewport: { width: 1500, height: 760 }, deviceScaleFactor: 2 })

test.describe("Flow ports screenshots (if / else and if in a loop)", () => {
  test.describe.configure({ mode: "serial" })

  let harness: AppE2eHarness
  let ifElsePath: string
  let ifInLoopPath: string

  test.beforeAll(async () => {
    harness = await startAppHarness()
    ifElsePath = path.join(harness.workDir, "if-else.ecp.json")
    ifInLoopPath = path.join(harness.workDir, "if-in-loop.ecp.json")
    copyFileSync(ifElseSource, ifElsePath)
    copyFileSync(ifInLoopSource, ifInLoopPath)
  })

  test.afterAll(async () => {
    await harness.stop()
  })

  async function open(page: Page, manifestPath: string): Promise<void> {
    await page.goto(appUrl(harness.baseUrl, harness.token, { open: manifestPath, dir: harness.workDir }))
    await expect(page.getByTestId("workspace")).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId("graph-canvas")).toBeVisible({ timeout: 20_000 })
  }

  async function capture(page: Page, name: string, testInfo: import("@playwright/test").TestInfo): Promise<string> {
    // Let React Flow fit the view and settle the edge paths.
    await page.waitForTimeout(800)
    const file = testInfo.outputPath(name)
    await page.getByTestId("graph-canvas").screenshot({ path: file })
    expect(existsSync(file)).toBe(true)
    if (existsSync(REVIEW_DIR)) {
      mkdirSync(REVIEW_DIR, { recursive: true })
      copyFileSync(file, path.join(REVIEW_DIR, name))
    }
    return file
  }

  test("if-else: Inputs, Express?, both picks, Ship, Outputs with derived flow lines", async ({ page }, testInfo) => {
    await open(page, ifElsePath)
    const manifest = JSON.parse(readFileSync(ifElseSource, "utf8")) as ExecutionManifest
    for (const edge of flowEdges(manifest)) {
      await expect(page.getByTestId(`ecp-flow-edge-${edge.id}`)).toBeAttached({ timeout: 15_000 })
    }
    for (const id of ["ecp-io-accepts", "ecp-if-express", "ecp-step-pick-fast", "ecp-step-pick-standard", "ecp-step-ship", "ecp-io-returns"]) {
      await expect(page.getByTestId(id)).toBeVisible()
    }
    // The join: Ship's do is flagged, and both sides and nothing else arrive there.
    await expect(page.getByTestId("ecp-flow-ship")).toContainText("(join)")
    await expect(page.getByTestId("ecp-flow-edge-flow:pick-fast:flow-then:ship")).toHaveAttribute("data-tint", "then")
    await expect(page.getByTestId("ecp-flow-edge-flow:pick-standard:flow-then:ship")).toHaveAttribute("data-tint", "else")
    await expect(page.getByTestId("ecp-flow-edge-flow:ship:flow-then:ecp:returns")).toHaveAttribute("data-tint", "sequence")

    const flowThenHandle = page.locator('[data-testid="ecp-if-express"] [data-flow-port="flow-then"] .react-flow__handle')
    const flowElseHandle = page.locator('[data-testid="ecp-if-express"] [data-flow-port="flow-else"] .react-flow__handle')
    await expect(flowThenHandle).toHaveCSS("background-color", "rgb(63, 185, 80)")
    await expect(flowElseHandle).toHaveCSS("background-color", "rgb(248, 81, 73)")
    await expect(page.locator('[data-testid="ecp-if-express"] [data-flow-port="flow-then"] .ecp-flow-label')).toHaveCSS(
      "color",
      "rgb(86, 211, 100)",
    )
    await expect(page.locator('[data-testid="ecp-if-express"] [data-flow-port="flow-else"] .ecp-flow-label')).toHaveCSS(
      "color",
      "rgb(255, 123, 114)",
    )

    const shipHeader = await page.getByTestId("ecp-step-ship").getByTestId("ecp-node-header").boundingBox()
    const shipFlow = await page.getByTestId("ecp-flow-ship").boundingBox()
    expect(shipHeader && shipFlow).toBeTruthy()
    expect(shipFlow!.y).toBeGreaterThanOrEqual(shipHeader!.y + shipHeader!.height - 1)

    // Does the merge port label fit a 230 px card? Recorded as an annotation; the screenshot shows it.
    const clip = await page
      .getByTestId("ecp-data-ship")
      .evaluate((root) =>
        Array.from(root.querySelectorAll(".ecp-port-label"))
          .map((el) => ({
            text: (el.textContent ?? "").trim(),
            clientWidth: (el as HTMLElement).clientWidth,
            scrollWidth: (el as HTMLElement).scrollWidth,
            clipped: (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth,
          })),
      )
    testInfo.annotations.push({ type: "ship-data-labels", description: JSON.stringify(clip) })
    console.log(`ship data labels: ${JSON.stringify(clip)}`)
    expect(clip.some((entry) => /2 branches/.test(entry.text))).toBe(true)

    await capture(page, "flow-ports-c2-if-else.png", testInfo)
  })

  test("if-in-loop: the if sides join at Ship inside the loop body", async ({ page }, testInfo) => {
    await open(page, ifInLoopPath)
    const manifest = JSON.parse(readFileSync(ifInLoopSource, "utf8")) as ExecutionManifest
    expect(executionToReactFlow(manifest).nodes.length).toBeGreaterThan(5)
    for (const edge of flowEdges(manifest)) {
      await expect(page.getByTestId(`ecp-flow-edge-${edge.id}`)).toBeAttached({ timeout: 15_000 })
    }
    const loopEachHandle = page.locator('[data-testid="ecp-loop-each-order"] [data-flow-port="flow-each"] .react-flow__handle')
    await expect(loopEachHandle).toHaveCSS("background-color", "rgb(163, 113, 247)")
    await expect(page.locator('[data-testid="ecp-loop-each-order"] [data-flow-port="flow-each"] .ecp-flow-label')).toHaveCSS(
      "color",
      "rgb(194, 151, 255)",
    )
    const detourPath = await page
      .locator('.react-flow__edge[data-id="flow:each-order:flow-then:notify"] path.react-flow__edge-path')
      .getAttribute("d")
    expect(detourPath ?? "").toMatch(/^M /)
    expect(detourPath ?? "").not.toMatch(/C[\d. -]+,[\d. -]+,[\d. -]+/)
    const doc = executionToReactFlow(manifest)
    const loopThen = doc.edges.find(
      (edge) => edge.data.kind === "flow" && edge.id === "flow:each-order:flow-then:notify",
    )
    expect(loopThen?.data.kind === "flow" && loopThen.data.detourY).toBeGreaterThan(0)

    await capture(page, "flow-ports-c2-if-in-loop.png", testInfo)
  })
})
