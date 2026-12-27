import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { findClip } from '../model/clips'
import { ACCENT, BEATS_PER_BAR, DRUM_SOUNDS, isStep, NORMAL, STEP_BEATS, toggleStep, type NoteClip } from '../model/notes'
import { isNoteClip, type Track } from '../model/project'
import { newGesture } from './gesture'
import { NARROW, useMedia } from './useMedia'
import { usePlayingBeat } from './usePlayingBeat'

const STEPS_PER_BAR = BEATS_PER_BAR / STEP_BEATS
/** The column of the sounds' names. */
const NAMES = -1

interface Cell {
  /** A place in the list of sounds. */
  row: number
  /** Within the page shown. */
  step: number
}

interface Paint {
  gesture: number
  velocity: number | null
  last: Cell
  stepCount: number
}

interface Props {
  studio: Studio
  state: StudioState
  track: Track
  clip: NoteClip
  disabled: boolean
}

export function StepGrid({ studio, state, track, clip, disabled }: Props) {
  const { pattern } = clip
  /** A page is a bar, or half of one where a whole bar's steps would be too small to press. */
  const isHalved = useMedia(NARROW)
  const pageSteps = isHalved ? STEPS_PER_BAR / 2 : STEPS_PER_BAR
  const pageCount = (pattern.bars * STEPS_PER_BAR) / pageSteps
  /** The first step of the page chosen, so that it stays in view if the size of a page changes. */
  const [chosenStep, setChosenStep] = useState(0)
  const page = Math.min(Math.floor(chosenStep / pageSteps), pageCount - 1)
  const setPage = (next: number) => setChosenStep(next * pageSteps)
  const firstStep = page * pageSteps
  const [placed, setCursor] = useState<Cell>({ row: 0, step: 0 })
  const cursor = { ...placed, step: Math.min(placed.step, pageSteps - 1) }
  const grid = useRef<HTMLDivElement>(null)
  const paint = useRef<Paint | null>(null)
  const playingBeat = usePlayingBeat(studio, state, clip, STEP_BEATS)
  const playingStep = playingBeat === null ? null : playingBeat / STEP_BEATS

  /** The pattern as it is now, even if this has not been drawn again since. */
  const current = () => {
    const found = findClip(studio.getState().project, clip.id)?.clip
    return found && isNoteClip(found) ? found.pattern : null
  }
  const velocityAt = ({ row, step }: Cell) =>
    current()?.notes.find((note) => isStep(note, DRUM_SOUNDS[row]!.pitch, firstStep + step))?.velocity ?? null
  const set = (cells: Cell[], velocity: number | null, gesture: number) => {
    let next = current()
    if (!next || disabled) return
    for (const { row, step } of cells) {
      next = toggleStep(next, DRUM_SOUNDS[row]!.pitch, firstStep + step, velocity)
    }
    studio.setPattern(clip.id, next, gesture)
  }
  const play = (row: number) => {
    const { pitch } = DRUM_SOUNDS[row]!
    studio.noteOn(track.id, pitch)
    studio.noteOff(track.id, pitch)
  }

  /** Switches a step, or with an accent asked for, accents it or takes the accent away. */
  const press = (cell: Cell, wantsAccent: boolean): { gesture: number; velocity: number | null } => {
    const before = velocityAt(cell)
    const velocity = wantsAccent ? (before === ACCENT ? NORMAL : ACCENT) : before === null ? NORMAL : null
    const gesture = newGesture()
    set([cell], velocity, gesture)
    if (velocity !== null && !disabled && !state.isPlaying) play(cell.row)
    return { gesture, velocity }
  }

  const onPointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) return
    const cell = cellAt(event.target)
    if (!cell) return
    if (cell.step === NAMES) return disabled ? undefined : play(cell.row)
    // Lets a finger's movement reach the other steps.
    const target = event.target as Element
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
    paint.current = { ...press(cell, event.shiftKey), last: cell, stepCount: studio.getState().stepCount }
  }

  const onPointerMove = (event: ReactPointerEvent) => {
    const now = paint.current
    if (!now) return
    // The button was let go out of sight, or undo was used.
    if (event.buttons === 0 || disabled || studio.getState().stepCount !== now.stepCount) return void (paint.current = null)
    const cell = cellAt(document.elementFromPoint(event.clientX, event.clientY))
    if (!cell || cell.step === NAMES || (cell.row === now.last.row && cell.step === now.last.step)) return
    set(cellsBetween(now.last, cell), now.velocity, now.gesture)
    now.last = cell
  }

  useEffect(() => {
    const end = () => {
      paint.current = null
    }
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    return () => {
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
    }
  }, [])

  const moveTo = (cell: Cell) => {
    setCursor(cell)
    grid.current!.querySelector<HTMLElement>(`[data-row="${cell.row}"][data-step="${cell.step}"]`)!.focus()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const { row, step } = cursor
    const isName = step === NAMES
    const go = (cell: Cell) => {
      event.preventDefault()
      moveTo(cell)
    }
    switch (event.key) {
      case 'ArrowUp':
        return go({ row: Math.max(0, row - 1), step })
      case 'ArrowDown':
        return go({ row: Math.min(DRUM_SOUNDS.length - 1, row + 1), step })
      case 'ArrowLeft':
        if (step > 0 || (step === 0 && page === 0)) return go({ row, step: step - 1 })
        if (step === 0) {
          setPage(page - 1)
          return go({ row, step: pageSteps - 1 })
        }
        return event.preventDefault()
      case 'ArrowRight':
        if (step < pageSteps - 1) return go({ row, step: step + 1 })
        if (page < pageCount - 1) {
          setPage(page + 1)
          return go({ row, step: 0 })
        }
        return event.preventDefault()
      case 'Home':
        return go({ row, step: 0 })
      case 'End':
        return go({ row, step: pageSteps - 1 })
      case 'Enter':
        event.preventDefault()
        if (event.repeat || disabled) return
        if (isName) play(row)
        else press(cursor, event.shiftKey)
        return
      case 'Delete':
      case 'Backspace':
        event.preventDefault()
        if (!isName) set([cursor], null, newGesture())
        return
    }
  }

  return (
    <div className="steps" style={{ '--track': track.color, '--steps': pageSteps } as CSSProperties}>
      <div className="step-bars">
        {pageCount > 1 &&
          Array.from({ length: pageCount }, (_, i) => (
            <button
              key={i}
              type="button"
              aria-label={pageName(i, isHalved)}
              aria-pressed={i === page}
              className={playingStep !== null && Math.floor(playingStep / pageSteps) === i ? 'playing' : undefined}
              onClick={() => setPage(i)}
            >
              {/* On a halved bar, the bar and beat it starts at, as in the transport. */}
              {isHalved ? `${Math.floor(i / 2) + 1}.${i % 2 === 0 ? 1 : 1 + BEATS_PER_BAR / 2}` : i + 1}
            </button>
          ))}
      </div>
      <div className="step-numbers" aria-hidden="true">
        {Array.from({ length: pageSteps }, (_, step) => (
          <span key={step}>{((firstStep + step) % STEPS_PER_BAR) + 1}</span>
        ))}
      </div>
      <div
        ref={grid}
        className="step-grid"
        role="grid"
        aria-label="Steps"
        aria-disabled={disabled}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
        onFocus={(event) => {
          const cell = cellAt(event.target)
          if (cell) setCursor(cell)
        }}
      >
        {DRUM_SOUNDS.map(({ name, pitch }, row) => (
          <div key={pitch} role="row">
            <div
              role="rowheader"
              title="Play this sound"
              tabIndex={cursor.row === row && cursor.step === NAMES ? 0 : -1}
              data-row={row}
              data-step={NAMES}
            >
              {name}
            </div>
            {Array.from({ length: pageSteps }, (_, step) => {
              const inPattern = firstStep + step
              const velocity = pattern.notes.find((note) => isStep(note, pitch, inPattern))?.velocity
              const how = velocity === undefined ? 'off' : velocity >= ACCENT ? 'accented' : 'on'
              const inBar = `step ${(inPattern % STEPS_PER_BAR) + 1}`
              const place = pattern.bars > 1 ? `bar ${Math.floor(inPattern / STEPS_PER_BAR) + 1}, ${inBar}` : inBar
              return (
                <div
                  key={step}
                  role="gridcell"
                  aria-label={`${name}, ${place}, ${how}`}
                  tabIndex={cursor.row === row && cursor.step === step ? 0 : -1}
                  className={`${how}${inPattern === playingStep ? ' playing' : ''}`}
                  data-row={row}
                  data-step={step}
                />
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

const pageName = (page: number, isHalved: boolean) =>
  isHalved ? `Bar ${Math.floor(page / 2) + 1}, ${page % 2 === 0 ? 'first' : 'second'} half` : `Bar ${page + 1}`

function cellAt(target: EventTarget | null): Cell | null {
  if (!(target instanceof HTMLElement) || target.dataset.step === undefined) return null
  return { row: Number(target.dataset.row), step: Number(target.dataset.step) }
}

/** The cells on a straight line, because a quick hand skips some. */
function cellsBetween(from: Cell, to: Cell): Cell[] {
  const count = Math.max(Math.abs(to.row - from.row), Math.abs(to.step - from.step))
  return Array.from({ length: count }, (_, i) => {
    const share = (i + 1) / count
    return {
      row: Math.round(from.row + (to.row - from.row) * share),
      step: Math.round(from.step + (to.step - from.step) * share),
    }
  })
}
