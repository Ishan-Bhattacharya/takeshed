import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { isSharp, moveNotes, noteName, resizeNotes, spokenNote, spokenPlace } from '../model/noteEdits'
import { HIGHEST, LOWEST, MIN_NOTE_BEATS, NORMAL, patternBeats, type NoteClip, type Pattern } from '../model/notes'
import type { Id, Track } from '../model/project'
import type { Grid } from '../model/snap'
import { formatShare } from './mixFormat'
import { PlayKeys, type PlayKeysState } from './PlayKeys'
import { Slider } from './Slider'
import { PITCHES, usePianoRoll, type Pen } from './usePianoRoll'
import { COARSE, useMedia } from './useMedia'
import { usePlayingBeat } from './usePlayingBeat'

/** The height of a key, and the least width of a beat. */
const FINE = { rowPx: 14, beatPx: 48 }
const FOR_FINGERS = { rowPx: 24, beatPx: 96 }
const MIDDLE_C = 60
const OCTAVE = 12
/** Arrow keys and the brackets move by this much when the grid is off. */
const KEY_BEATS_WITHOUT_GRID = 1 / 16
const PLAYHEAD_BEATS = 1 / 32
const GRIDS: [Grid, string][] = [
  [1, '1 beat'],
  [0.5, '1/2 beat'],
  [0.25, '1/4 beat'],
  [0.125, '1/8 beat'],
]

interface Props {
  studio: Studio
  state: StudioState
  track: Track
  clip: NoteClip
  pen: Pen
  playKeys: PlayKeysState
  onPlayKeys(change: Partial<PlayKeysState>): void
  onPen(change: Partial<Pen>): void
  disabled: boolean
}

