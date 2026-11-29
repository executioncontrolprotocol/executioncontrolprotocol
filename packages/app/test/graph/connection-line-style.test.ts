import { describe, expect, it } from "vitest"
import {
  CONNECTION_LINE_DATA_STROKE,
  CONNECTION_LINE_DATA_WIDTH,
  CONNECTION_LINE_FLOW_STROKE,
  CONNECTION_LINE_FLOW_WIDTH,
  CONNECTION_LINE_INVALID_STROKE,
  CONNECTION_LINE_INVALID_WIDTH,
  connectionLineStroke,
} from "../../src/graph/connection-line-style.js"
import { FLOW_EACH_HANDLE, FLOW_ELSE_HANDLE, FLOW_THEN_HANDLE } from "../../src/graph/flow-handles.js"

describe("connectionLineStroke", () => {
  it("uses invalid stroke when connectionStatus is invalid", () => {
    expect(
      connectionLineStroke({
        connectionStatus: "invalid",
        sourceHandleId: FLOW_THEN_HANDLE,
        fromNodeType: "ecp-if",
      }),
    ).toEqual({ stroke: CONNECTION_LINE_INVALID_STROKE, strokeWidth: CONNECTION_LINE_INVALID_WIDTH })
  })

  it("uses cyan for data handles when valid", () => {
    expect(
      connectionLineStroke({
        connectionStatus: "valid",
        sourceHandleId: "text",
      }),
    ).toEqual({ stroke: CONNECTION_LINE_DATA_STROKE, strokeWidth: CONNECTION_LINE_DATA_WIDTH })
  })

  it("uses green for an if then out when valid", () => {
    expect(
      connectionLineStroke({
        connectionStatus: "valid",
        sourceHandleId: FLOW_THEN_HANDLE,
        fromNodeType: "ecp-if",
      }),
    ).toEqual({ stroke: "#3fb950", strokeWidth: CONNECTION_LINE_FLOW_WIDTH })
  })

  it("uses grey for a step then out when valid", () => {
    expect(
      connectionLineStroke({
        connectionStatus: "valid",
        sourceHandleId: FLOW_THEN_HANDLE,
        fromNodeType: "ecp-step",
      }),
    ).toEqual({ stroke: CONNECTION_LINE_FLOW_STROKE, strokeWidth: CONNECTION_LINE_FLOW_WIDTH })
  })

  it("uses red and indigo for else and each outs when valid", () => {
    expect(
      connectionLineStroke({
        connectionStatus: "valid",
        sourceHandleId: FLOW_ELSE_HANDLE,
        fromNodeType: "ecp-if",
      }),
    ).toEqual({ stroke: "#f85149", strokeWidth: CONNECTION_LINE_FLOW_WIDTH })
    expect(
      connectionLineStroke({
        connectionStatus: "valid",
        sourceHandleId: FLOW_EACH_HANDLE,
        fromNodeType: "ecp-loop",
      }),
    ).toEqual({ stroke: "#a371f7", strokeWidth: CONNECTION_LINE_FLOW_WIDTH })
  })
})