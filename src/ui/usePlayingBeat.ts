import { useEffect, useState } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { wrapBeats, type NoteClip } from '../model/notes'
import { secToBeats } from '../model/time'

/** The start of the stretch of the pattern being played now, such as a step. Null while the clip isn't playing. */
export function usePlayingBeat(studio: Studio, state: StudioState, clip: NoteClip, stretchBeats: number): number | null {
  const [playing, setPlaying] = useState<number | null>(null)
  const { isPlaying, project } = state
  useEffect(() => {
    if (!isPlaying) return
    let frame = 0
    const check = () => {
      const beat = secToBeats(studio.transport.positionSec, project.bpm) - clip.startBeat
      const inPattern = wrapBeats(beat + clip.offsetBeats, clip.pattern)
      setPlaying(beat >= 0 && beat < clip.lengthBeats ? Math.floor(inPattern / stretchBeats) * stretchBeats : null)
      frame = requestAnimationFrame(check)
    }
    check()
    return () => cancelAnimationFrame(frame)
  }, [clip, isPlaying, project.bpm, stretchBeats, studio])
  return isPlaying ? playing : null
}
