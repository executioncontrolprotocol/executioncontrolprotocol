import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_KEY_STEP,
  PANEL_WIDTH_STORAGE_KEY,
  clampPanelWidth,
  parseStoredPanelWidth,
} from "../lib/panel-width.js"

function readStored(): number | undefined {
  try {
    return parseStoredPanelWidth(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY))
  } catch {
    return undefined
  }
}

function writeStored(width: number): void {
  try {
    localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, String(width))
  } catch {
    // ignore quota or private mode
  }
}

/**
 * Width of the right-hand panel, resized by dragging its left edge (or the arrow keys on it) and remembered in the
 * browser. Double-click resets it.
 * @category App
 */
export function usePanelWidth() {
  const [width, setWidth] = useState(() => clampPanelWidth(readStored() ?? PANEL_DEFAULT_WIDTH, window.innerWidth))
  const drag = useRef<{ startX: number; startWidth: number } | undefined>(undefined)

  const commit = useCallback((next: number) => {
    const clamped = clampPanelWidth(next, window.innerWidth)
    setWidth(clamped)
    writeStored(clamped)
  }, [])

  // Keep the canvas usable when the window shrinks.
  useEffect(() => {
    const onResize = () => setWidth((current) => clampPanelWidth(current, window.innerWidth))
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { startX: event.clientX, startWidth: width }
    },
    [width],
  )

  const onPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start) return
    // The panel sits on the right: dragging its left edge leftwards widens it.
    setWidth(clampPanelWidth(start.startWidth + (start.startX - event.clientX), window.innerWidth))
  }, [])

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!drag.current) return
      drag.current = undefined
      event.currentTarget.releasePointerCapture(event.pointerId)
      commit(width)
    },
    [commit, width],
  )

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "ArrowLeft") commit(width + PANEL_KEY_STEP)
      else if (event.key === "ArrowRight") commit(width - PANEL_KEY_STEP)
      else if (event.key === "Home") commit(PANEL_DEFAULT_WIDTH)
      else return
      event.preventDefault()
    },
    [commit, width],
  )

  const reset = useCallback(() => commit(PANEL_DEFAULT_WIDTH), [commit])

  return {
    width,
    handleProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown, onDoubleClick: reset },
  }
}