export function PianoRoll({ studio, state, track, clip, pen, onPen, playKeys, onPlayKeys, disabled }: Props) {
  const isCoarse = useMedia(COARSE)
  const { rowPx, beatPx } = isCoarse ? FOR_FINGERS : FINE
  const scroller = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const { pattern, selection, setSelected, box, isDragging, onPointerDown, onPointerUp, onPointerCancel, play } = usePianoRoll({
    studio,
    state,
    trackId: track.id,
    clip,
    surface,
    pen,
    onPen,
    disabled,
  })
  const [placed, setCursor] = useState({ pitch: MIDDLE_C, beat: 0 })
  const length = patternBeats(pattern)
  const chosen = pattern.notes.filter(({ id }) => selection.has(id))
  const step = pen.grid ?? KEY_BEATS_WITHOUT_GRID
  // The pattern may have become shorter since.
  const cursor = { ...placed, beat: Math.min(length - step, placed.beat) }

  // Opens around the notes, or two octaves in the middle.
  const initialPitches = useRef(clip.pattern.notes.map(({ pitch }) => pitch))
  useLayoutEffect(() => {
    const pitches = initialPitches.current
    const middle = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : MIDDLE_C
    const element = scroller.current!
    element.scrollTop = (HIGHEST - middle + 0.5) * rowPx - element.clientHeight / 2
  }, [rowPx])

  const hasSelection = chosen.length > 0
  const cursorMark = useRef<HTMLSpanElement>(null)
  const reveal = () =>
    requestAnimationFrame(() => {
      const target = surface.current?.querySelector('[aria-selected="true"]') ?? cursorMark.current
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })

  /** Repeats of one kind on the same notes, as when a key is held, are one undo step. */
  const repeated = (kind: string) => [kind, ...chosen.map(({ id }) => id)].join()
  const edit = (next: Pattern, gesture: string | null = null) => {
    studio.setPattern(clip.id, next, gesture)
    reveal()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const isCommand = event.ctrlKey || event.metaKey
    if (isCommand && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      return setSelected(new Set(pattern.notes.map(({ id }) => id)))
    }
    // The brackets need a key combination of their own on many keyboards.
    const sideways = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    const longer = event.altKey ? sideways : { '[': -1, ']': 1 }[event.key]
    // Otherwise the browser would leave the page.
    if (event.altKey && sideways) event.preventDefault()
    if (isCommand || (event.altKey && !sideways)) return
    if (event.key === 'Escape' && hasSelection) {
      event.stopPropagation()
      return setSelected(new Set())
    }
    // A drag in progress has the notes for now. Scrolling would move them under the pointer.
    if (isDragging) return event.preventDefault()
    if (disabled) return

    if (longer) {
      if (!hasSelection) return
      const next = resizeNotes(pattern, selection, longer * step, pen.grid ?? MIN_NOTE_BEATS)
      onPen({ lengthBeats: next.notes.find(({ id }) => id === chosen[0]!.id)!.lengthBeats })
      return edit(next, repeated('length'))
    }
    const semitones = ({ ArrowUp: 1, ArrowDown: -1 }[event.key] ?? 0) * (event.shiftKey ? OCTAVE : 1)
    const beats = ({ ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0) * step
    if (semitones || beats) {
      event.preventDefault()
      if (hasSelection) {
        const next = moveNotes(pattern, selection, beats, semitones)
        edit(next, repeated('move'))
        if (semitones && chosen.length === 1) play(next.notes.find(({ id }) => id === chosen[0]!.id)!.pitch)
        return
      }
      setCursor({
        pitch: Math.min(HIGHEST, Math.max(LOWEST, cursor.pitch + semitones)),
        beat: Math.min(length - step, Math.max(0, cursor.beat + beats)),
      })
      return reveal()
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && hasSelection) {
      return edit({ ...pattern, notes: pattern.notes.filter(({ id }) => !selection.has(id)) })
    }
    if (event.key === 'Enter' && !event.repeat) {
      event.preventDefault()
      if (hasSelection) return setSelected(new Set())
      const under = pattern.notes.findLast(
        ({ pitch, beat, lengthBeats }) => pitch === cursor.pitch && beat <= cursor.beat && cursor.beat < beat + lengthBeats,
      )
      if (under) return setSelected(new Set([under.id]))
      const lengthBeats = Math.min(pen.lengthBeats, length - cursor.beat)
      const note = { id: crypto.randomUUID(), ...cursor, lengthBeats, velocity: pen.velocity }
      setCursor({ ...cursor, beat: Math.min(length - step, cursor.beat + lengthBeats) })
      play(note.pitch)
      edit({ ...pattern, notes: [...pattern.notes, note] })
    }
  }

  const place = (pitch: number, beat: number, beats: number): CSSProperties => ({
    top: (HIGHEST - pitch) * rowPx,
    left: `${(beat / length) * 100}%`,
    width: `${(beats / length) * 100}%`,
  })

  return (
    <div className="roll" style={{ '--track': track.color, '--row': `${rowPx}px` } as CSSProperties}>
      <div className="roll-bar">
        <label>
          Grid
          <select
            value={pen.grid ?? ''}
            disabled={disabled}
            title="Hold Alt while dragging to ignore this"
            onChange={(event) => onPen({ grid: Number(event.target.value) })}
          >
            {GRIDS.map(([grid, name]) => (
              <option key={grid} value={grid ?? ''}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <Slider
          label="Loudness"
          value={chosen[0]?.velocity ?? pen.velocity}
          min={0.05}
          max={1}
          step={0.05}
          reset={NORMAL}
          format={formatShare}
          disabled={disabled}
          onChange={(velocity, drag) => {
            onPen({ velocity })
            const notes = pattern.notes.map((note) => (selection.has(note.id) ? { ...note, velocity } : note))
            if (hasSelection) studio.setPattern(clip.id, { ...pattern, notes }, drag ?? repeated('loudness'))
          }}
        />
        <PlayKeys
          studio={studio}
          trackId={track.id}
          type="synth"
          keys={playKeys}
          onKeys={onPlayKeys}
          disabled={state.isCalibrating}
        />
        {!playKeys.isOn && (
          <span className="roll-help">
            {isCoarse
              ? 'Tap to add a note, double-tap to remove it. Drag a selected note to move it.'
              : 'Click to add a note, double-click to remove it. Shift+drag selects several.'}
          </span>
        )}
      </div>
      {/* Some browsers stop at anything that scrolls when tabbing. The notes inside do that job. */}
      <div className="roll-scroll" ref={scroller} tabIndex={-1}>
        <PianoKeys studio={studio} trackId={track.id} disabled={disabled} />
        <div
          ref={surface}
          className="roll-notes"
          role="listbox"
          aria-label="Notes in the pattern"
          aria-multiselectable
          aria-describedby="roll-keys"
          aria-activedescendant={chosen.length === 1 ? `note-${chosen[0]!.id}` : undefined}
          tabIndex={0}
          style={{
            height: PITCHES * rowPx,
            minWidth: length * beatPx,
            '--beats': length,
            '--grid': length / (pen.grid ?? 1),
          } as CSSProperties}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onKeyDown={onKeyDown}
        >
          {pattern.notes.map((note) => (
            <div
              key={note.id}
              id={`note-${note.id}`}
              className="note"
              role="option"
              aria-label={spokenNote(note)}
              aria-selected={selection.has(note.id)}
              data-note={note.id}
              style={{ ...place(note.pitch, note.beat, note.lengthBeats), '--loudness': note.velocity } as CSSProperties}
            >
              <span data-part="end" />
            </div>
          ))}
          {!hasSelection && <span ref={cursorMark} className="roll-cursor" style={place(cursor.pitch, cursor.beat, step)} />}
          {box && (
            <span
              className="roll-box"
              style={{
                ...place(Math.max(box.from.pitch, box.to.pitch), Math.min(box.from.beat, box.to.beat), Math.abs(box.to.beat - box.from.beat)),
                height: (Math.abs(box.to.pitch - box.from.pitch) + 1) * rowPx,
              }}
            />
          )}
          <Playhead studio={studio} state={state} clip={clip} />
        </div>
      </div>
      <p id="roll-keys" className="unseen">
        Arrow keys move the cursor, and Enter adds a note there or selects the one under it. With a note selected, arrow
        keys move it, square brackets or Alt with the side arrows change its length and Delete removes it.
      </p>
      <p className="unseen" aria-live="polite">
        {hasSelection ? (chosen.length === 1 ? spokenNote(chosen[0]!) : `${chosen.length} notes`) : spokenPlace(cursor.pitch, cursor.beat)}
      </p>
    </div>
  )
}

function Playhead({ studio, state, clip }: { studio: Studio; state: StudioState; clip: NoteClip }) {
  const beat = usePlayingBeat(studio, state, clip, PLAYHEAD_BEATS)
  if (beat === null) return null
  return <span className="roll-playhead" style={{ left: `${(beat / patternBeats(clip.pattern)) * 100}%` }} />
}

const KEYS = Array.from({ length: PITCHES }, (_, i) => HIGHEST - i)

/** Each key sounds for as long as it is held. */
function PianoKeys({ studio, trackId, disabled }: { studio: Studio; trackId: Id; disabled: boolean }) {
  const held = useRef<number | null>(null)
  const release = useCallback(() => {
    if (held.current !== null) studio.noteOff(trackId, held.current)
    held.current = null
  }, [studio, trackId])
  useEffect(() => {
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    window.addEventListener('blur', release)
    return () => {
      release()
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('blur', release)
    }
  }, [release])
  return (
    <div className="piano" aria-hidden="true">
      {KEYS.map((pitch) => (
        <div
          key={pitch}
          className={isSharp(pitch) ? 'sharp' : undefined}
          style={{ height: 'var(--row)' }}
          data-pitch={pitch}
          onPointerDown={(event) => {
            if (event.button !== 0 || disabled) return
            release()
            held.current = pitch
            studio.noteOn(trackId, pitch)
          }}
        >
          {pitch % OCTAVE === 0 && noteName(pitch)}
        </div>
      ))}
    </div>
  )
}
