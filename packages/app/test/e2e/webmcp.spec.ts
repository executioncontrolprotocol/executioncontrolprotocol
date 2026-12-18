import { expect, test, type Page } from "@playwright/test"
import { appUrl, startAppHarness, type AppE2eHarness } from "./support.js"

// WebMCP is an origin trial; Chromium exposes it to localhost pages behind this feature.
test.use({ launchOptions: { args: ["--enable-features=WebMCP"] } })

interface ListedTool {
  name: string
  annotations?: Record<string, boolean>
  inputSchema?: unknown
}

interface ModelContext {
  getTools(): Promise<ListedTool[]>
  executeTool(tool: ListedTool, input: unknown): Promise<unknown>
}

async function hasWebMcp(page: Page): Promise<boolean> {
  return page.evaluate(() => typeof (document as unknown as { modelContext?: unknown }).modelContext === "object")
}

async function toolNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const context = (document as unknown as { modelContext: ModelContext }).modelContext
    return (await context.getTools()).map((tool) => tool.name).sort()
  })
}

/** Calls a page tool the way a browser agent does, and returns its JSON result. */
async function callTool(page: Page, name: string, input: unknown): Promise<Record<string, unknown>> {
  return page.evaluate(
    async ({ name, input }) => {
      const context = (document as unknown as { modelContext: ModelContext }).modelContext
      const tool = (await context.getTools()).find((item) => item.name === name)
      if (!tool) throw new Error(`no tool ${name}`)
      const result = await context.executeTool(tool, input)
      return (typeof result === "string" ? JSON.parse(result) : result) as Record<string, unknown>
    },
    { name, input },
  )
}

test.describe("WebMCP tools", () => {
  let harness: AppE2eHarness

  test.beforeAll(async () => {
    harness = await startAppHarness({ codeAccess: "execute" })
  })

  test.afterAll(async () => {
    await harness.stop()
  })

  test("the App registers retrieve, execute and commit with the relay's contracts", async ({ page }) => {
    await page.goto(appUrl(harness.baseUrl, harness.token, { dir: harness.workDir }))
    await expect(page.getByTestId("home-view")).toBeVisible()
    test.skip(!(await hasWebMcp(page)), "This Chromium does not expose WebMCP")
    await expect.poll(() => toolNames(page)).toEqual(["commit", "execute", "retrieve"])
    const tools = await page.evaluate(async () => {
      const context = (document as unknown as { modelContext: ModelContext }).modelContext
      return (await context.getTools()).map((tool) => {
        const schema = (typeof tool.inputSchema === "string" ? JSON.parse(tool.inputSchema) : tool.inputSchema) as {
          properties?: Record<string, unknown>
        }
        return { name: tool.name, annotations: tool.annotations, inputs: Object.keys(schema?.properties ?? {}).sort() }
      })
    })
    expect(tools).toContainEqual(expect.objectContaining({ name: "retrieve", annotations: expect.objectContaining({ readOnlyHint: true }) }))
    expect(tools).toContainEqual(
      expect.objectContaining({ name: "execute", annotations: expect.objectContaining({ consequentialHint: true }) }),
    )
    expect(tools).toContainEqual(
      expect.objectContaining({ name: "commit", annotations: expect.objectContaining({ consequentialHint: true }) }),
    )
    expect(tools.find((tool) => tool.name === "execute")?.inputs).toContain("code")
  })

  test("a browser agent runs code mode through execute, sandboxed in the host", async ({ page }) => {
    await page.goto(appUrl(harness.baseUrl, harness.token, { dir: harness.workDir }))
    await expect(page.getByTestId("home-view")).toBeVisible()
    test.skip(!(await hasWebMcp(page)), "This Chromium does not expose WebMCP")
    await expect.poll(() => toolNames(page)).toHaveLength(3)

    const script = `
      const made = await ecp.commit({ type: 'execution', action: 'create', object: {
        schema: '@executioncontrolprotocol.execution', version: '2.0',
        steps: [{ id: 'echo', uses: '@executioncontrolprotocol/test.echo', input: { value: 'from webmcp' }, as: 'out' }] } })
      const run = await ecp.execute({ execution: { id: made.data.id } })
      return { capabilities: reads[0].data.items.length, child: run.data.status, hasFetch: typeof fetch }`
    const out = await callTool(page, "execute", {
      code: { script, reads: [{ type: "capability", query: "echo" }] },
    })
    expect(out).toMatchObject({
      ok: true,
      data: { kind: "code", status: "completed", code: { access: "execute" }, result: { value: { child: "completed", hasFetch: "undefined" } } },
    })
    const runId = (out.data as { runId: string }).runId

    const stored = await callTool(page, "retrieve", { type: "run", id: runId })
    expect(stored).toMatchObject({ ok: true, data: { item: { kind: "code", code: { access: "execute" } } } })
    const children = await callTool(page, "retrieve", { type: "run", filter: { parentRunId: runId } })
    expect(children).toMatchObject({ ok: true, data: { items: [{ kind: "execution", parentRunId: runId }] } })

    expect(await callTool(page, "execute", { code: { script: "" } })).toMatchObject({
      ok: false,
      error: { code: "ECP_REQUEST_INVALID" },
    })
    expect(await callTool(page, "execute", { code: { script: "throw new Error('nope')" } })).toMatchObject({
      ok: true,
      data: { kind: "code", status: "failed", error: { code: "ECP_CODE_FAILED" } },
    })
  })

  test("a page without a host token registers no tools", async ({ page }) => {
    await page.goto(`${harness.baseUrl}/app/`)
    await expect(page.getByTestId("unauthorized")).toBeVisible()
    test.skip(!(await hasWebMcp(page)), "This Chromium does not expose WebMCP")
    expect(await toolNames(page)).toEqual([])
  })
})
