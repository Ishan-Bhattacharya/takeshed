import { MAX_BPM, MIN_BPM } from './commands'
import { cleanMaster, cleanMix } from './mix'
import { cleanInstrument, cleanPattern, defaultInstrument, KITS, PATTERN_BARS, patternBeats, PRESETS } from './notes'
import type { Instrument, Note, NoteClip, Pattern } from './notes'
import type { AudioAsset, AudioClip, Id, Project, Track } from './project'
import { upgradeProject } from './upgrade'

/** The file is not a project, or is damaged. */
export class ProjectFileError extends Error {
  constructor(what: string) {
    super(`Not a usable project: ${what}`)
    this.name = 'ProjectFileError'
  }
}
export class NewerFileError extends Error {
  constructor() {
    super('This project was made with a newer version.')
    this.name = 'NewerFileError'
  }
}

const VERSION = 3
const MAX_TRACKS = 200
const MAX_CLIPS = 10_000
const MAX_NOTES = 100_000
const MAX_CHANNELS = 32
const MAX_TEXT = 200
const MAX_BEATS = 1_000_000
const MAX_SEC = 1_000_000

type Fields = Record<string, unknown>

function check(isFine: boolean, what: string): asserts isFine {
  if (!isFine) throw new ProjectFileError(what)
}
function fields(value: unknown, what: string): Fields {
  check(typeof value === 'object' && value !== null && !Array.isArray(value), what)
  return value as Fields
}
function list(value: unknown, most: number, what: string): Fields[] {
  check(Array.isArray(value) && value.length <= most, what)
  return value.map((item) => fields(item, what))
}
function text(value: unknown, what: string): string {
  check(typeof value === 'string', what)
  return value.slice(0, MAX_TEXT)
}
/** Refuses numbers that are nowhere near usable. Those just out of range are moved into it by the caller. */
function number(value: unknown, min: number, max: number, what: string): number {
  check(typeof value === 'number' && value >= min && value <= max, what)
  return value
}

/**
 * Rebuilds a project from data that may be damaged or hostile, field by field, so nothing unexpected gets through.
 * Every id is replaced: it can't clash with another project, and names from the file never become file names here.
 */
export function readProject(data: unknown): { project: Project; assetIds: Map<Id, Id> } {
  const saved = fields(data, 'project')
  const { schemaVersion } = saved
  if (typeof schemaVersion === 'number' && schemaVersion > VERSION) throw new NewerFileError()
  check(schemaVersion === 1 || schemaVersion === 2 || schemaVersion === VERSION, 'version')
  list(saved.tracks, MAX_TRACKS, 'tracks')
  const project = upgradeProject(saved) as unknown as Fields

  const listed = new Map(Object.entries(fields(project.assets, 'audio')))
  const assetIds = new Map<Id, Id>()
  const assets: Record<Id, AudioAsset> = {}
  /** Only audio that a clip plays is taken over. */
  const assetFor = (oldId: unknown): AudioAsset => {
    check(typeof oldId === 'string' && listed.has(oldId), 'audio')
    const known = assetIds.get(oldId)
    if (known) return assets[known]!
    const asset = fields(listed.get(oldId), 'audio')
    const id = crypto.randomUUID()
    assetIds.set(oldId, id)
    check(Number.isInteger(asset.channels), 'channels')
    return (assets[id] = {
      id,
      name: text(asset.name, 'audio name'),
      durationSec: number(asset.durationSec, 0, MAX_SEC, 'audio length'),
      channels: number(asset.channels, 1, MAX_CHANNELS, 'channels'),
    })
  }

  let clipCount = 0
  let noteCount = 0
  const audioClip = (clip: Fields): AudioClip => {
    const asset = assetFor(clip.assetId)
    const offsetSec = number(clip.offsetSec, 0, asset.durationSec, 'clip start')
    const durationSec = number(clip.durationSec, 0, MAX_SEC, 'clip length')
    const available = asset.durationSec - offsetSec
    check(durationSec > 0 && available > 0, 'clip length')
    return {
      id: crypto.randomUUID(),
      assetId: asset.id,
      startBeat: number(clip.startBeat, 0, MAX_BEATS, 'clip position'),
      offsetSec,
      // Rounding can leave a clip a hair longer than its audio.
      durationSec: durationSec > available + 1e-6 ? available : durationSec,
    }
  }
  const noteClip = (clip: Fields, instrument: Instrument): NoteClip => {
    const { bars, notes } = fields(clip.pattern, 'pattern')
    check(PATTERN_BARS.some((some) => some === bars), 'bars')
    const read = list(notes, MAX_NOTES - noteCount, 'notes')
    noteCount += read.length
    const pattern = cleanPattern({ bars: bars as Pattern['bars'], notes: read as unknown as Note[] }, instrument)
    const lengthBeats = number(clip.lengthBeats, 0, MAX_BEATS, 'clip length')
    check(lengthBeats > 0, 'clip length')
    return {
      id: crypto.randomUUID(),
      startBeat: number(clip.startBeat, 0, MAX_BEATS, 'clip position'),
      lengthBeats,
      offsetBeats: number(clip.offsetBeats, 0, patternBeats(pattern), 'clip start'),
      pattern: { bars: pattern.bars, notes: pattern.notes.map((note) => ({ ...note, id: crypto.randomUUID() })) },
    }
  }

  const tracks = list(project.tracks, MAX_TRACKS, 'tracks').map((track): Track => {
    const clips = list(track.clips, MAX_CLIPS - clipCount, 'clips')
    clipCount += clips.length
    const color = text(track.color, 'colour')
    check(/^#[0-9a-f]{6}$/i.test(color), 'colour')
    const instrument = track.instrument === null ? null : readInstrument(fields(track.instrument, 'instrument'))
    return {
      id: crypto.randomUUID(),
      name: text(track.name, 'track name'),
      color,
      mix: cleanMix(fields(track.mix, 'mix')),
      instrument,
      clips: clips.map((clip) => (instrument ? noteClip(clip, instrument) : audioClip(clip))),
    }
  })

  const bpm = number(project.bpm, 0, MAX_SEC, 'tempo')
  return {
    assetIds,
    project: {
      schemaVersion: VERSION,
      id: crypto.randomUUID(),
      name: text(project.name, 'name'),
      bpm: Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)),
      beatsPerBar: 4,
      tracks,
      master: cleanMaster(fields(project.master, 'master')),
      assets,
    },
  }
}

function readInstrument(saved: Fields): Instrument {
  const { type, kit, preset } = saved
  check(type === 'drums' || type === 'synth', 'instrument')
  check(type === 'drums' ? KITS.some((some) => some === kit) : PRESETS.some((some) => some === preset), 'sound')
  return cleanInstrument(saved as unknown as Instrument, defaultInstrument(type))
}
