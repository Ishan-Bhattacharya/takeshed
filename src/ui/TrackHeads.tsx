import type { Studio } from '../app/studio'
import type { Project } from '../model/project'
import { HEADS_WIDTH, ROW_HEIGHT, RULER_HEIGHT } from './Timeline'

export function TrackHeads({ studio, project }: { studio: Studio; project: Project }) {
  return (
    <div className="heads" style={{ width: HEADS_WIDTH }}>
      <div className="heads-corner" style={{ height: RULER_HEIGHT }}>
        {project.tracks.length} {project.tracks.length === 1 ? 'track' : 'tracks'}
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
              className="remove"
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
