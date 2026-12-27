import { useCallback, useState, type KeyboardEvent } from 'react'
import type { Studio, StudioState } from '../app/studio'
import {
  defaultInstrument,
  KITS,
  NORMAL,
  PATTERN_BARS,
  PRESET_RELEASE_SEC,
  PRESETS,
  SYNTH_LIMITS,
  type Instrument,
  type Kit,
  type NoteClip,
  type Pattern,
  type Preset,
  type Synth,
} from '../model/notes'
import { isNoteClip, type Id, type Track } from '../model/project'
import { secToBeats } from '../model/time'
import { formatSec, formatShare } from './mixFormat'
import { PianoRoll } from './PianoRoll'
import { MIDDLE_C, PlayKeys, type PlayKeysState } from './PlayKeys'
import { Slider } from './Slider'
import { StepGrid } from './StepGrid'
import { TrackPicker } from './TrackPicker'
import type { Pen } from './usePianoRoll'

/** A step grid for more would be tedious to page through. */
const MOST_DRUM_BARS = 4
const KIT_NAMES: Record<Kit, string> = { dry: 'Dry', deep: 'Deep', crisp: 'Crisp' }
const PRESET_NAMES: Record<Preset, string> = {
  bass: 'Bass',
  pluck: 'Pluck',
  keys: 'Keys',
  lead: 'Lead',
  pad: 'Pad',
  organ: 'Organ',
}

export function NotesPanel({ studio, state }: { studio: Studio; state: StudioState }) {
  const [pen, setPen] = useState<Pen>({ grid: 0.25, lengthBeats: 0.5, velocity: NORMAL })
  const changePen = useCallback((change: Partial<Pen>) => setPen((before) => ({ ...before, ...change })), [])
  const [playKeys, setPlayKeys] = useState<PlayKeysState>({ isOn: false, lowest: MIDDLE_C })
  const changePlayKeys = useCallback(
    (change: Partial<PlayKeysState>) => setPlayKeys((before) => ({ ...before, ...change })),
    [],
  )
  const track = state.project.tracks.find(({ id }) => id === state.selectedTrackId)
  const picker = <TrackPicker studio={studio} state={state} tracks={state.project.tracks.filter(({ instrument }) => instrument)} />
  if (!track?.instrument) {
    return (
      <section className="drawer notes" aria-label="Notes">
        {picker}
        <p>Choose a drum or synth track to edit its notes.</p>
      </section>
    )
  }
  const disabled = state.recording !== 'off' || state.isCalibrating
  const clip = clipToEdit(track, state.editedClipId)
  const addClip = () => {
    // The small nudge stops rounding error from picking the bar before the one we are on.
    studio.addNoteClip(track.id, secToBeats(studio.transport.positionSec, state.project.bpm) + 1e-6)
  }
  return (
    <section
      className="drawer notes"
      aria-label="Notes"
      // Takes the focus when something here that can't is clicked, so that the keys below stay here too.
      tabIndex={-1}
      onKeyDown={(event) => {
        keepFromClip(event)
        if (!clip || event.altKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'd') return
        // The clip shown here, which need not be the selected one.
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) studio.duplicate(clip.id)
      }}
    >
      <div className="notes-bar">
        {picker}
        <h2 style={{ borderLeftColor: track.color }}>{track.name}</h2>
        {clip && <span className="notes-clip">Clip at bar {Math.floor(clip.startBeat / state.project.beatsPerBar) + 1}</span>}
        <button type="button" disabled={disabled} title="Add a clip at the playhead" onClick={addClip}>
          New clip
        </button>
        {clip && (
          <label>
            Pattern
            <select
              value={clip.pattern.bars}
              disabled={disabled}
              onChange={(event) => {
                const bars = Number(event.target.value) as Pattern['bars']
                studio.setPattern(clip.id, { ...clip.pattern, bars }, null)
              }}
            >
              {PATTERN_BARS.filter((bars) => track.instrument!.type === 'synth' || bars <= MOST_DRUM_BARS).map((bars) => (
                <option key={bars} value={bars}>
                  {bars === 1 ? '1 bar' : `${bars} bars`}
                </option>
              ))}
            </select>
          </label>
        )}
        <SoundSettings studio={studio} trackId={track.id} instrument={track.instrument} disabled={disabled} />
        {/* A synth with notes has it beside them, where there is room. */}
        {(track.instrument.type === 'drums' || !clip) && (
          <PlayKeys
            studio={studio}
            trackId={track.id}
            type={track.instrument.type}
            keys={playKeys}
            onKeys={changePlayKeys}
            disabled={state.isCalibrating}
          />
        )}
      </div>
      {clip && track.instrument.type === 'drums' && (
        <StepGrid key={clip.id} studio={studio} state={state} track={track} clip={clip} disabled={disabled} />
      )}
      {clip && track.instrument.type === 'synth' && (
        <PianoRoll
          key={clip.id}
          studio={studio}
          state={state}
          track={track}
          clip={clip}
          pen={pen}
          onPen={changePen}
          playKeys={playKeys}
          onPlayKeys={changePlayKeys}
          disabled={disabled}
        />
      )}
      {!clip && <p>This track has no clips. Press New clip, or double-click its lane.</p>}
    </section>
  )
}

