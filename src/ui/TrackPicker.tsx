import type { Studio, StudioState } from '../app/studio'
import type { Track } from '../model/project'

/** Shown in a panel only where the panel hides the tracks themselves. */
export function TrackPicker({ studio, state, tracks }: { studio: Studio; state: StudioState; tracks: Track[] }) {
  const chosen = tracks.find(({ id }) => id === state.selectedTrackId)
  if (tracks.length === 0) return null
  return (
    <select
      className="track-picker"
      aria-label="Track"
      value={chosen?.id ?? ''}
      style={{ borderLeftColor: chosen?.color }}
      onChange={(event) => studio.selectTrack(event.target.value)}
    >
      {!chosen && (
        <option value="" disabled>
          Choose a track
        </option>
      )}
      {tracks.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  )
}
