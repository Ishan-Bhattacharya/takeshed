import type { Studio, StudioState } from '../app/studio'
import { AddTrackMenu } from './AddTrackMenu'
import { MuteSolo, TrackVolume } from './TrackControls'
import { HEADS_WIDTH, ROW_HEIGHT, RULER_HEIGHT } from './drawTimeline'

export function TrackHeads({ studio, state }: { studio: Studio; state: StudioState }) {
  const { project, armedTrackId, selectedTrackId } = state
  const isBusy = state.recording !== 'off' || state.isCalibrating
  return (
    <div className="heads" style={{ width: HEADS_WIDTH }}>
      <div className="heads-corner" style={{ height: RULER_HEIGHT }}>
        <span>
          {project.tracks.length} {project.tracks.length === 1 ? 'track' : 'tracks'}
        </span>
        <AddTrackMenu studio={studio} disabled={isBusy} />
      </div>
      <ul>
        {project.tracks.map((track) => (
          <li
            key={track.id}
            className={track.id === selectedTrackId ? 'selected' : undefined}
            style={{ height: ROW_HEIGHT }}
            onClick={() => studio.selectTrack(track.id)}
          >
            <span className="spine" style={{ background: track.color }} />
            <button
              type="button"
              className="track-name"
              title={track.name}
              aria-pressed={track.id === selectedTrackId}
              onClick={() => studio.selectTrack(track.id)}
            >
              {track.name}
            </button>
            {!track.instrument && (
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
            )}
            <button
              type="button"
              className="remove"
              disabled={isBusy}
              aria-label={`Remove ${track.name}`}
              onClick={() => studio.dispatch({ type: 'removeTrack', trackId: track.id })}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M5.5 4.1 10 8.6l4.5-4.5 1.4 1.4-4.5 4.5 4.5 4.5-1.4 1.4-4.5-4.5-4.5 4.5-1.4-1.4L8.6 10 4.1 5.5z" />
              </svg>
            </button>
            <div className="head-mix">
              <MuteSolo studio={studio} track={track} disabled={state.isCalibrating} />
              <TrackVolume studio={studio} track={track} disabled={state.isCalibrating} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
