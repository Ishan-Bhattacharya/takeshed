import { useEffect, useRef } from 'react'

/** Quieter than this shows as nothing. */
const FLOOR_DB = -48

interface Props {
  label: string
  /** Called on every frame. The peak is 1 at full scale. */
  read(): { peak: number; clipped: boolean }
}

export function LevelMeter({ label, read }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const latestRead = useRef(read)
  useEffect(() => {
    latestRead.current = read
  }, [read])

  // Written directly so the page doesn't re-render on every frame.
  useEffect(() => {
    let frame = 0
    let shown = 0
    const show = () => {
      const { peak, clipped } = latestRead.current()
      const level = peak > 0 ? Math.max(0, Math.min(1, 1 - (20 * Math.log10(peak)) / FLOOR_DB)) : 0
      // Rises at once and falls slowly, so short sounds can be seen.
      shown = Math.max(level, shown - 0.02)
      if (shown < 0.005) shown = 0
      const element = ref.current!
      element.style.setProperty('--level', String(shown))
      element.setAttribute('aria-valuenow', String(Math.round(shown * 100)))
      element.classList.toggle('clipped', clipped)
      frame = requestAnimationFrame(show)
    }
    show()
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div ref={ref} className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
      <span className="meter-track">
        <span className="meter-fill" />
      </span>
      <span className="too-loud">Too loud</span>
    </div>
  )
}
