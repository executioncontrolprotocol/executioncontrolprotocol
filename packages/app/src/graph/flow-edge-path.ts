/**
 * Orthogonal path with rounded corners for a loop `then` line that detours below the body.
 * @category App
 */
export function loopThenDetourPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  detourY: number,
  radius = 12,
): string {
  const y = Math.max(detourY, sourceY, targetY)
  const r = Math.min(
    radius,
    Math.abs(targetX - sourceX) / 2,
    Math.abs(y - sourceY) / 2,
    Math.abs(y - targetY) / 2,
    12,
  )
  if (r <= 0) {
    return `M ${sourceX} ${sourceY} L ${sourceX} ${y} L ${targetX} ${y} L ${targetX} ${targetY}`
  }

  const dx = targetX - sourceX
  const hSign = dx >= 0 ? 1 : -1
  const downTo = sourceY <= y ? y - r : y + r
  const vSignFromSource = sourceY <= y ? 1 : -1
  const vSignToTarget = targetY >= y ? 1 : -1
  const beforeHorizontal = sourceX + hSign * r
  const endHorizontal = targetX - hSign * r
  const beforeVertical = y + vSignToTarget * r

  return [
    `M ${sourceX} ${sourceY}`,
    `L ${sourceX} ${sourceY + vSignFromSource * Math.abs(downTo - sourceY)}`,
    `Q ${sourceX} ${y} ${beforeHorizontal} ${y}`,
    `L ${endHorizontal} ${y}`,
    `Q ${targetX} ${y} ${targetX} ${beforeVertical}`,
    `L ${targetX} ${targetY}`,
  ].join(" ")
}