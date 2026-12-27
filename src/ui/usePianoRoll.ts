import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { moveNotes, notesInBox, resizeNotes } from '../model/noteEdits'
import { HIGHEST, LOWEST, MIN_NOTE_BEATS, patternBeats, type NoteClip, type Pattern } from '../model/notes'
import type { Id } from '../model/project'
import { draggedStart, snapBeat, type Grid } from '../model/snap'

/** What the next drawn note is like. */
export interface Pen {
  grid: Grid
  lengthBeats: number
  velocity: number
}

const SLOP_PX = 4
/** A finger wanders more, even in a tap. */
const TAP_SLOP_PX = 10
const PREVIEW_MS = 250
const DOUBLE_CLICK_MS = 500
export const PITCHES = HIGHEST - LOWEST + 1

/** A place on the roll. The beat is exact, and the pitch is a whole key. */
interface Place {
  beat: number
  pitch: number
}

interface Gesture {
  kind: 'draw' | 'move' | 'resize' | 'box'
  /** The note under the pointer, or the new one. */
  noteId: Id
  ids: ReadonlySet<Id>
  from: Place
  to: Place
  clientX: number
  clientY: number
  isMoved: boolean
  ignoreGrid: boolean
  stepCount: number
}

const NONE: ReadonlySet<Id> = new Set()

function result(pattern: Pattern, gesture: Gesture, pen: Pen): Pattern {
  const { kind, noteId, ids, from, to, isMoved } = gesture
  const grid = gesture.ignoreGrid ? null : pen.grid
  if (kind === 'box') return pattern
  if (kind === 'draw') {
    const length = patternBeats(pattern)
    // The grid square that was pressed, not the nearest line.
    const beat = Math.min(length - MIN_NOTE_BEATS, grid === null ? from.beat : Math.floor(from.beat / grid + 1e-6) * grid)
    const drawn = Math.max(grid ?? MIN_NOTE_BEATS, snapBeat(to.beat, grid) - beat)
    const lengthBeats = Math.min(length - beat, isMoved ? drawn : pen.lengthBeats)
    const note = { id: noteId, pitch: from.pitch, beat, lengthBeats, velocity: pen.velocity }
    return { ...pattern, notes: [...pattern.notes, note] }
  }
  const held = pattern.notes.find(({ id }) => id === noteId)
  if (!held || !isMoved) return pattern
  const delta = to.beat - from.beat
  if (kind === 'move') {
    return moveNotes(pattern, ids, draggedStart(held.beat, delta, grid) - held.beat, to.pitch - from.pitch)
  }
  const end = held.beat + held.lengthBeats
  return resizeNotes(pattern, ids, draggedStart(end, delta, grid) - end, grid ?? MIN_NOTE_BEATS)
}

interface Options {
  studio: Studio
  state: StudioState
  trackId: Id
  clip: NoteClip
  surface: RefObject<HTMLDivElement | null>
  pen: Pen
  onPen(change: Partial<Pen>): void
  disabled: boolean
}

