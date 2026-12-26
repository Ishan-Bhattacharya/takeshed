/** Spacing of the grid in beats. Null when snapping is off. */
export type Grid = number | null
export const GRIDS: readonly Grid[] = [null, 4, 1, 0.5, 0.25]

const TOLERANCE_BEATS = 0.01

/** The nearest grid line, never before the start of the song. */
export const snapBeat = (beat: number, grid: Grid): number =>
  Math.max(0, grid === null ? beat : Math.round(beat / grid) * grid)

/** Where a dragged clip starts. Small movements leave it alone, so a clip that is off the grid is not nudged by accident. */
export function draggedStart(startBeat: number, deltaBeats: number, grid: Grid): number {
  if (grid !== null && Math.abs(deltaBeats) < grid / 2) return startBeat
  return snapBeat(startBeat + deltaBeats, grid)
}

/** The first grid line at or after a beat. */
export const nextGridBeat = (beat: number, grid: Grid): number =>
  grid === null ? beat : Math.ceil((beat - TOLERANCE_BEATS) / grid) * grid
