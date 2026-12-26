import type { Studio, StudioState } from '../app/studio'
import { defaultMaster, defaultTrackMix, MASTER_LIMITS, TRACK_LIMITS } from '../model/mix'
import type { Track } from '../model/project'
import { formatPan, formatVolume } from './mixFormat'
import { Slider } from './Slider'

const VOLUME_STEP_DB = 0.5

interface Props {
  studio: Studio
  track: Track
  disabled: boolean
}

export function MuteSolo({ studio, track: { id, name, mix }, disabled }: Props) {
  return (
    <>
      <button
        type="button"
        className="mute"
        aria-label={`Mute ${name}`}
        aria-pressed={mix.muted}
        title="Mute"
        disabled={disabled}
        onClick={() => studio.dispatch({ type: 'setTrackMix', trackId: id, change: { muted: !mix.muted } })}
      >
        M
      </button>
      <button
        type="button"
        className="solo"
        aria-label={`Solo ${name}`}
        aria-pressed={mix.soloed}
        title="Solo: hear only soloed tracks"
        disabled={disabled}
        onClick={() => studio.dispatch({ type: 'setTrackMix', trackId: id, change: { soloed: !mix.soloed } })}
      >
        S
      </button>
    </>
  )
}

export function TrackVolume({ studio, track, disabled, label }: Props & { label?: string }) {
  const [min, max] = TRACK_LIMITS.volumeDb
  return (
    <Slider
      label={label}
      name={`${track.name} volume`}
      value={track.mix.volumeDb}
      min={min}
      max={max}
      step={VOLUME_STEP_DB}
      reset={defaultTrackMix.volumeDb}
      format={formatVolume}
      disabled={disabled}
      onChange={(volumeDb, drag) =>
        studio.setMix({ type: 'setTrackMix', trackId: track.id, change: { volumeDb } }, 'volume', drag)
      }
    />
  )
}

export function TrackPan({ studio, track, disabled }: Props) {
  const [min, max] = TRACK_LIMITS.pan
  return (
    <Slider
      label="Pan"
      name={`${track.name} pan`}
      value={track.mix.pan}
      min={min}
      max={max}
      step={0.05}
      reset={defaultTrackMix.pan}
      format={formatPan}
      disabled={disabled}
      onChange={(pan, drag) => studio.setMix({ type: 'setTrackMix', trackId: track.id, change: { pan } }, 'pan', drag)}
    />
  )
}

export function MasterVolume({ studio, state }: { studio: Studio; state: StudioState }) {
  const [min, max] = MASTER_LIMITS.volumeDb
  return (
    <Slider
      label="Volume"
      name="Master volume"
      value={state.project.master.volumeDb}
      min={min}
      max={max}
      step={VOLUME_STEP_DB}
      reset={defaultMaster.volumeDb}
      format={formatVolume}
      disabled={state.isCalibrating}
      onChange={(volumeDb, drag) => studio.setMix({ type: 'setMaster', change: { volumeDb } }, 'volume', drag)}
    />
  )
}
