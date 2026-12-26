import { secToBeats } from '../model/time'

/** "3.1  0:04.0" is bar 3, beat 1, four seconds in. */
export function formatPosition(sec: number, bpm: number, beatsPerBar: number): string {
  // The small nudge stops rounding error from showing the beat before the one we are on.
  const beat = Math.floor(secToBeats(sec, bpm) + 1e-6)
  const tenths = Math.floor(sec * 10 + 1e-6)
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
  return `${Math.floor(beat / beatsPerBar) + 1}.${(beat % beatsPerBar) + 1}  ${Math.floor(tenths / 600)}:${seconds}`
}

/** Minutes and seconds, such as 3:07. */
export function formatMinutes(sec: number): string {
  const whole = Math.round(sec)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
