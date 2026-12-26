import { useEffect, useRef } from 'react'
import { useStudio } from '../app/useStudio'
import { Timeline } from './Timeline'
import { TrackHeads } from './TrackHeads'
import { TransportBar } from './TransportBar'

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement

export function App() {
  const { studio, state } = useStudio()
  const board = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const ready = state.phase === 'ready'

  useEffect(() => {
    if (!ready) return
    // A button reached with the keyboard keeps Space for itself; one just clicked with the mouse does not.
    let usingPointer = false
    const onPointer = () => {
      usingPointer = true
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.code === 'Tab') usingPointer = false
      if (event.code !== 'Space' || event.repeat || isTyping(event.target)) return
      if (event.target instanceof HTMLButtonElement && !usingPointer) return
      event.preventDefault()
      void studio.togglePlay()
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [ready, studio])

  if (state.phase === 'loading') return <Notice title="Opening your project…" />
  if (state.phase === 'locked') {
    return (
      <Notice title="This project is open in another tab">
        Close the other tab, then reload this one. Only one tab can edit at a time, so your work can't be overwritten.
      </Notice>
    )
  }
  if (state.phase === 'blocked') return <Notice title="This project can't be opened">{state.blockedReason}</Notice>

  const pickFiles = () => picker.current!.click()

  return (
    <div
      className="studio"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        void studio.importFiles([...event.dataTransfer.files])
      }}
    >
      <TransportBar studio={studio} state={state} onImport={pickFiles} />
      {state.errors.length > 0 && (
        <div className="errors" role="alert">
          <ul>
            {state.errors.map((message, i) => (
              <li key={i}>{message}</li>
            ))}
          </ul>
          <button type="button" onClick={studio.dismissErrors}>
            Dismiss
          </button>
        </div>
      )}
      <div className="board" ref={board}>
        <TrackHeads studio={studio} project={state.project} />
        <Timeline studio={studio} state={state} board={board} />
        {state.project.tracks.length === 0 && (
          <div className="empty">
            <h2>Nothing on tape yet</h2>
            <p>Drop WAV or MP3 files here, or choose them from your computer. Each file gets its own track.</p>
            <button type="button" className="primary" onClick={pickFiles}>
              Import audio files
            </button>
          </div>
        )}
      </div>
      <input
        ref={picker}
        type="file"
        accept="audio/*"
        multiple
        hidden
        onChange={(event) => {
          void studio.importFiles([...(event.target.files ?? [])])
          // Lets the same file be chosen again.
          event.target.value = ''
        }}
      />
    </div>
  )
}

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="notice">
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </main>
  )
}
