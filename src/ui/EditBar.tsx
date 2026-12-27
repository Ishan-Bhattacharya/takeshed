import { useEffect, useState } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { canSplit } from '../model/clips'
import { GRIDS, type Grid } from '../model/snap'
import { secToBeats } from '../model/time'

const GRID_NAMES = new Map<Grid, string>([
  [null, 'Off'],
  [4, 'Bar'],
  [1, 'Beat'],
  [0.5, '1/2 beat'],
  [0.25, '1/4 beat'],
])

const DRAWERS = [
  ['mixer', 'Mixer'],
  ['effects', 'Effects'],
  ['notes', 'Notes'],
] as const

interface Props {
  studio: Studio
  state: StudioState
  onDelete(): void
  onImport(): void
}

export function EditBar({ studio, state, onDelete, onImport }: Props) {
  const isBusy = state.recording !== 'off' || state.isCalibrating
  const hasSelection = state.selectedClipId !== null && !isBusy
  const canSplitNow = useCanSplit(studio, state)
  return (
    <div className="edit" role="toolbar" aria-label="Edit">
      <button type="button" title="Undo (Ctrl+Z)" disabled={!state.canUndo} onClick={studio.undo}>
        Undo
      </button>
      <button type="button" title="Redo (Ctrl+Shift+Z)" disabled={!state.canRedo} onClick={studio.redo}>
        Redo
      </button>
      <label>
        <span className="snap-word">Snap</span>
        <select
          value={state.snap ?? 'off'}
          disabled={isBusy}
          title="Hold Alt while dragging to ignore this"
          onChange={(event) => studio.setSnap(event.target.value === 'off' ? null : Number(event.target.value))}
        >
          {GRIDS.map((grid) => (
            <option key={grid} value={grid ?? 'off'}>
              {GRID_NAMES.get(grid)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        title="Split the selected clip at the playhead (S)"
        disabled={!hasSelection || !canSplitNow}
        onClick={studio.splitSelected}
      >
        Split
      </button>
      <button type="button" title="Duplicate (Ctrl+D)" disabled={!hasSelection} onClick={() => studio.duplicate()}>
        Duplicate
      </button>
      <button type="button" title="Delete (Delete)" disabled={!hasSelection} onClick={onDelete}>
        Delete
      </button>
      <span className="space" />
      <button type="button" onClick={onImport} disabled={state.isImporting || isBusy}>
        {state.isImporting ? 'Importing…' : 'Import audio'}
      </button>
      {DRAWERS.map(([drawer, name]) => (
        <button
          key={drawer}
          type="button"
          aria-expanded={state.drawer === drawer}
          onClick={() => studio.setDrawer(state.drawer === drawer ? null : drawer)}
        >
          {name}
        </button>
      ))}
    </div>
  )
}

/** Whether the playhead is inside the selected clip. Re-renders only when that changes, not on every frame. */
function useCanSplit(studio: Studio, state: StudioState): boolean {
  const [can, setCan] = useState(false)
  const { project, selectedClipId, isPlaying } = state
  useEffect(() => {
    let frame = 0
    const check = () => {
      setCan(canSplit(project, selectedClipId, secToBeats(studio.transport.positionSec, project.bpm)))
      if (isPlaying) frame = requestAnimationFrame(check)
    }
    check()
    return () => cancelAnimationFrame(frame)
    // Any state change can move a stopped playhead.
  }, [studio, state, project, selectedClipId, isPlaying])
  return can
}
