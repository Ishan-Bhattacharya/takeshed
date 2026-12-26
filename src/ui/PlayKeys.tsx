import { useEffect, useRef } from 'react'
import type { Studio } from '../app/studio'
import { noteName } from '../model/noteEdits'
import { DRUM_SOUNDS, HIGHEST, LOWEST, type Instrument } from '../model/notes'
import type { Id } from '../model/project'
import { isTyping } from './isTyping'

/** Where the keys are on the keyboard, whatever is printed on them, so that they lie like a piano's. */
const SCALE = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK']
const PADS = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK']
export const MIDDLE_C = 60
const OCTAVE = 12

export interface PlayKeysState {
  isOn: boolean
  /** The pitch of the A key. */
  lowest: number
}

interface Props {
  studio: Studio
  trackId: Id
  type: Instrument['type']
  keys: PlayKeysState
  onKeys(change: Partial<PlayKeysState>): void
  disabled: boolean
}

/** A switch that turns the computer's keyboard into the track's instrument. */
export function PlayKeys({ studio, trackId, type, keys, onKeys, disabled }: Props) {
  const { lowest } = keys
  const isOn = keys.isOn && !disabled
  const lowestNow = useRef(lowest)

  useEffect(() => {
    lowestNow.current = lowest
  }, [lowest])

  useEffect(() => {
    if (!isOn) return
    /** What each key held down is playing. */
    const held = new Map<string, number>()
    const release = (code: string) => {
      const pitch = held.get(code)
      if (pitch === undefined) return
      held.delete(code)
      studio.noteOff(trackId, pitch)
    }
    const releaseAll = () => [...held.keys()].forEach(release)

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !event.code.startsWith('Key')) return
      // A menu keeps the focus after a choice, and letters would change that choice.
      const isMenu = event.target instanceof HTMLSelectElement
      if ((isTyping(event.target) && !isMenu) || document.querySelector('dialog[open]')) return
      // While this is on, no letter does what it usually does.
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (type === 'synth' && (event.code === 'KeyZ' || event.code === 'KeyX')) {
        const next = lowestNow.current + (event.code === 'KeyX' ? OCTAVE : -OCTAVE)
        if (next >= LOWEST && next + OCTAVE <= HIGHEST) onKeys({ lowest: next })
        return
      }
      const at = (type === 'drums' ? PADS : SCALE).indexOf(event.code)
      if (at < 0) return
      release(event.code)
      const pitch = type === 'drums' ? DRUM_SOUNDS[at]!.pitch : lowestNow.current + at
      held.set(event.code, pitch)
      studio.noteOn(trackId, pitch)
    }
    const onKeyUp = (event: KeyboardEvent) => release(event.code)
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onKeys({ isOn: false })
    }
    // Before anything else sees the key, but Esc only if nothing else had a use for it.
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('keydown', onEscape)
    window.addEventListener('blur', releaseAll)
    document.addEventListener('visibilitychange', releaseAll)
    return () => {
      releaseAll()
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('keydown', onEscape)
      window.removeEventListener('blur', releaseAll)
      document.removeEventListener('visibilitychange', releaseAll)
    }
  }, [isOn, onKeys, studio, trackId, type])

  return (
    <>
      <button type="button" className="play-keys" aria-pressed={isOn} disabled={disabled} onClick={() => onKeys({ isOn: !isOn })}>
        Play with keyboard
      </button>
      {isOn && (
        <span className="roll-help">
          {type === 'drums'
            ? 'A S D F G H J K play the eight sounds. Esc turns this off.'
            : `A to K play from ${noteName(lowest)}, with W E T Y U as black keys. Z and X change octave. Esc turns this off.`}
        </span>
      )}
    </>
  )
}
