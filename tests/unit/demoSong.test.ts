import { expect, test } from 'vitest'
import { demoSong } from '../../src/app/demoSong'
import { mixLengthSec } from '../../src/engine/render'
import { isNoteClip } from '../../src/model/project'
import { readProject } from '../../src/model/readProject'

test('the demo is a valid project that needs no cleaning', () => {
  const song = demoSong()
  const shape = (value: unknown) => JSON.parse(JSON.stringify(value, (key, item) => (key === 'id' ? undefined : item)))
  expect(shape(readProject(JSON.parse(JSON.stringify(song))).project)).toEqual(shape(song))
})

test('it is a short song that shows off drums, synths and effects', () => {
  const { tracks } = demoSong()
  expect(mixLengthSec(demoSong())).toBeGreaterThan(30)
  expect(mixLengthSec(demoSong())).toBeLessThan(60)
  expect(new Set(tracks.map(({ instrument }) => instrument?.type))).toEqual(new Set(['drums', 'synth']))
  expect(tracks.some(({ mix }) => mix.echo.on)).toBe(true)
  expect(tracks.some(({ mix }) => mix.reverb > 0)).toBe(true)
  for (const track of tracks) {
    const clips = track.clips.filter(isNoteClip).sort((a, b) => a.startBeat - b.startBeat)
    expect(clips.every(({ pattern }) => pattern.notes.length > 0)).toBe(true)
    // Where clips overlap, only one is heard.
    clips.slice(1).forEach((clip, i) => expect(clip.startBeat).toBeGreaterThanOrEqual(clips[i]!.startBeat + clips[i]!.lengthBeats))
  }
})

test('every copy has its own ids', () => {
  const ids = [demoSong(), demoSong()].flatMap((song) => JSON.stringify(song).match(/"id":"[^"]+"/g)!)
  expect(new Set(ids).size).toBe(ids.length)
})
