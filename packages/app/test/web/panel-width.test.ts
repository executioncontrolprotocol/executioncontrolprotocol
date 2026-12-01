import { describe, expect, it } from "vitest"
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MIN_CANVAS,
  PANEL_MIN_WIDTH,
  clampPanelWidth,
  parseStoredPanelWidth,
} from "../../src/web/lib/panel-width.js"

describe("clampPanelWidth", () => {
  it("keeps a width inside the allowed range", () => {
    expect(clampPanelWidth(500, 1600)).toBe(500)
    expect(clampPanelWidth(500.6, 1600)).toBe(501)
  })

  it("never goes below the minimum or leaves less than the minimum canvas", () => {
    expect(clampPanelWidth(100, 1600)).toBe(PANEL_MIN_WIDTH)
    expect(clampPanelWidth(5000, 1600)).toBe(1600 - PANEL_MIN_CANVAS)
  })

  it("prefers the minimum width when the window is too small for both", () => {
    expect(clampPanelWidth(500, 500)).toBe(PANEL_MIN_WIDTH)
  })

  it("falls back to the default for a non-finite width", () => {
    expect(clampPanelWidth(Number.NaN, 1600)).toBe(PANEL_DEFAULT_WIDTH)
  })
})

describe("parseStoredPanelWidth", () => {
  it("reads a stored number", () => {
    expect(parseStoredPanelWidth("512")).toBe(512)
  })

  it("ignores missing, empty, negative and non-numeric values", () => {
    expect(parseStoredPanelWidth(null)).toBeUndefined()
    expect(parseStoredPanelWidth("abc")).toBeUndefined()
    expect(parseStoredPanelWidth("-20")).toBeUndefined()
    expect(parseStoredPanelWidth("0")).toBeUndefined()
  })
})
