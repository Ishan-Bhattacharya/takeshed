import { useEffect, useState } from 'react'
import type { Studio, StudioState } from '../app/studio'

export function InputPanel({ studio, state }: { studio: Studio; state: StudioState }) {
  const { inputs, inputId, inputLabel, isCalibrating, latencySec, storageProtected } = state
  const [result, setResult] = useState('')

  // The microphone is only open while this panel is, so its level can be checked.
  useEffect(() => {
    void studio.openPreview()
    return () => void studio.closePreview()
  }, [studio])

  const check = async () => {
    setResult('')
    const measured = await studio.calibrate()
    setResult(
      measured.ok
        ? `Measured ${Math.round(measured.delaySec * 1000)} ms. New takes will be lined up using this.`
        : "Couldn't hear the clicks clearly. Turn the volume up, hold the microphone closer, and try again.",
    )
    await studio.openPreview()
  }

  return (
    <section className="input-panel" aria-label="Input settings">
      {/* Where the line above has no room for it. */}
      <p className="panel-tip">Wear headphones when recording, so the microphone doesn't pick up the other tracks.</p>
      <div className="field">
        <label htmlFor="microphone">Microphone</label>
        <select
          id="microphone"
          value={inputId ?? ''}
          disabled={isCalibrating}
          onChange={(event) => {
            setResult('')
            void studio.chooseInput(event.target.value || null)
          }}
        >
          <option value="">Browser default</option>
          {inputs
            .filter((input) => input.deviceId !== 'default')
            .map((input) => (
              <option key={input.deviceId} value={input.deviceId}>
                {input.label}
              </option>
            ))}
        </select>
      </div>

      <div className="field timing">
        <div className="timing-row">
          <button type="button" className="plain" disabled={isCalibrating} onClick={() => void check()}>
            {isCalibrating ? 'Listening…' : 'Check timing'}
          </button>
          <Delay
            // Starts afresh when the stored value changes.
            key={`${inputLabel} ${latencySec}`}
            latencySec={latencySec}
            disabled={isCalibrating || inputLabel === null}
            onChange={studio.setLatency}
          />
          {latencySec !== null && (
            <button type="button" className="plain" disabled={isCalibrating} onClick={() => studio.setLatency(null)}>
              Use browser estimate
            </button>
          )}
        </div>
        <p>
          Lines new takes up with the beat. Hold one side of your headphones against the microphone, then press Check
          timing. You will hear eight clicks.
        </p>
        <p role="status" aria-label="Timing result">
          {result}
        </p>
      </div>

      {storageProtected === false && (
        <p className="storage-note">
          Your browser hasn't promised to keep saved audio, and may clear it if this computer runs low on space. Keep
          copies of anything important.
        </p>
      )}
    </section>
  )
}

interface DelayProps {
  latencySec: number | null
  disabled: boolean
  onChange(latencySec: number | null): void
}

function Delay({ latencySec, disabled, onChange }: DelayProps) {
  const saved = latencySec === null ? '' : String(Math.round(latencySec * 1000))
  const [draft, setDraft] = useState(saved)
  const commit = () => {
    if (draft !== saved) onChange(draft.trim() === '' ? null : Number(draft) / 1000)
  }
  return (
    <label className="delay">
      <input
        type="number"
        aria-label="Delay in milliseconds"
        min={0}
        max={500}
        placeholder="Auto"
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') setDraft(saved)
        }}
      />
      ms delay
    </label>
  )
}
