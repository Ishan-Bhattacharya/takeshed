import { PEAKS_PER_SEC } from '../app/peaks'
import type { LiveTake } from '../app/recording'
import { clipLengthBeats } from '../model/clips'
import { DRUM_SOUNDS, patternBeats, type NoteClip } from '../model/notes'
import { isAudioClip, isNoteClip, type Id, type Project } from '../model/project'

export const HEADS_WIDTH = 224
/** On a phone, where the volume is only in the mixer. */
export const NARROW_HEADS_WIDTH = 128
export const RULER_HEIGHT = 34
export const ROW_HEIGHT = 88
export const PX_PER_BEAT = 40
export const CLIP_INSET = 7
export const CLIP_HEIGHT = ROW_HEIGHT - CLIP_INSET * 2 - 1

export interface Scene {
  project: Project
  peaks: ReadonlyMap<Id, Float32Array>
  take: LiveTake | null
  selectedClipId: Id | null
  positionSec: number
  scrollLeft: number
  scrollTop: number
  width: number
  height: number
}

function drawWave(
  g: CanvasRenderingContext2D,
  peaks: ArrayLike<number>,
  offsetSec: number,
  left: number,
  clipWidth: number,
  y: number,
  h: number,
  viewWidth: number,
  pxPerSec: number,
): void {
  const from = Math.max(0, Math.ceil(left))
  const to = Math.min(viewWidth, left + clipWidth)
  for (let x = from; x < to; x++) {
    const at = (offsetSec + (x - left) / pxPerSec) * PEAKS_PER_SEC
    let peak = 0
    for (let i = Math.floor(at); i <= at + PEAKS_PER_SEC / pxPerSec; i++) peak = Math.max(peak, peaks[i] ?? 0)
    const bar = Math.max(1, Math.min(1, peak) * (h - 12))
    g.fillRect(x, y + (h - bar) / 2, 1, bar)
  }
}

/** The fewest pitches a clip's height stands for, so that a tune on two notes doesn't look like a leap. */
const MIN_PITCHES = 12

/** The clip's notes in miniature, with a line wherever the pattern starts again. */
function drawNotes(g: CanvasRenderingContext2D, clip: NoteClip, isDrums: boolean, left: number, y: number, h: number, viewWidth: number) {
  const { notes } = clip.pattern
  const pitches = notes.map((note) => note.pitch)
  const [low, high] = isDrums ? [0, DRUM_SOUNDS.length - 1] : [Math.min(...pitches), Math.max(...pitches)]
  const count = isDrums ? DRUM_SOUNDS.length : Math.max(MIN_PITCHES, high - low + 1)
  const middle = (low + high) / 2
  const rowHeight = (h - 12) / count
  const length = patternBeats(clip.pattern)
  const viewFrom = Math.max(0, -left / PX_PER_BEAT)
  const viewTo = Math.min(clip.lengthBeats, (viewWidth - left) / PX_PER_BEAT)
  const firstRepeat = Math.floor((viewFrom + clip.offsetBeats) / length)
  for (let from = firstRepeat * length - clip.offsetBeats; from < viewTo; from += length) {
    if (from > 0) g.fillRect(Math.round(left + from * PX_PER_BEAT), y, 1, h)
    for (const note of notes) {
      // The end of the clip cuts a note off, and one before its start is not played.
      const start = from + note.beat
      if (start < 0 || start >= viewTo) continue
      const noteWidth = Math.min(note.lengthBeats, clip.lengthBeats - start) * PX_PER_BEAT
      const noteY = y + h / 2 + (middle - note.pitch - 0.5) * rowHeight
      g.fillRect(left + start * PX_PER_BEAT, noteY, Math.max(2, noteWidth - 1), Math.max(2, rowHeight - 1))
    }
  }
}

