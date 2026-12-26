import { afterEach, expect, test, vi } from 'vitest'
import { mixNotes } from '../../src/engine/planNotes'
import { Sounds } from '../../src/engine/sounds'
import { createTrack } from '../../src/model/project'

const RATE = 48_000
const PIECE = RATE / 10

afterEach(() => vi.restoreAllMocks())

test('many long held notes are each computed once, within the memory limit', () => {
  // Eight tracks of four-note chords, held for 32 s. Kept whole they would need far more than the limit.
  const tracks = Array.from({ length: 8 }, (_, i) => {
    const notes = [48, 52, 55, 59].map((pitch) => ({ id: `${pitch}`, pitch, beat: 0, lengthBeats: 32, velocity: 0.7 }))
    return createTrack({
      id: `t${i}`,
      name: '',
      color: '',
      instrument: { type: 'synth', preset: 'bass', brightness: i / 10, releaseSec: 0.3 },
      clips: [{ id: `c${i}`, startBeat: 0, lengthBeats: 32, offsetBeats: 0, pattern: { bars: 8, notes } }],
    })
  })
  const limit = 8 * 2 ** 20
  const sounds = new Sounds(RATE, limit)
  // The filter is worked out once in 16 samples, so this counts the samples computed.
  const filter = vi.spyOn(Math, 'tan')
  const pieces = 40
  for (let i = 0; i < pieces; i++) {
    for (const track of tracks) mixNotes(track, 60, sounds, i * PIECE, PIECE, RATE)
    expect(sounds.bytes).toBeLessThanOrEqual(limit)
  }
  expect((filter.mock.calls.length * 16) / (32 * pieces * PIECE)).toBeLessThan(1.2)
})
