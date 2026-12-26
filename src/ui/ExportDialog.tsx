import { useEffect, useRef, useState } from 'react'
import { exportFileName } from '../app/exportWav'
import type { ExportResult, Studio, StudioState } from '../app/studio'
import { mixLengthSec } from '../engine/render'
import { formatMinutes } from './formatPosition'

interface Props {
  studio: Studio
  state: StudioState
  onClose(): void
}

export function ExportDialog({ studio, state, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [result, setResult] = useState<ExportResult | null>(null)
  const { project, exporting } = state
  const missing = studio.missingAudio()

  useEffect(() => {
    ref.current!.showModal()
    // Closing this window ends an export in progress.
    return studio.cancelExport
  }, [studio])

  return (
    <dialog
      ref={ref}
      className="export"
      aria-labelledby="export-title"
      // Escape
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <h2 id="export-title">Export</h2>
      <p>
        <strong>{exportFileName(project.name)}</strong> {formatMinutes(mixLengthSec(project))}
      </p>
      {missing.length > 0 && (
        <p>
          {missing.join(', ')} couldn't be loaded, so {missing.length === 1 ? 'it' : 'they'} will be silent in the file.
        </p>
      )}
      {exporting && <progress aria-label="Export progress" value={exporting.fraction} />}
      {result && <p role={result.ok ? 'status' : 'alert'}>{result.ok ? describePeak(result.peakDb) : result.message}</p>}
      <div className="export-buttons">
        {!exporting && !result && (
          <button
            type="button"
            className="primary"
            autoFocus
            onClick={() => void studio.startExport().then((outcome) => outcome && setResult(outcome))}
          >
            Export WAV
          </button>
        )}
        <button type="button" className="toggle" onClick={onClose}>
          {result ? 'Close' : 'Cancel'}
        </button>
      </div>
    </dialog>
  )
}

function describePeak(peakDb: number): string {
  if (peakDb === -Infinity) return 'Exported, but the mix is silent.'
  const amount = Math.max(0.1, Math.abs(peakDb)).toFixed(1)
  return peakDb > 0
    ? `Exported. The mix is ${amount} dB too loud, so the loudest parts will distort. Turn Master down and export again.`
    : `Exported. The loudest part is at −${amount} dB.`
}
