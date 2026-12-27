import type { Studio, StudioState } from '../app/studio'
import { defaultMaster, defaultTrackMix, ECHO_BEATS, MASTER_LIMITS, TRACK_LIMITS, type EchoBeats, type TrackMixChange } from '../model/mix'
import type { Track } from '../model/project'
import { formatChange, formatHz, formatRatio, formatSec, formatShare, formatVolume } from './mixFormat'
import { Slider, type SliderProps } from './Slider'
import { TrackPicker } from './TrackPicker'

const ECHO_NAMES: Record<EchoBeats, string> = { 0.25: '1/4 beat', 0.5: '1/2 beat', 0.75: '3/4 beat', 1: '1 beat' }

export function EffectsPanel({ studio, state }: { studio: Studio; state: StudioState }) {
  const track = state.project.tracks.find(({ id }) => id === state.selectedTrackId)
  return (
    <section className="drawer effects" aria-label="Effects">
      <TrackPicker studio={studio} state={state} tracks={state.project.tracks} />
      {track ? (
        <TrackEffects studio={studio} state={state} track={track} />
      ) : (
        <p>Choose a track to change its effects.</p>
      )}
    </section>
  )
}

function TrackEffects({ studio, state, track }: { studio: Studio; state: StudioState; track: Track }) {
  const { eq, compressor, echo, reverb } = track.mix
  const { reverbSec } = state.project.master
  const disabled = state.isCalibrating
  const defaults = defaultTrackMix
  const set = (change: TrackMixChange) => studio.dispatch({ type: 'setTrackMix', trackId: track.id, change })
  /** A slider for one of this track's settings. */
  const setting = (
    label: string,
    value: number,
    [min, max]: readonly [number, number],
    step: number,
    reset: number,
    format: SliderProps['format'],
    change: (value: number) => TrackMixChange,
  ) => (
    <Slider
      {...{ label, value, min, max, step, reset, format, disabled }}
      onChange={(next, drag) =>
        studio.setMix({ type: 'setTrackMix', trackId: track.id, change: change(next) }, label, drag)
      }
    />
  )
  const [minHz, maxHz] = TRACK_LIMITS.eq.midHz
  const [minReverbSec, maxReverbSec] = MASTER_LIMITS.reverbSec

  return (
    <>
      <h2 style={{ borderLeftColor: track.color }}>{track.name}</h2>
      <div className="effect-list">
        <fieldset>
          <legend>EQ</legend>
          {setting('Low', eq.lowDb, TRACK_LIMITS.eq.lowDb, 0.5, defaults.eq.lowDb, formatChange, (lowDb) => ({ eq: { lowDb } }))}
          {setting('Mid', eq.midDb, TRACK_LIMITS.eq.midDb, 0.5, defaults.eq.midDb, formatChange, (midDb) => ({ eq: { midDb } }))}
          {/* Equal distances sound like equal steps in pitch. */}
          <Slider
            label="Mid pitch"
            value={Math.log2(eq.midHz)}
            min={Math.log2(minHz)}
            max={Math.log2(maxHz)}
            step="any"
            reset={Math.log2(defaults.eq.midHz)}
            format={(value) => formatHz(2 ** value)}
            disabled={disabled}
            onChange={(value, drag) =>
              studio.setMix(
                { type: 'setTrackMix', trackId: track.id, change: { eq: { midHz: Math.round(2 ** value) } } },
                'Mid pitch',
                drag,
              )
            }
          />
          {setting('High', eq.highDb, TRACK_LIMITS.eq.highDb, 0.5, defaults.eq.highDb, formatChange, (highDb) => ({ eq: { highDb } }))}
        </fieldset>
        <fieldset>
          <legend>
            <Switch name="Compressor" on={compressor.on} disabled={disabled} onChange={(on) => set({ compressor: { on } })} />
          </legend>
          {setting('Threshold', compressor.thresholdDb, TRACK_LIMITS.compressor.thresholdDb, 1, defaults.compressor.thresholdDb, (db) => formatVolume(db).replace('Off', '−60.0 dB'), (thresholdDb) => ({ compressor: { thresholdDb } }))}
          {setting('Ratio', compressor.ratio, TRACK_LIMITS.compressor.ratio, 0.5, defaults.compressor.ratio, formatRatio, (ratio) => ({ compressor: { ratio } }))}
        </fieldset>
        <fieldset>
          <legend>
            <Switch name="Echo" on={echo.on} disabled={disabled} onChange={(on) => set({ echo: { on } })} />
          </legend>
          <label className="echo-time">
            Time
            <select
              value={echo.beats}
              disabled={disabled}
              onChange={(event) => set({ echo: { beats: Number(event.target.value) as EchoBeats } })}
            >
              {ECHO_BEATS.map((beats) => (
                <option key={beats} value={beats}>
                  {ECHO_NAMES[beats]}
                </option>
              ))}
            </select>
          </label>
          {setting('Repeats', echo.feedback, TRACK_LIMITS.echo.feedback, 0.05, defaults.echo.feedback, formatShare, (feedback) => ({ echo: { feedback } }))}
          {setting('Level', echo.level, TRACK_LIMITS.echo.level, 0.05, defaults.echo.level, formatShare, (level) => ({ echo: { level } }))}
        </fieldset>
        <fieldset>
          <legend>Reverb</legend>
          {setting('Amount', reverb, TRACK_LIMITS.reverb, 0.05, defaults.reverb, formatShare, (amount) => ({ reverb: amount }))}
          <Slider
            label="Length"
            name="Length, for every track"
            value={reverbSec}
            min={minReverbSec}
            max={maxReverbSec}
            step={0.1}
            reset={defaultMaster.reverbSec}
            format={formatSec}
            disabled={disabled}
            onChange={(sec, drag) => studio.setMix({ type: 'setMaster', change: { reverbSec: sec } }, 'reverb', drag)}
          />
          <p>Length applies to every track.</p>
        </fieldset>
      </div>
    </>
  )
}

function Switch({ name, on, disabled, onChange }: { name: string; on: boolean; disabled: boolean; onChange(on: boolean): void }) {
  return (
    <button type="button" className="switch" aria-label={name} aria-pressed={on} disabled={disabled} onClick={() => onChange(!on)}>
      {name} <span>{on ? 'On' : 'Off'}</span>
    </button>
  )
}