/** Someone working on notes doesn't expect these keys to delete or split the whole clip. */
function keepFromClip(event: KeyboardEvent): void {
  const isPlain = !(event.ctrlKey || event.metaKey || event.altKey)
  if (isPlain && ['Delete', 'Backspace', 's', 'S'].includes(event.key)) event.stopPropagation()
}

/** Clicking the timeline clears the selection, so the clip chosen last stays open. */
function clipToEdit(track: Track, editedClipId: Id | null): NoteClip | undefined {
  const clips = track.clips.filter(isNoteClip)
  return clips.find(({ id }) => id === editedClipId) ?? clips[0]
}

interface SoundProps {
  studio: Studio
  trackId: Id
  instrument: Instrument
  disabled: boolean
}

function SoundSettings({ studio, trackId, instrument, disabled }: SoundProps) {
  if (instrument.type === 'drums') {
    return (
      <label>
        Kit
        <select
          value={instrument.kit}
          disabled={disabled}
          onChange={(event) =>
            studio.setInstrument(trackId, { type: 'drums', kit: event.target.value as Kit }, 'kit', null)
          }
        >
          {KITS.map((kit) => (
            <option key={kit} value={kit}>
              {KIT_NAMES[kit]}
            </option>
          ))}
        </select>
      </label>
    )
  }
  const set = (change: Partial<Synth>, setting: string, drag: number | null) =>
    studio.setInstrument(trackId, { ...instrument, ...change }, setting, drag)
  const { brightness: initialBrightness } = defaultInstrument('synth') as Synth
  const [minBrightness, maxBrightness] = SYNTH_LIMITS.brightness
  const [minRelease, maxRelease] = SYNTH_LIMITS.releaseSec
  return (
    <>
      <label>
        Sound
        <select
          value={instrument.preset}
          disabled={disabled}
          onChange={(event) => {
            const preset = event.target.value as Preset
            set({ preset, releaseSec: PRESET_RELEASE_SEC[preset] }, 'preset', null)
          }}
        >
          {PRESETS.map((preset) => (
            <option key={preset} value={preset}>
              {PRESET_NAMES[preset]}
            </option>
          ))}
        </select>
      </label>
      <Slider
        label="Brightness"
        value={instrument.brightness}
        min={minBrightness}
        max={maxBrightness}
        step={0.05}
        reset={initialBrightness}
        format={formatShare}
        disabled={disabled}
        onChange={(brightness, drag) => set({ brightness }, 'brightness', drag)}
      />
      <Slider
        label="Release"
        value={instrument.releaseSec}
        min={minRelease}
        max={maxRelease}
        step={0.01}
        reset={PRESET_RELEASE_SEC[instrument.preset]}
        format={(sec) => (sec < 0.1 ? `${sec.toFixed(2)} s` : formatSec(sec))}
        disabled={disabled}
        onChange={(releaseSec, drag) => set({ releaseSec }, 'release', drag)}
      />
    </>
  )
}
