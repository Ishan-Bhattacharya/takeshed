import type { Studio, StudioState } from '../app/studio'
import { HEADS_WIDTH, ROW_HEIGHT, RULER_HEIGHT } from './Timeline'

export function TrackHeads({ studio, state }: { studio: Studio; state: StudioState }) {
  const { project, armedTrackId } = state
  const isBusy = state.recording !== 'off' || state.isCalibrating
  return (
    <div className="heads" style={{ width: HEADS_WIDTH }}>
      <div className="heads-corner" style={{ height: RULER_HEIGHT }}>
        <span>
          {project.tracks.length} {project.tracks.length === 1 ? 'track' : 'tracks'}
        </span>
        <button type="button" className="add-track" disabled={isBusy} onClick={studio.addTrack}>
          Add track
        </button>
      </div>
      <ul>
        {project.tracks.map((track) => (
          <li key={track.id} style={{ height: ROW_HEIGHT }}>
            <span className="spine" style={{ background: track.color }} />
            <span className="track-name" title={track.name}>
              {track.name}
            </span>
            <button
              type="button"
              className="arm"
              aria-label={`Arm ${track.name}`}
              aria-pressed={track.id === armedTrackId}
              title="Record onto this track"
              disabled={isBusy}
              onClick={() => studio.armTrack(track.id === armedTrackId ? null : track.id)}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="5" />
              </svg>
            </button>
            <button
              type="button"
              className="remove"
              disabled={isBusy}
              aria-label={`Remove ${track.name}`}
              onClick={() => {
                if (window.confirm(`Remove "${track.name}"? This can't be undone yet.`)) {
                  studio.dispatch({ type: 'removeTrack', trackId: track.id })
                }
              }}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M5.5 4.1 10 8.6l4.5-4.5 1.4 1.4-4.5 4.5 4.5 4.5-1.4 1.4-4.5-4.5-4.5 4.5-1.4-1.4L8.6 10 4.1 5.5z" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
