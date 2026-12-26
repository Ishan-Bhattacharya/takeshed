import { useEffect, useState } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { LevelMeter } from './LevelMeter'

interface Props {
  studio: Studio
  state: StudioState
  isPanelOpen: boolean
  onTogglePanel(): void
}

/** The line under the transport: the microphone, its level, and what recording is doing. */
export function InputStrip({ studio, state, isPanelOpen, onTogglePanel }: Props) {
  const { recording, project, isCalibrating, inputLabel } = state
  const hasTake = Object.values(project.assets).some((asset) => /^Recording \d+$/.test(asset.name))
  return (
    <div className={`strip ${recording}`}>
      <button
        type="button"
        className="plain"
        aria-expanded={isPanelOpen}
        disabled={recording !== 'off' || isCalibrating}
        onClick={onTogglePanel}
      >
        Input settings
      </button>
      <LevelMeter label="Input level" read={() => studio.meter} />
      {inputLabel && (
        <span className="input-name" title={inputLabel}>
          {inputLabel}
        </span>
      )}
      <Status studio={studio} state={state} />
      {recording === 'off' && !hasTake && (
        <p className="tip">Wear headphones when recording, so the microphone doesn't pick up the other tracks.</p>
      )}
    </div>
  )
}

function Status({ studio, state }: Pick<Props, 'studio' | 'state'>) {
  const { recording, project } = state
  const [beatsLeft, setBeatsLeft] = useState(0)

  useEffect(() => {
    if (recording !== 'counting') return
    let frame = 0
    const show = () => {
      const beats = Math.ceil((studio.transport.countInSec * project.bpm) / 60)
      setBeatsLeft(Math.min(project.beatsPerBar, Math.max(1, beats)))
      frame = requestAnimationFrame(show)
    }
    show()
    return () => cancelAnimationFrame(frame)
  }, [recording, project.bpm, project.beatsPerBar, studio])

  const words = {
    off: '',
    starting: 'Opening the microphone…',
    counting: String(beatsLeft || project.beatsPerBar),
    recording: 'Recording',
    finishing: 'Saving your take…',
  }[recording]
  return (
    <strong className="take-status" role="status" aria-label="Recording status">
      {words}
    </strong>
  )
}
