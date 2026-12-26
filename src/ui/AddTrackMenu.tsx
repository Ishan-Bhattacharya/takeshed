import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Studio } from '../app/studio'

export function AddTrackMenu({ studio, disabled }: { studio: Studio; disabled: boolean }) {
  const [isOpen, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  if (isOpen && disabled) setOpen(false)

  useEffect(() => {
    if (!isOpen) return
    root.current!.querySelector<HTMLElement>('[role="menuitem"]')!.focus()
    const onPointer = (event: PointerEvent) => {
      if (!root.current!.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer)
    return () => window.removeEventListener('pointerdown', onPointer)
  }, [isOpen])

  const choose = (add: () => void) => {
    setOpen(false)
    button.current!.focus()
    add()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') return setOpen(false)
    // The studio's own keys wait until the menu is closed.
    event.stopPropagation()
    if (event.key === 'Escape') {
      setOpen(false)
      button.current!.focus()
    }
    const items = [...root.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    items.at(next % items.length)!.focus()
  }

  return (
    <div className="add-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className="add-track"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        disabled={disabled}
        onClick={() => setOpen(!isOpen)}
      >
        Add track
      </button>
      {isOpen && (
        <div role="menu" aria-label="Kind of track" onKeyDown={onKeyDown}>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => choose(studio.addTrack)}>
            Audio
          </button>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => choose(() => studio.addInstrumentTrack('drums'))}>
            Drums
          </button>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => choose(() => studio.addInstrumentTrack('synth'))}>
            Synth
          </button>
        </div>
      )}
    </div>
  )
}
