import type { Studio, StudioState } from '../app/studio'
import { LevelMeter } from './LevelMeter'
import { MasterVolume, MuteSolo, TrackPan, TrackVolume } from './TrackControls'

export function MixerPanel({ studio, state }: { studio: Studio; state: StudioState }) {
  const { project, selectedTrackId, isCalibrating } = state
  return (
    <section className="drawer mixer" aria-label="Mixer">
      <div className="channels">
        {project.tracks.map((track) => (
          <div
            key={track.id}
            className={`channel ${track.id === selectedTrackId ? 'selected' : ''}`}
            role="group"
            aria-label={track.name}
            style={{ borderTopColor: track.color }}
            onClick={() => studio.selectTrack(track.id)}
          >
            <span className="channel-name" title={track.name}>
              {track.name}
            </span>
            <LevelMeter
              label={`${track.name} level`}
              read={() => ({ peak: studio.peak(track.id), clipped: false })}
            />
            <TrackVolume studio={studio} track={track} disabled={isCalibrating} label="Volume" />
            <TrackPan studio={studio} track={track} disabled={isCalibrating} />
            <div className="channel-buttons">
              <MuteSolo studio={studio} track={track} disabled={isCalibrating} />
            </div>
          </div>
        ))}
      </div>
      <div className="channel master" role="group" aria-label="Master">
        <span className="channel-name">Master</span>
        <LevelMeter
          label="Master level"
          read={() => ({ peak: studio.peak('master'), clipped: studio.isMixTooLoud() })}
        />
        <MasterVolume studio={studio} state={state} />
      </div>
    </section>
  )
}
