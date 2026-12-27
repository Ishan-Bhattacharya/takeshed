import { useEffect, useRef, useState } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { MAX_BPM, MIN_BPM } from '../model/commands'
import type { SaveStatus } from '../storage/autosave'
import { formatPosition } from './formatPosition'

const SAVE_TEXT: Record<SaveStatus, string> = { saved: 'Saved', saving: 'Saving…', failed: 'Not saved' }

interface Props {
  studio: Studio
  state: StudioState
  onExport(): void
  onProjects(): void
}

export function TransportBar({ studio, state, onExport, onProjects }: Props) {
  const { project, isPlaying, metronomeOn, saveStatus, isImporting, recording } = state
  const isBusy = recording !== 'off' || state.isCalibrating
  return (
    <header className="bar">
      <div className="identity">
        <span className="wordmark">Takeshed</span>
        <input
          className="project-name"
          aria-label="Project name"
          placeholder="Untitled"
          value={project.name}
          onChange={(event) => studio.dispatch({ type: 'renameProject', name: event.target.value })}
        />
        <button type="button" className="toggle" disabled={isBusy || isImporting} onClick={onProjects}>
          Projects
        </button>
      </div>

      <div className="controls">
        <button type="button" className="icon" aria-label="Back to start" disabled={isBusy} onClick={() => studio.seek(0)}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4 4h2.5v12H4zM16 4v12L7.5 10z" />
          </svg>
        </button>
        <button
          type="button"
          className="icon play"
          aria-label={isPlaying ? 'Stop' : 'Play'}
          disabled={state.isCalibrating || recording === 'starting' || recording === 'finishing'}
          onClick={() => void studio.togglePlay()}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d={isPlaying ? 'M5 5h10v10H5z' : 'M6 3.5v13L16.5 10z'} />
          </svg>
        </button>
        <button
          type="button"
          className="icon record"
          aria-label="Record"
          aria-pressed={recording !== 'off'}
          title="Record (R)"
          disabled={isImporting || state.isCalibrating || recording === 'finishing'}
          onClick={() => void studio.toggleRecord()}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="6.5" />
          </svg>
        </button>
        <Position studio={studio} state={state} />
        <Tempo bpm={project.bpm} disabled={isBusy} onChange={(bpm) => studio.dispatch({ type: 'setTempo', bpm })} />
        <button
          type="button"
          className="toggle metronome"
          aria-pressed={metronomeOn}
          title="Metronome"
          onClick={() => studio.setMetronome(!metronomeOn)}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M7.6 2h4.8l3.4 16H4.2zM9.2 4 7.5 12h2.6l3-6.6-.3-1.4zM7 14.2 6.6 16h6.8l-.4-1.8z" />
          </svg>
          <span>Metronome</span>
        </button>
      </div>

      <div className="actions">
        <span className={`save ${saveStatus}`} role="status">
          {SAVE_TEXT[saveStatus]}
        </span>
        <button
          type="button"
          className="primary"
          disabled={isBusy || isImporting || project.tracks.every((track) => track.clips.length === 0)}
          onClick={onExport}
        >
          Export
        </button>
      </div>
    </header>
  )
}

function Position({ studio, state }: Pick<Props, 'studio' | 'state'>) {
  const ref = useRef<HTMLSpanElement>(null)
  const { project, isPlaying } = state

  // Written directly so the page doesn't re-render on every frame.
  useEffect(() => {
    let frame = 0
    const show = () => {
      ref.current!.textContent = formatPosition(studio.transport.positionSec, project.bpm, project.beatsPerBar)
      if (isPlaying) frame = requestAnimationFrame(show)
    }
    show()
    return () => cancelAnimationFrame(frame)
  }, [studio, state, project, isPlaying])

  return <span ref={ref} className="position" role="timer" aria-label="Position" />
}

function Tempo({ bpm, disabled, onChange }: { bpm: number; disabled: boolean; onChange(bpm: number): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft.trim() !== '') onChange(Number(draft))
    setDraft(null)
  }
  return (
    <label className="tempo">
      <input
        type="number"
        aria-label="Tempo"
        min={MIN_BPM}
        max={MAX_BPM}
        disabled={disabled}
        value={draft ?? String(bpm)}
        onChange={(event) => {
          const text = event.target.value
          setDraft(text)
          // Apply usable values at once; half-typed ones wait for Enter or leaving the field.
          const value = Number(text)
          if (value >= MIN_BPM && value <= MAX_BPM) onChange(value)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') setDraft(null)
        }}
      />
      <span>BPM</span>
    </label>
  )
}
