import { useRef } from 'react'
import { newGesture } from './gesture'

const DOUBLE_CLICK_MS = 500

export interface SliderProps {
  /** Shown beside it. Left out where there is no room. */
  label?: string
  /** For screen readers, when the label alone is not clear. */
  name?: string
  value: number
  min: number
  max: number
  step: number | 'any'
  /** Where a double-click puts it. */
  reset: number
  format(value: number): string
  disabled: boolean
  /** Changes with the same drag number belong together. Null when made with the keyboard. */
  onChange(value: number, drag: number | null): void
}

export function Slider({ label, name = label, value, min, max, step, reset, format, disabled, onChange }: SliderProps) {
  const drag = useRef({ id: 0, isHeld: false, startedAt: -Infinity })
  return (
    <div className="slider">
      {label && <span aria-hidden="true">{label}</span>}
      <input
        type="range"
        aria-label={name}
        aria-valuetext={format(value)}
        title="Double-click to reset"
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onPointerDown={(event) => {
          const { current } = drag
          // Both halves of a double-click count as one drag, so that a reset is one step.
          if (event.timeStamp - current.startedAt > DOUBLE_CLICK_MS) current.id = newGesture()
          current.startedAt = event.timeStamp
          current.isHeld = true
          const release = () => {
            current.isHeld = false
            window.removeEventListener('pointerup', release)
            window.removeEventListener('pointercancel', release)
          }
          window.addEventListener('pointerup', release)
          window.addEventListener('pointercancel', release)
        }}
        onChange={(event) => onChange(event.target.valueAsNumber, drag.current.isHeld ? drag.current.id : null)}
        onDoubleClick={() => onChange(reset, drag.current.id)}
      />
      <span className="value" aria-hidden="true">
        {format(value)}
      </span>
    </div>
  )
}
