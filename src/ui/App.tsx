import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { useStudio } from '../app/useStudio'
import { HEADS_WIDTH, NARROW_HEADS_WIDTH } from './drawTimeline'
import { EditBar } from './EditBar'
import { EffectsPanel } from './EffectsPanel'
import { ExportDialog } from './ExportDialog'
import { InputPanel } from './InputPanel'
import { InputStrip } from './InputStrip'
import { isTyping } from './isTyping'
import { MixerPanel } from './MixerPanel'
import { NotesPanel } from './NotesPanel'
import { Errors } from './Errors'
import { Notice } from './Notice'
import { ProjectsDialog } from './ProjectsDialog'
import { Timeline } from './Timeline'
import { TrackHeads } from './TrackHeads'
import { TransportBar } from './TransportBar'
import { NARROW, useMedia } from './useMedia'

export function App() {
  const { studio, state } = useStudio()
  const board = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const headsWidth = useMedia(NARROW) ? NARROW_HEADS_WIDTH : HEADS_WIDTH
  const ready = state.phase === 'ready'
  const [wantsPanel, setWantsPanel] = useState(false)
  const [isExportOpen, setExportOpen] = useState(false)
  const [areProjectsOpen, setProjectsOpen] = useState(false)
  const isWindowOpen = isExportOpen || areProjectsOpen
  // Recording needs the microphone, so it closes the panel.
  const isPanelOpen = wantsPanel && state.recording === 'off'
  if (wantsPanel && state.recording !== 'off') setWantsPanel(false)

  const removeSelected = useCallback(() => {
    studio.removeSelected()
    // The focused clip or button is gone or disabled, so keep the keyboard on the timeline.
    board.current?.querySelector<HTMLElement>('.timeline')?.focus({ preventScroll: true })
  }, [studio])

  useEffect(() => {
    // An open window keeps the keyboard to itself.
    if (!ready || isWindowOpen) return
    // A button reached with the keyboard keeps Space for itself; one just clicked with the mouse does not.
    let usingPointer = false
    const onPointer = () => {
      usingPointer = true
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.code === 'Tab') usingPointer = false
      const hasCommand = event.ctrlKey || event.metaKey
      // A menu needs plain keys, but unlike a text field it has no undo of its own.
      if (event.repeat || (isTyping(event.target) && !(hasCommand && event.target instanceof HTMLSelectElement))) return
      const key = event.key.toLowerCase()
      const run = (action: () => unknown) => {
        event.preventDefault()
        action()
      }
      if (event.altKey) return
      if (hasCommand) {
        if (key === 'z') run(event.shiftKey ? studio.redo : studio.undo)
        if (key === 'y') run(studio.redo)
        if (key === 'd') run(() => studio.duplicate())
        return
      }
      if (key === 'r') return run(studio.toggleRecord)
      if (key === 's') return run(studio.splitSelected)
      if ((key === 'delete' || key === 'backspace') && studio.getState().selectedClipId) return run(removeSelected)
      if (event.code !== 'Space') return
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
  }, [isWindowOpen, ready, removeSelected, studio])

  if (state.phase === 'loading') return <Notice title="Opening your project…" />
  if (state.phase === 'locked') {
    return (
      <Notice title="This project is open in another tab">
        Close the other tab, then reload this one. Only one tab can edit at a time, so your work can't be overwritten.
      </Notice>
    )
  }
  if (state.phase === 'noStorage') {
    return (
      <Notice title="Takeshed can't keep your work here">
        Your browser won't let this page store files. That can happen in a private window, or when the disk is full. Try an
        ordinary window of a recent Chrome, Edge or Firefox.
      </Notice>
    )
  }
  const projectsWindow = areProjectsOpen && (
    <ProjectsDialog studio={studio} state={state} onClose={() => setProjectsOpen(false)} />
  )
  if (state.phase === 'blocked') {
    return (
      <Notice title="This project can't be opened">
        <Errors studio={studio} state={state} />
        {state.isImporting ? 'Opening the file…' : state.blockedReason}
        <button type="button" className="toggle" onClick={() => setProjectsOpen(true)}>
          Projects
        </button>
        {projectsWindow}
      </Notice>
    )
  }

  const pickFiles = () => picker.current!.click()

  return (
    <div
      className="studio"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        void studio.openFiles([...event.dataTransfer.files])
      }}
    >
      <TransportBar studio={studio} state={state} onExport={() => setExportOpen(true)} onProjects={() => setProjectsOpen(true)} />
      <InputStrip
        studio={studio}
        state={state}
        isPanelOpen={isPanelOpen}
        onTogglePanel={() => setWantsPanel(!isPanelOpen)}
      />
      {isPanelOpen && <InputPanel studio={studio} state={state} />}
      <Errors studio={studio} state={state} />
      <EditBar studio={studio} state={state} onDelete={removeSelected} onImport={pickFiles} />
      <div className="board" ref={board} style={{ '--heads': `${headsWidth}px` } as CSSProperties}>
        <TrackHeads studio={studio} state={state} />
        <Timeline studio={studio} state={state} board={board} headsWidth={headsWidth} />
        {state.project.tracks.length === 0 && (
          <div className="empty">
            <h2>Nothing on tape yet</h2>
            <p>
              Press Record to use your microphone, or drop WAV or MP3 files here. Each file gets its own track. For drums or
              a synth, press Add track.
            </p>
            <button type="button" className="primary" onClick={pickFiles}>
              Import audio files
            </button>{' '}
            <button type="button" className="toggle" onClick={() => void studio.openDemo()}>
              Open the demo song
            </button>
          </div>
        )}
      </div>
      {state.drawer === 'mixer' && <MixerPanel studio={studio} state={state} />}
      {state.drawer === 'effects' && <EffectsPanel studio={studio} state={state} />}
      {state.drawer === 'notes' && <NotesPanel studio={studio} state={state} />}
      {projectsWindow}
      {isExportOpen && <ExportDialog studio={studio} state={state} onClose={() => setExportOpen(false)} />}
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
