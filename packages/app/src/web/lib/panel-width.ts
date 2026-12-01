/** Default width of the right-hand panel (Graph, Validation, Run, Runs, JSON), in CSS pixels. */
export const PANEL_DEFAULT_WIDTH = 420

/** Narrowest the panel can be dragged to. */
export const PANEL_MIN_WIDTH = 320

/** Room always left for the canvas when the panel is widened. */
export const PANEL_MIN_CANVAS = 360

/** Step for the arrow keys on the resize handle. */
export const PANEL_KEY_STEP = 24

/** `localStorage` key for the panel width (one value for the whole App, not per execution). */
export const PANEL_WIDTH_STORAGE_KEY = "ecp.app.panelWidth"

/**
 * Clamp a panel width to `[PANEL_MIN_WIDTH, viewportWidth - PANEL_MIN_CANVAS]`; falls back to the default for
 * anything that isn't a finite number.
 * @category App
 */
export function clampPanelWidth(width: number, viewportWidth: number): number {
  if (!Number.isFinite(width)) return PANEL_DEFAULT_WIDTH
  const max = Math.max(PANEL_MIN_WIDTH, viewportWidth - PANEL_MIN_CANVAS)
  return Math.round(Math.min(max, Math.max(PANEL_MIN_WIDTH, width)))
}

/**
 * Parse a stored panel width; `undefined` when nothing usable is stored.
 * @category App
 */
export function parseStoredPanelWidth(raw: string | null): number | undefined {
  if (raw === null) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : undefined
}
