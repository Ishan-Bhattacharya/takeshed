import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { clipDurationSec, clipLengthBeats, findClip } from '../model/clips'
import { trackKind } from '../model/notes'
import { isAudioClip, type Clip, type Id, type Project } from '../model/project'
import { beatsToSec } from '../model/time'
import { CLIP_HEIGHT, CLIP_INSET, PX_PER_BEAT, ROW_HEIGHT, RULER_HEIGHT } from './drawTimeline'
import { formatPosition } from './formatPosition'
import type { ClipPart } from './useClipDrag'

const NUDGE_BEATS_WITHOUT_SNAP = 0.1

interface Props {
  studio: Studio
  state: StudioState
  /** What the timeline shows, which during a drag is not yet the real project. */
  project: Project
  onGrab(event: PointerEvent, clipId: Id, part: ClipPart): void
}

function clipName(clip: Clip, name: string, start: string, project: Project): string {
  if (isAudioClip(clip)) return `${name}, starts at ${start}, ${clipDurationSec(clip, project.bpm).toFixed(1)} seconds`
  const bars = Number((clip.lengthBeats / project.beatsPerBar).toFixed(2))
  return `${name}, ${clip.pattern.bars} bar pattern, starts at ${start}, lasts ${bars} ${bars === 1 ? 'bar' : 'bars'}`
}

/** Invisible elements over the drawn clips. They take the pointer, the keyboard focus and the names screen readers use. */
export function ClipBoxes({ studio, state, project, onGrab }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const { selectedClipId } = state
  // After a split or a copy, the keyboard should act on the clip that looks selected.
  useEffect(() => {
    const focused = document.activeElement
    if (!list.current!.contains(focused)) return
    const selected = list.current!.querySelector<HTMLElement>('[aria-selected="true"]')
    if (selected && selected !== focused) selected.focus()
  }, [selectedClipId])

  const nudge = (event: KeyboardEvent<HTMLElement>, clipId: Id) => {
    const beats = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0
    const rows = { ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0
    const found = findClip(state.project, clipId)
    if (!found || (!beats && !rows)) return
    event.preventDefault()
    const { tracks } = state.project
    const kind = trackKind(found.track)
    let row = tracks.indexOf(found.track) + rows
    // Passes over tracks that can't take the clip.
    while (rows && tracks[row] && trackKind(tracks[row]!) !== kind) row += rows
    const track = tracks[row] ?? found.track
    const startBeat = found.clip.startBeat + beats * (state.snap ?? NUDGE_BEATS_WITHOUT_SNAP)
    studio.dispatch({ type: 'moveClip', clipId, trackId: track.id, startBeat }, `nudge-${clipId}`)
    const element = event.currentTarget
    requestAnimationFrame(() => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }

  return (
    <div ref={list} role="listbox" aria-label="Clips">
      {project.tracks.flatMap((track, row) =>
        track.clips.map((clip) => {
          const startSec = beatsToSec(clip.startBeat, project.bpm)
          const [start] = formatPosition(startSec, project.bpm, project.beatsPerBar).split(' ')
          const name = (isAudioClip(clip) && project.assets[clip.assetId]?.name) || track.name
          return (
            <div
              key={clip.id}
              className="clip"
              role="option"
              tabIndex={0}
              aria-label={clipName(clip, name, start!, project)}
              aria-selected={clip.id === selectedClipId}
              style={{
                left: clip.startBeat * PX_PER_BEAT,
                top: RULER_HEIGHT + row * ROW_HEIGHT + CLIP_INSET,
                width: Math.max(2, clipLengthBeats(clip, project.bpm) * PX_PER_BEAT),
                height: CLIP_HEIGHT,
              }}
              onFocus={() => studio.selectClip(clip.id)}
              // A finger on a clip that is not selected may be about to scroll, so only a tap selects it.
              onClick={() => studio.selectClip(clip.id)}
              onPointerDown={(event) => {
                if (event.pointerType === 'touch' && clip.id !== selectedClipId) return
                studio.selectClip(clip.id)
                const { part } = (event.target as HTMLElement).dataset
                onGrab(event, clip.id, (part as ClipPart | undefined) ?? 'body')
              }}
              onKeyDown={(event) => nudge(event, clip.id)}
            >
              <span className="trim" data-part="start" />
              <span className="trim" data-part="end" />
            </div>
          )
        }),
      )}
    </div>
  )
}
