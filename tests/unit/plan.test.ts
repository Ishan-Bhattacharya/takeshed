import { expect, test } from 'vitest'
import { planClicks, planClips, projectEndSec } from '../../src/engine/plan'
import { applyCommand } from '../../src/model/commands'
import { defaultTrackMix } from '../../src/model/mix'
import { createProject, type Project } from '../../src/model/project'

// 120 BPM, so beat 4 is at 2 s and the clip ends at 5 s.
const p: Project = {
  ...createProject(),
  assets: { a1: { id: 'a1', name: 'tone.wav', durationSec: 4, channels: 1 } },
  tracks: [
    {
      id: 't1',
      name: 'tone',
      color: '#c8553d', mix: defaultTrackMix, instrument: null,
      clips: [{ id: 'c1', assetId: 'a1', startBeat: 4, offsetSec: 0.5, durationSec: 3 }],
    },
  ],
}

test('clip ahead of the playhead is delayed', () => {
  expect(planClips(p, 0)[0]).toMatchObject({ trackId: 't1', assetId: 'a1', delaySec: 2, offsetSec: 0.5, durationSec: 3 })
})

test('starting mid-clip skips into it', () => {
  expect(planClips(p, 3)[0]).toMatchObject({ delaySec: 0, offsetSec: 1.5, durationSec: 2 })
})

test('finished clips are dropped', () => {
  expect(planClips(p, 5)).toEqual([])
})

test('adjacent windows never repeat or miss a click', () => {
  const clicks = [...planClicks(120, 4, 0, 1), ...planClicks(120, 4, 1, 2.5)]
  expect(clicks.map((c) => c.timeSec)).toEqual([0, 0.5, 1, 1.5, 2])
  expect(clicks.map((c) => c.accent)).toEqual([true, false, false, false, true])
})

test('many small windows at an awkward tempo produce each beat exactly once', () => {
  const beats: number[] = []
  let from = 0
  for (let i = 0; i < 4000; i++) {
    const to = from + 0.025
    beats.push(...planClicks(133, 4, from, to).map((c) => Math.round((c.timeSec * 133) / 60)))
    from = to
  }
  expect(beats).toEqual(beats.map((_, i) => i))
  expect(beats).toHaveLength(222)
})

test('project end is the end of the last clip', () => {
  expect(projectEndSec(p)).toBe(5)
  expect(projectEndSec(createProject())).toBe(0)
})

const clip = (id: string, startBeat: number, durationSec: number) => ({
  id,
  assetId: id,
  startBeat,
  offsetSec: 1,
  durationSec,
})
const withClips = (...tracks: ReturnType<typeof clip>[][]): Project => ({
  ...p,
  tracks: tracks.map((clips, i) => ({ id: `t${i}`, name: '', color: '', mix: defaultTrackMix, instrument: null, clips })),
})

test('a later clip on the same track covers earlier ones', () => {
  const project = withClips([clip('old', 0, 10), clip('new', 8, 2)])
  const before = structuredClone(project)
  const heard = planClips(project, 0).sort((a, b) => a.delaySec - b.delaySec)
  expect(heard.map((c) => [c.assetId, c.delaySec, c.offsetSec, c.durationSec])).toEqual([
    ['old', 0, 1, 4],
    ['new', 4, 1, 2],
    ['old', 6, 7, 4],
  ])
  expect(project).toEqual(before)
})

test('a fully covered clip is silent, and starting inside a cover works', () => {
  expect(planClips(withClips([clip('old', 2, 1), clip('new', 0, 5)]), 0).map((c) => c.assetId)).toEqual(['new'])
  const heard = planClips(withClips([clip('old', 0, 10), clip('new', 8, 2)]), 5)
  expect(heard.map((c) => [c.assetId, c.delaySec, c.offsetSec]).sort()).toEqual([
    ['new', 0, 2],
    ['old', 1, 7],
  ])
})

test('clips on different tracks never cover each other', () => {
  expect(planClips(withClips([clip('a', 0, 10)], [clip('b', 8, 2)]), 0)).toHaveLength(2)
})

const split = applyCommand(p, { type: 'splitClip', clipId: 'c1', beat: 6.7, newClipId: 'c2' })

test('an unmoved split plays as one piece', () => {
  expect(split.tracks[0]!.clips).toHaveLength(2)
  const [whole] = planClips(p, 0)
  expect(planClips(split, 0)).toEqual([
    { ...whole, offsetSec: expect.closeTo(whole!.offsetSec, 9), durationSec: expect.closeTo(whole!.durationSec, 9) },
  ])
})

test('split pieces that were moved apart stay separate, with fades at the cut', () => {
  const moved = applyCommand(split, { type: 'moveClip', clipId: 'c2', trackId: 't1', startBeat: 20 })
  expect(planClips(moved, 0).map((c) => [c.fadeIn, c.fadeOut])).toEqual([
    [true, true],
    [true, true],
  ])
})

test('uncut edges have no fade', () => {
  const uncut = { ...p, tracks: [{ ...p.tracks[0]!, clips: [{ ...p.tracks[0]!.clips[0]!, offsetSec: 0, durationSec: 4 }] }] }
  expect(planClips(uncut, 0)[0]).toMatchObject({ fadeIn: false, fadeOut: false })
  // Starting partway through cuts into the sound.
  expect(planClips(uncut, 3)[0]).toMatchObject({ fadeIn: true, fadeOut: false })
})

test('an edge made by a covering clip fades', () => {
  const asset = (id: string, durationSec: number) => ({ id, name: id, durationSec, channels: 1 })
  const project = {
    ...withClips([{ ...clip('old', 0, 10), offsetSec: 0 }, { ...clip('new', 8, 2), offsetSec: 0 }]),
    assets: { old: asset('old', 10), new: asset('new', 2) },
  }
  expect(planClips(project, 0).map((c) => [c.assetId, c.fadeIn, c.fadeOut])).toEqual([
    ['old', false, true],
    ['new', false, false],
    ['old', true, false],
  ])
})

test('an unmoved split over an older take plays as one piece at any tempo', () => {
  const failures: string[] = []
  for (const bpm of [97, 101.5, 120, 133]) {
    for (let i = 1; i <= 500; i++) {
      const project: Project = {
        ...p,
        bpm,
        assets: {
          under: { id: 'under', name: 'under', durationSec: 10, channels: 1 },
          top: { id: 'top', name: 'top', durationSec: 10, channels: 1 },
        },
        tracks: [{ ...p.tracks[0]!, clips: [{ ...clip('under', 1, 8) }, { ...clip('top', 1, 8) }] }],
      }
      const beat = 1 + i * 0.0213
      const split = applyCommand(project, { type: 'splitClip', clipId: 'top', beat, newClipId: 'right' })
      const planned = planClips(split, 0)
      if (planned.length !== 1) failures.push(`${bpm} BPM at beat ${beat}: ${planned.length} pieces`)
    }
  }
  expect(failures).toEqual([])
})