export function drawTimeline(canvas: HTMLCanvasElement, scene: Scene): void {
  const g = canvas.getContext('2d')
  if (!g) return
  const { project, take, scrollLeft, scrollTop, width, height } = scene
  const ratio = window.devicePixelRatio
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  const theme = getComputedStyle(canvas)
  const color = (name: string) => theme.getPropertyValue(name)
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  g.fillStyle = color('--paper')
  g.fillRect(0, 0, width, height)

  // Beat and bar lines
  for (let beat = Math.floor(scrollLeft / PX_PER_BEAT); beat * PX_PER_BEAT < scrollLeft + width; beat++) {
    g.fillStyle = color(beat % project.beatsPerBar === 0 ? '--line-strong' : '--line')
    g.fillRect(Math.round(beat * PX_PER_BEAT - scrollLeft), RULER_HEIGHT, 1, height)
  }

  // Clips
  const pxPerSec = (project.bpm / 60) * PX_PER_BEAT
  project.tracks.forEach((track, row) => {
    const top = RULER_HEIGHT + row * ROW_HEIGHT - scrollTop
    if (top > height || top + ROW_HEIGHT < RULER_HEIGHT) return
    g.fillStyle = color('--line')
    g.fillRect(0, top + ROW_HEIGHT - 1, width, 1)
    for (const clip of track.clips) {
      const left = clip.startBeat * PX_PER_BEAT - scrollLeft
      const clipWidth = clipLengthBeats(clip, project.bpm) * PX_PER_BEAT
      if (left > width || left + clipWidth < 0) continue
      const y = top + CLIP_INSET
      const h = CLIP_HEIGHT
      g.fillStyle = track.color
      const outline = new Path2D()
      outline.roundRect(left, y, Math.max(2, clipWidth), h, 4)
      g.fill(outline)

      const peaks = isAudioClip(clip) && scene.peaks.get(clip.assetId)
      if (peaks) {
        g.fillStyle = color('--wave')
        drawWave(g, peaks, clip.offsetSec, left, clipWidth, y, h, width, pxPerSec)
      }
      if (isNoteClip(clip)) {
        g.fillStyle = color('--wave')
        drawNotes(g, clip, track.instrument?.type === 'drums', left, y, h, width)
      }
      // Tells touching clips apart, and shows the selected one.
      const isSelected = clip.id === scene.selectedClipId
      g.strokeStyle = color(isSelected ? '--ink' : '--paper')
      g.lineWidth = isSelected ? 2 : 1
      g.stroke(outline)
    }
  })

  // The take in progress
  const takeRow = take ? project.tracks.findIndex((track) => track.id === take.trackId) : -1
  if (take && takeRow >= 0 && take.offsetSec !== null) {
    const y = RULER_HEIGHT + takeRow * ROW_HEIGHT - scrollTop + CLIP_INSET
    const h = ROW_HEIGHT - CLIP_INSET * 2 - 1
    const left = take.startBeat * PX_PER_BEAT - scrollLeft
    const takeWidth = Math.max(2, (take.peaks.length / PEAKS_PER_SEC - take.offsetSec) * pxPerSec)
    g.fillStyle = color('--record')
    g.beginPath()
    g.roundRect(left, y, takeWidth, h, 4)
    g.fill()
    g.fillStyle = color('--wave')
    drawWave(g, take.peaks, take.offsetSec, left, takeWidth, y, h, width, pxPerSec)
  }

  // Ruler, drawn last so clips scroll under it
  g.fillStyle = color('--ruler')
  g.fillRect(0, 0, width, RULER_HEIGHT)
  g.fillStyle = color('--ink')
  g.font = `600 12px ${theme.fontFamily}`
  g.textBaseline = 'middle'
  const barWidth = project.beatsPerBar * PX_PER_BEAT
  for (let bar = Math.floor(scrollLeft / barWidth); bar * barWidth < scrollLeft + width; bar++) {
    const x = Math.round(bar * barWidth - scrollLeft)
    g.fillRect(x, RULER_HEIGHT - 10, 1, 10)
    g.fillText(String(bar + 1), x + 6, RULER_HEIGHT / 2)
  }
  g.fillStyle = color('--line-strong')
  g.fillRect(0, RULER_HEIGHT - 1, width, 1)

  // Playhead
  const x = Math.round(scene.positionSec * pxPerSec - scrollLeft)
  g.fillStyle = color('--ink')
  g.fillRect(x - 1, 0, 2, height)
  g.beginPath()
  g.moveTo(x - 7, 0)
  g.lineTo(x + 7, 0)
  g.lineTo(x, 10)
  g.fill()
}
