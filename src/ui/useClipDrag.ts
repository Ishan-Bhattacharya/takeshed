import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { clipEndBeat, findClip } from '../model/clips'
import type { Command } from '../model/commands'
import type { Id, Project } from '../model/project'
import { draggedStart, type Grid } from '../model/snap'
import { PX_PER_BEAT, ROW_HEIGHT, RULER_HEIGHT } from './drawTimeline'

export type ClipPart = 'body' | 'start' | 'end'

/** Movement along an axis counts only after this, so that a shaky hand doesn't change the other axis. */
const SLOP_PX = 4
/** The same for sideways movement on the way to another track, where the hand travels further and drifts more. */
const TRACK_CHANGE_SLOP_PX = 16
const SCROLL_ZONE_PX = 40
const MAX_SCROLL_PX = 12

interface Point {
  x: number
  y: number
}

interface Drag {
  clipId: Id
  part: ClipPart
  /** Points are measured on the timeline itself, so that scrolling counts as movement. */
  from: Point
  to: Point
  /** The pointer's place in the window, for scrolling at the edges. */
  clientX: number
  /** The furthest the pointer has been from where it started, sideways. */
  reachX: number
  movedY: boolean
  ignoreSnap: boolean
  stepCount: number
}

const rowAt = (point: Point) => Math.floor((point.y - RULER_HEIGHT) / ROW_HEIGHT)

function isMovedSideways({ part, from, to, reachX }: Drag): boolean {
  const isChangingTrack = part === 'body' && rowAt(from) !== rowAt(to)
  return reachX > (isChangingTrack ? TRACK_CHANGE_SLOP_PX : SLOP_PX)
}

/** Whether something else happened that the drag should not outlive. */
const isInterrupted = (drag: Drag, state: StudioState) =>
  isBusy(state) || drag.stepCount !== state.stepCount || !findClip(state.project, drag.clipId)

const isBusy = (state: StudioState) => state.recording !== 'off' || state.isCalibrating

function toCommand(drag: Drag, project: Project, snap: Grid): Command | null {
  const found = findClip(project, drag.clipId)
  const movedX = isMovedSideways(drag)
  if (!found || !(movedX || drag.movedY)) return null
  const { track, clip } = found
  const grid = drag.ignoreSnap ? null : snap
  const deltaBeats = movedX ? (drag.to.x - drag.from.x) / PX_PER_BEAT : 0
  if (drag.part !== 'body') {
    if (deltaBeats === 0) return null
    const edgeBeat = drag.part === 'start' ? clip.startBeat : clipEndBeat(clip, project.bpm)
    return { type: 'trimClip', clipId: clip.id, edge: drag.part, beat: draggedStart(edgeBeat, deltaBeats, grid) }
  }
  const row = rowAt(drag.to)
  const target = drag.movedY ? project.tracks[Math.min(project.tracks.length - 1, Math.max(0, row))]! : track
  const startBeat = deltaBeats === 0 ? clip.startBeat : draggedStart(clip.startBeat, deltaBeats, grid)
  return { type: 'moveClip', clipId: clip.id, trackId: target.id, startBeat }
}

/** Turns pointer gestures on clips into commands. The draft is what letting go now would do. */
export function useClipDrag(studio: Studio, state: StudioState, board: RefObject<HTMLDivElement | null>, headsWidth: number) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const current = useRef<Drag | null>(null)
  const set = useCallback((next: Drag | null) => {
    current.current = next
    setDrag(next)
  }, [])

  const { project, snap } = state
  const isLost = drag !== null && isInterrupted(drag, state)
  const draft = useMemo(() => (drag && !isLost ? toCommand(drag, project, snap) : null), [drag, isLost, project, snap])
  useEffect(() => {
    if (isLost) set(null)
  }, [isLost, set])

  const toPoint = useCallback(
    (clientX: number, clientY: number): Point => {
      const element = board.current!
      const { left, top } = element.getBoundingClientRect()
      return { x: clientX - left + element.scrollLeft - headsWidth, y: clientY - top + element.scrollTop }
    },
    [board, headsWidth],
  )

  const isDragging = drag !== null
  useEffect(() => {
    if (!isDragging) return
    const element = board.current!
    let clientY = 0
    let frame = 0

    const follow = (clientX: number, y: number, ignoreSnap: boolean) => {
      const before = current.current
      if (!before) return
      clientY = y
      const to = toPoint(clientX, y)
      const reachX = Math.max(before.reachX, Math.abs(to.x - before.from.x))
      const movedY = before.movedY || Math.abs(to.y - before.from.y) > SLOP_PX
      set({ ...before, to, clientX, reachX, movedY, ignoreSnap })
    }
    const cancel = () => set(null)
    const onMove = (event: PointerEvent) => {
      // The button was let go somewhere the page could not see.
      if (event.buttons === 0) return cancel()
      follow(event.clientX, event.clientY, event.altKey)
    }
    const onUp = (event: PointerEvent) => {
      follow(event.clientX, event.clientY, event.altKey)
      const last = current.current
      const now = studio.getState()
      const command = last && !isInterrupted(last, now) ? toCommand(last, now.project, now.snap) : null
      set(null)
      if (command) studio.dispatch(command)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel()
    }

    const scrollAtEdges = () => {
      frame = requestAnimationFrame(scrollAtEdges)
      const now = current.current
      if (!now || !isMovedSideways(now)) return
      const { left, right } = element.getBoundingClientRect()
      const over = (distance: number) => Math.min(1, Math.max(0, (SCROLL_ZONE_PX - distance) / SCROLL_ZONE_PX))
      const step = Math.round((over(right - now.clientX) - over(now.clientX - left - headsWidth)) * MAX_SCROLL_PX)
      if (step === 0) return
      const before = element.scrollLeft
      element.scrollLeft += step
      if (element.scrollLeft !== before) follow(now.clientX, clientY, now.ignoreSnap)
    }
    frame = requestAnimationFrame(scrollAtEdges)

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', onKey)
    }
  }, [board, headsWidth, isDragging, set, studio, toPoint])

  const begin = (event: ReactPointerEvent, clipId: Id, part: ClipPart) => {
    if (event.button !== 0 || !event.isPrimary || isBusy(state)) return
    const from = toPoint(event.clientX, event.clientY)
    set({
      clipId,
      part,
      from,
      to: from,
      clientX: event.clientX,
      reachX: 0,
      movedY: false,
      ignoreSnap: event.altKey,
      stepCount: state.stepCount,
    })
  }

  return { draft, begin, isDragging: isDragging && !isLost }
}
