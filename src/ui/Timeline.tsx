import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import type { Studio, StudioState } from '../app/studio'
import { projectEndSec } from '../engine/plan'
import { applyCommand } from '../model/commands'
import { snapBeat } from '../model/snap'
import { beatsToSec, secToBeats } from '../model/time'
import { ClipBoxes } from './ClipBoxes'
import { drawTimeline, PX_PER_BEAT, ROW_HEIGHT, RULER_HEIGHT } from './drawTimeline'
import { useClipDrag } from './useClipDrag'

const MIN_BARS = 32

interface Props {
  studio: Studio
  state: StudioState
  board: RefObject<HTMLDivElement | null>
  headsWidth: number
}

export function Timeline({ studio, state, board, headsWidth }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [view, setView] = useState({ width: 0, height: 0 })
  /** False once the user scrolls the playhead out of view, until it is back in view or moved. */
  const following = useRef(true)
  const lastScrollLeft = useRef(0)
  const { isPlaying, revealCount, selectedClipId } = state
  const { draft, begin, isDragging } = useClipDrag(studio, state, board, headsWidth)
  /** While dragging, the project as it would be after letting go. */
  const project = useMemo(() => (draft ? applyCommand(state.project, draft) : state.project), [draft, state.project])
  const isRecording = state.recording !== 'off'
  /** Room needed by a take that is still growing. */
  const [takeBars, setTakeBars] = useState(0)

  const endBeats = secToBeats(projectEndSec(project), project.bpm)
  const bars = Math.max(MIN_BARS, isRecording ? takeBars : 0, Math.ceil(endBeats / project.beatsPerBar) + 8)
  const contentWidth = bars * project.beatsPerBar * PX_PER_BEAT
  const contentHeight = RULER_HEIGHT + project.tracks.length * ROW_HEIGHT

  useEffect(() => {
    const element = board.current!
    const observer = new ResizeObserver(() =>
      setView({ width: Math.max(0, element.clientWidth - headsWidth), height: element.clientHeight }),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [board, headsWidth])

  const draw = useCallback(() => {
    if (!canvasRef.current || view.width === 0) return
    const { scrollLeft, scrollTop } = board.current!
    drawTimeline(canvasRef.current, {
      ...view,
      project,
      peaks: studio.peaks,
      take: studio.liveTake(),
      selectedClipId,
      positionSec: studio.transport.positionSec,
      scrollLeft,
      scrollTop,
    })
  }, [board, project, selectedClipId, studio, view])

  const playheadX = useCallback(
    () => secToBeats(studio.transport.positionSec, project.bpm) * PX_PER_BEAT,
    [project.bpm, studio],
  )
  const isPlayheadVisible = useCallback(() => {
    const x = playheadX() - board.current!.scrollLeft
    return x >= 0 && x <= view.width
  }, [board, playheadX, view.width])

  const revealPlayhead = useCallback(() => {
    if (view.width === 0 || isPlayheadVisible()) return
    const element = board.current!
    element.scrollLeft = Math.max(0, playheadX() - PX_PER_BEAT)
    // Read back, because the browser limits it to the scrollable range.
    lastScrollLeft.current = element.scrollLeft
  }, [board, isPlayheadVisible, playheadX, view.width])

  const reveal = useRef(revealPlayhead)
  useEffect(() => {
    reveal.current = revealPlayhead
  }, [revealPlayhead])
  useEffect(() => {
    following.current = true
    reveal.current()
  }, [revealCount])

  // Any state change can alter what is drawn, including a seek while stopped.
  useEffect(draw, [draw, state])

  useEffect(() => {
    const element = board.current!
    const onScroll = () => {
      if (element.scrollLeft !== lastScrollLeft.current) {
        lastScrollLeft.current = element.scrollLeft
        following.current = isPlayheadVisible()
      }
      draw()
    }
    element.addEventListener('scroll', onScroll)
    return () => element.removeEventListener('scroll', onScroll)
  }, [board, draw, isPlayheadVisible])

  useEffect(() => {
    if (!isPlaying) return
    let frame = 0
    const tick = () => {
      if (isPlayheadVisible()) following.current = true
      else if (following.current && !isDragging) revealPlayhead()
      if (isRecording) {
        const beats = secToBeats(studio.transport.positionSec, project.bpm)
        setTakeBars(Math.ceil(beats / project.beatsPerBar) + 8)
      }
      draw()
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [draw, isDragging, isPlayheadVisible, isPlaying, isRecording, project, revealPlayhead, studio])

  const seekToPointer = (event: MouseEvent<HTMLElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left + board.current!.scrollLeft
    const beat = snapBeat(x / PX_PER_BEAT, event.altKey ? null : state.snap)
    studio.selectClip(null)
    studio.seek(beatsToSec(beat, project.bpm))
    canvasRef.current!.focus({ preventScroll: true })
  }

  const addClipAtPointer = (event: MouseEvent<HTMLElement>) => {
    const { left, top } = event.currentTarget.getBoundingClientRect()
    const { scrollLeft, scrollTop } = board.current!
    const track = project.tracks[Math.floor((event.clientY - top + scrollTop - RULER_HEIGHT) / ROW_HEIGHT)]
    if (track?.instrument) studio.addNoteClip(track.id, (event.clientX - left + scrollLeft) / PX_PER_BEAT)
  }

  const seekByKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    const beat = Math.round(secToBeats(studio.transport.positionSec, project.bpm)) + step
    studio.seek(beatsToSec(beat, project.bpm))
  }

  return (
    <div
      className="lanes"
      style={{ width: Math.max(contentWidth, view.width), height: Math.max(contentHeight, view.height) }}
    >
      {/* Keeps clips scrolled under the ruler from taking its clicks. */}
      <div
        className="ruler"
        style={{ left: headsWidth, width: view.width, height: RULER_HEIGHT, marginBottom: -RULER_HEIGHT }}
        onClick={seekToPointer}
      />
      <canvas
        ref={canvasRef}
        className="timeline"
        style={{ left: headsWidth, width: view.width, height: view.height }}
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={1}
        aria-valuenow={Math.floor(secToBeats(studio.transport.positionSec, project.bpm)) + 1}
        aria-valuetext={`Beat ${Math.floor(secToBeats(studio.transport.positionSec, project.bpm)) + 1}`}
        onClick={seekToPointer}
        onDoubleClick={addClipAtPointer}
        onKeyDown={seekByKey}
      />
      <ClipBoxes studio={studio} state={state} project={project} onGrab={begin} />
    </div>
  )
}