/** Pointer gestures on the notes. Until the pointer is let go they only show what would happen. */
export function usePianoRoll({ studio, state, trackId, clip, surface, pen, onPen, disabled }: Options) {
  const [selected, setSelected] = useState(NONE)
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const current = useRef<Gesture | null>(null)
  const set = useCallback((next: Gesture | null) => {
    current.current = next
    setGesture(next)
  }, [])
  /** The last press, to tell a double-click on one note from two separate clicks. */
  const lastPress = useRef<{ noteId: Id | null; at: number }>({ noteId: null, at: -Infinity })
  /** Where a finger went down that may yet turn out to be scrolling. */
  const tap = useRef<{ x: number; y: number } | null>(null)

  const isLost = gesture !== null && (disabled || gesture.stepCount !== state.stepCount)
  useEffect(() => {
    if (isLost) set(null)
  }, [isLost, set])
  const live = isLost ? null : gesture
  const pattern = live ? result(clip.pattern, live, pen) : clip.pattern
  const selection = new Set(live?.kind === 'box' ? notesInBox(clip.pattern, live.from, live.to) : selected)

  const preview = useRef<{ pitch: number; timer: ReturnType<typeof setTimeout> } | null>(null)
  const stopPreview = useCallback(() => {
    if (!preview.current) return
    clearTimeout(preview.current.timer)
    studio.noteOff(trackId, preview.current.pitch)
    preview.current = null
  }, [studio, trackId])
  /** Lets a note be heard briefly, unless the song is playing. */
  const play = useCallback(
    (pitch: number) => {
      stopPreview()
      if (studio.getState().isPlaying) return
      studio.noteOn(trackId, pitch)
      preview.current = { pitch, timer: setTimeout(stopPreview, PREVIEW_MS) }
    },
    [stopPreview, studio, trackId],
  )
  useEffect(() => stopPreview, [stopPreview])

  const toPlace = useCallback(
    (clientX: number, clientY: number): Place => {
      const { left, top, width, height } = surface.current!.getBoundingClientRect()
      const length = patternBeats(clip.pattern)
      return {
        beat: Math.min(length, Math.max(0, ((clientX - left) / width) * length)),
        pitch: Math.min(HIGHEST, Math.max(LOWEST, HIGHEST - Math.floor(((clientY - top) / height) * PITCHES))),
      }
    },
    [clip.pattern, surface],
  )

  const isActive = live !== null
  useEffect(() => {
    if (!isActive) return
    const cancel = () => {
      set(null)
      stopPreview()
    }
    const follow = (event: PointerEvent): Gesture => {
      const before = current.current!
      const reach = Math.max(Math.abs(event.clientX - before.clientX), Math.abs(event.clientY - before.clientY))
      const to = toPlace(event.clientX, event.clientY)
      const isMoved = before.isMoved || reach > SLOP_PX
      // A drag is not the first half of a double-click.
      if (isMoved) lastPress.current.noteId = null
      return { ...before, to, isMoved, ignoreGrid: event.altKey }
    }
    const heldPitch = (next: Gesture) =>
      result(clip.pattern, next, pen).notes.find(({ id }) => id === next.noteId)?.pitch
    const onMove = (event: PointerEvent) => {
      if (!current.current) return
      // The button was let go somewhere the page could not see.
      if (event.buttons === 0) return cancel()
      const before = heldPitch(current.current)
      const next = follow(event)
      set(next)
      const after = heldPitch(next)
      if (after !== undefined && after !== before) play(after)
    }
    const onUp = (event: PointerEvent) => {
      if (!current.current) return
      const last = follow(event)
      set(null)
      if (last.stepCount !== studio.getState().stepCount) return
      if (last.kind === 'box') return setSelected(new Set(notesInBox(clip.pattern, last.from, last.to)))
      // A plain click on one of several selected notes chooses just that one.
      if (last.kind !== 'draw' && !last.isMoved) return setSelected(new Set([last.noteId]))
      const next = result(clip.pattern, last, pen)
      const note = next.notes.find(({ id }) => id === last.noteId)
      if (note && last.kind !== 'move') onPen({ lengthBeats: note.lengthBeats })
      studio.setPattern(clip.id, next, null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      cancel()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [clip, isActive, onPen, pen, play, set, stopPreview, studio, toPlace])

  const onPointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0 || !event.isPrimary || disabled) return
    const target = event.target as HTMLElement
    const noteId = target.closest<HTMLElement>('[data-note]')?.dataset.note ?? null
    const isAgain = noteId !== null && lastPress.current.noteId === noteId && event.timeStamp - lastPress.current.at < DOUBLE_CLICK_MS
    lastPress.current = { noteId, at: event.timeStamp }
    if (isAgain && !event.shiftKey) {
      const notes = clip.pattern.notes.filter(({ id }) => id !== noteId)
      studio.setPattern(clip.id, { ...clip.pattern, notes }, null)
      return
    }
    // Only the selected notes move under a finger. Anywhere else it may be scrolling, so wait for it to lift.
    tap.current = null
    if (event.pointerType === 'touch' && (noteId === null || !selected.has(noteId))) {
      tap.current = { x: event.clientX, y: event.clientY }
      return
    }
    const from = toPlace(event.clientX, event.clientY)
    const begin = (kind: Gesture['kind'], id: Id, ids: ReadonlySet<Id>) => {
      set({
        kind,
        noteId: id,
        ids,
        from,
        to: from,
        clientX: event.clientX,
        clientY: event.clientY,
        isMoved: false,
        ignoreGrid: event.altKey,
        stepCount: state.stepCount,
      })
    }
    if (noteId === null) {
      if (event.shiftKey) return begin('box', '', NONE)
      const id = crypto.randomUUID()
      setSelected(new Set([id]))
      play(from.pitch)
      return begin('draw', id, NONE)
    }
    if (event.shiftKey) {
      const next = new Set(selected)
      if (!next.delete(noteId)) next.add(noteId)
      return setSelected(next)
    }
    const ids = selected.has(noteId) ? selected : new Set([noteId])
    setSelected(ids)
    play(clip.pattern.notes.find(({ id }) => id === noteId)!.pitch)
    begin(target.dataset.part === 'end' ? 'resize' : 'move', noteId, ids)
  }

  const onPointerUp = (event: ReactPointerEvent) => {
    const from = tap.current
    if (!from || !event.isPrimary) return
    tap.current = null
    if (disabled || Math.max(Math.abs(event.clientX - from.x), Math.abs(event.clientY - from.y)) > TAP_SLOP_PX) return
    const note = clip.pattern.notes.find(({ id }) => id === lastPress.current.noteId)
    if (note) {
      setSelected(new Set([note.id]))
      return play(note.pitch)
    }
    const place = toPlace(from.x, from.y)
    const id = crypto.randomUUID()
    const drawn: Gesture = {
      kind: 'draw',
      noteId: id,
      ids: NONE,
      from: place,
      to: place,
      clientX: from.x,
      clientY: from.y,
      isMoved: false,
      ignoreGrid: false,
      stepCount: state.stepCount,
    }
    setSelected(new Set([id]))
    play(place.pitch)
    studio.setPattern(clip.id, result(clip.pattern, drawn, pen), null)
  }
  const onPointerCancel = () => {
    tap.current = null
  }

  const box = live?.kind === 'box' ? { from: live.from, to: live.to } : null
  return { pattern, selection, setSelected, box, isDragging: isActive, onPointerDown, onPointerUp, onPointerCancel, play }
}
