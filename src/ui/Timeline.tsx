import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { PEAKS_PER_SEC } from '../app/peaks'
import type { Studio, StudioState } from '../app/studio'
import { projectEndSec } from '../engine/plan'
import { beatsToSec, secToBeats } from '../model/time'

export const HEADS_WIDTH = 224
export const RULER_HEIGHT = 34
export const ROW_HEIGHT = 88
const PX_PER_BEAT = 40
const MIN_BARS = 32
const CLIP_INSET = 7

interface Props {
  studio: Studio
  state: StudioState
  board: RefObject<HTMLDivElement | null>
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

export function Timeline({ studio, state, board }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [view, setView] = useState({ width: 0, height: 0 })
  /** False once the user scrolls the playhead out of view, until it is back in view or moved. */
  const following = useRef(true)
  const lastScrollLeft = useRef(0)
  const { project, isPlaying, revealCount } = state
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
      setView({ width: Math.max(0, element.clientWidth - HEADS_WIDTH), height: element.clientHeight }),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [board])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g || view.width === 0) return
    const { scrollLeft, scrollTop } = board.current!
    const ratio = window.devicePixelRatio
    const { width, height } = view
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
        const clipWidth = clip.durationSec * pxPerSec
        if (left > width || left + clipWidth < 0) continue
        const y = top + CLIP_INSET
        const h = ROW_HEIGHT - CLIP_INSET * 2 - 1
        g.fillStyle = track.color
        g.beginPath()
        g.roundRect(left, y, Math.max(2, clipWidth), h, 4)
        g.fill()

        const peaks = studio.peaks.get(clip.assetId)
        if (!peaks) continue
        g.fillStyle = color('--wave')
        drawWave(g, peaks, clip.offsetSec, left, clipWidth, y, h, width, pxPerSec)
      }
    })

    // The take in progress
    const take = studio.liveTake()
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
    const x = Math.round(studio.transport.positionSec * pxPerSec - scrollLeft)
    g.fillStyle = color('--ink')
    g.fillRect(x - 1, 0, 2, height)
    g.beginPath()
    g.moveTo(x - 7, 0)
    g.lineTo(x + 7, 0)
    g.lineTo(x, 10)
    g.fill()
  }, [board, project, studio, view])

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
      else if (following.current) revealPlayhead()
      if (isRecording) {
        const beats = secToBeats(studio.transport.positionSec, project.bpm)
        setTakeBars(Math.ceil(beats / project.beatsPerBar) + 8)
      }
      draw()
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [draw, isPlayheadVisible, isPlaying, isRecording, project, revealPlayhead, studio])

  const seekToPointer = (event: MouseEvent<HTMLCanvasElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left + board.current!.scrollLeft
    studio.seek(beatsToSec(x / PX_PER_BEAT, project.bpm))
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
      <canvas
        ref={canvasRef}
        className="timeline"
        style={{ left: HEADS_WIDTH, width: view.width, height: view.height }}
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={1}
        aria-valuenow={Math.floor(secToBeats(studio.transport.positionSec, project.bpm)) + 1}
        aria-valuetext={`Beat ${Math.floor(secToBeats(studio.transport.positionSec, project.bpm)) + 1}`}
        onClick={seekToPointer}
        onKeyDown={seekByKey}
      />
    </div>
  )
}
