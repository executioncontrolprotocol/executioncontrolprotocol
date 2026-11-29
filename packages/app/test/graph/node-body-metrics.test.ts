import { describe, expect, it } from "vitest"
import {
  dataRowCenterY,
  dataSectionHeight,
  flowRowCenterY,
  flowSectionHeight,
  nodeBodyHeight,
  nodeBodyMetrics,
  NODE_CARD_WIDTH,
  NODE_HEADER_HEIGHT,
  NODE_IO_WIDTH,
} from "../../src/graph/index.js"

const port = (id: string) => ({ id, name: id, typeLabel: "string" })

describe("node body metrics (flow-ports mockups)", () => {
  it("measures a step with two data rows at 160 px", () => {
    const metrics = nodeBodyMetrics({
      type: "ecp-step",
      data: { inputs: [port("a"), port("b")], outputs: [port("out")] } as never,
    })
    expect(metrics).toEqual({ flowRows: 1, dataRows: 2, width: NODE_CARD_WIDTH, height: 160, headerHeight: NODE_HEADER_HEIGHT })
  })

  it("measures a parallel with two paths and no data at 122 px, and omits the DATA section", () => {
    const metrics = nodeBodyMetrics({ type: "ecp-parallel", data: { pathCount: 2, inputs: [], outputs: [] } as never })
    expect(metrics.flowRows).toBe(2)
    expect(metrics.dataRows).toBe(0)
    expect(metrics.height).toBe(122)
    expect(dataSectionHeight(0)).toBe(0)
  })

  it("grows by one row per extra flow path and per extra data row", () => {
    const base = nodeBodyHeight(2, 1)
    expect(nodeBodyHeight(3, 1) - base).toBe(20)
    expect(nodeBodyHeight(2, 2) - base).toBe(20)
  })

  it("uses the narrow width for Inputs and Outputs", () => {
    expect(nodeBodyMetrics({ type: "ecp-io", data: { kind: "accepts", inputs: [], outputs: [] } as never }).width).toBe(NODE_IO_WIDTH)
  })

  it("never reports fewer than one flow row", () => {
    expect(nodeBodyMetrics({ type: "ecp-nope" as never, data: {} as never }).flowRows).toBe(1)
  })

  it("puts row centres inside their sections, in order", () => {
    expect(flowRowCenterY(0)).toBe(NODE_HEADER_HEIGHT + 8 + 10)
    expect(flowRowCenterY(1) - flowRowCenterY(0)).toBe(20)
    expect(dataRowCenterY(1, 0)).toBe(NODE_HEADER_HEIGHT + flowSectionHeight(1) + 10 + 10)
    expect(dataRowCenterY(1, 0)).toBeGreaterThan(flowRowCenterY(0))
  })
})
