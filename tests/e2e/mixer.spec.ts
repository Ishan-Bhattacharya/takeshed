import { expect, test, type Page } from '@playwright/test'
import type { MasterMix, TrackMixChange } from '../../src/model/mix'
import { BLANK, needsPause } from './helpers'

const RATE = 48_000
const DELAY = 288

type Shape = 'click' | 'tone' | 'loud then quiet' | 'silence'
interface Source {
  shape: Shape
  hz?: number
  level?: number
  /** Level of the right side. Mono when left out. */
  right?: number
}
interface Scene {
  sources: Source[]
  mixes?: TrackMixChange[]
  master?: Partial<MasterMix>
  sec?: number
  /** The sound stops straight after its click. */
  endAtClick?: boolean
  /** Applied when this much has been rendered. */
  then?: { atSec: number; mixes?: TrackMixChange[]; master?: Partial<MasterMix>; bpm?: number; removeFirst?: boolean }
}

/** Renders tracks through the mixer, and returns both sides. */
async function render(page: Page, scene: Scene): Promise<{ left: number[]; right: number[]; tailSec: number }> {
  if (page.url() === 'about:blank') await page.goto(BLANK)
  const { left, right, tailSec } = await page.evaluate(
    async ({ scene, rate }) => {
      const paths = ['/src/engine/mixer.ts', '/src/model/commands.ts', '/src/model/project.ts']
      const [{ Mixer, tailSec }, { applyCommand }, { createProject, createTrack }] = (await Promise.all(
        paths.map((path) => import(/* @vite-ignore */ path)),
      )) as [
        typeof import('../../src/engine/mixer'),
        typeof import('../../src/model/commands'),
        typeof import('../../src/model/project'),
      ]
      const frames = Math.round((scene.sec ?? 1) * rate)
      const ctx = new OfflineAudioContext(2, frames, rate)
      let project = {
        ...createProject(),
        tracks: scene.sources.map((_, i) => createTrack({ id: `t${i}`, name: '', color: '' })),
      }
      const change = (mixes: TrackMixChange[] = [], master: Partial<MasterMix> = {}) => {
        mixes.forEach((mix, i) => (project = applyCommand(project, { type: 'setTrackMix', trackId: `t${i}`, change: mix })))
        project = applyCommand(project, { type: 'setMaster', change: master })
      }
      change(scene.mixes, scene.master)
      const mixer = new Mixer(ctx, ctx.destination)
      mixer.setProject(project)
      scene.sources.forEach(({ shape, hz = 440, level = 0.5, right }, t) => {
        const buffer = ctx.createBuffer(right === undefined ? 1 : 2, frames, rate)
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          const samples = buffer.getChannelData(channel)
          const peak = channel === 0 ? level : right!
          if (shape === 'click') samples[4800] = peak
          else if (shape !== 'silence') {
            for (let i = 0; i < frames; i++) {
              const part = shape === 'loud then quiet' && i > frames / 2 ? peak / 10 : peak
              samples[i] = Math.sin((i * 2 * Math.PI * hz) / rate) * part
            }
          }
        }
        const source = ctx.createBufferSource()
        source.buffer = buffer
        source.connect(mixer.input(`t${t}`))
        source.start()
        if (scene.endAtClick) source.stop(4801 / rate)
      })
      const { then } = scene
      if (then) {
        void ctx.suspend(then.atSec).then(() => {
          change(then.mixes, then.master)
          if (then.bpm) project = applyCommand(project, { type: 'setTempo', bpm: then.bpm })
          if (then.removeFirst) project = applyCommand(project, { type: 'removeTrack', trackId: 't0' })
          mixer.setProject(project)
          return ctx.resume()
        })
      }
      const out = await ctx.startRendering()
      return { left: [...out.getChannelData(0)], right: [...out.getChannelData(1)], tailSec: tailSec(project) }
    },
    { scene, rate: RATE },
  )
  return { left, right, tailSec }
}

const peak = (samples: number[], from = 0, to = samples.length) => {
  let max = 0
  for (let i = from; i < to; i++) max = Math.max(max, Math.abs(samples[i]!))
  return max
}
const peakAt = (samples: number[], from = 0, to = samples.length) => {
  let best = from
  for (let i = from; i < to; i++) if (Math.abs(samples[i]!) > Math.abs(samples[best]!)) best = i
  return best
}
const db = (ratio: number) => 20 * Math.log10(ratio)
/** Skips the start, where filters settle. */
const steady = (samples: number[]) => peak(samples, RATE / 2)

test('a neutral mix only delays the sound by 6 ms', async ({ page }) => {
  for (const right of [undefined, -0.2]) {
    const out = await render(page, { sources: [{ shape: 'tone', level: 0.5, right }] })
    const worst = (samples: number[], level: number) => {
      let max = 0
      for (let i = DELAY; i < RATE; i++) {
        const wanted = Math.sin(((i - DELAY) * 2 * Math.PI * 440) / RATE) * level
        max = Math.max(max, Math.abs(samples[i]! - wanted))
      }
      return max
    }
    expect(worst(out.left, 0.5)).toBeLessThan(1e-6)
    expect(worst(out.right, right ?? 0.5)).toBeLessThan(1e-6)
  }
})

test('volume, mute and solo', async ({ page }) => {
  const tones: Source[] = [{ shape: 'tone', level: 0.4 }, { shape: 'silence' }]
  expect(steady((await render(page, { sources: tones, mixes: [{ volumeDb: -6.0206 }] })).left)).toBeCloseTo(0.2, 3)
  expect(steady((await render(page, { sources: tones, master: { volumeDb: -6.0206 } })).left)).toBeCloseTo(0.2, 3)
  for (const mixes of [[{ muted: true }], [{ volumeDb: -60 }], [{}, { soloed: true }]] as TrackMixChange[][]) {
    expect(peak((await render(page, { sources: tones, mixes })).left)).toBe(0)
  }
})

test('pan turns the far side down and never the near side up', async ({ page }) => {
  const sources: Source[] = [{ shape: 'tone', level: 0.4, right: 0.2 }]
  for (const [pan, left, right] of [
    [-1, 0.4, 0],
    [-0.5, 0.4, 0.1],
    [0.5, 0.2, 0.2],
    [1, 0, 0.2],
  ] as const) {
    const out = await render(page, { sources, mixes: [{ pan }] })
    expect(steady(out.left)).toBeCloseTo(left, 3)
    expect(steady(out.right)).toBeCloseTo(right, 3)
  }
})

test('each EQ band changes its own range', async ({ page }) => {
  const change = async (hz: number, eq: TrackMixChange['eq']) =>
    db(steady((await render(page, { sources: [{ shape: 'tone', hz, level: 0.1 }], mixes: [{ eq }] })).left) / 0.1)
  expect(Math.abs((await change(40, { lowDb: 12 })) - 12)).toBeLessThan(1)
  expect(Math.abs(await change(5000, { lowDb: 12 }))).toBeLessThan(0.5)
  expect(Math.abs((await change(1000, { midDb: -12 })) + 12)).toBeLessThan(0.5)
  expect(Math.abs((await change(3000, { midDb: 6, midHz: 3000 })) - 6)).toBeLessThan(0.5)
  expect(Math.abs((await change(16_000, { highDb: 12 })) - 12)).toBeLessThan(1)
  expect(Math.abs(await change(200, { highDb: 12 }))).toBeLessThan(0.5)
})

test('a compressor evens out loud and quiet, and stays in time', async ({ page }) => {
  const on = { compressor: { on: true, thresholdDb: -30, ratio: 8 } }
  const { left } = await render(page, { sources: [{ shape: 'loud then quiet', level: 0.8 }], mixes: [on], sec: 4 })
  const difference = db(peak(left, RATE, 2 * RATE) / peak(left, 3 * RATE, 4 * RATE))
  // They go in 20 dB apart.
  expect(difference).toBeLessThan(14)
  const clicks: Source[] = [
    { shape: 'click', level: 0.5, right: 0 },
    { shape: 'click', level: 0, right: 0.5 },
  ]
  const both = await render(page, { sources: clicks, mixes: [on] })
  expect(peakAt(both.left)).toBe(4800 + DELAY)
  expect(peakAt(both.right)).toBe(4800 + DELAY)
})

test('echoes land on the beat and fade', async ({ page }) => {
  const echo = { on: true, beats: 0.5, feedback: 0.35, level: 0.5 } as const
  const { left } = await render(page, { sources: [{ shape: 'click', level: 1 }], mixes: [{ echo }] })
  const first = 4800 + DELAY
  const at = (n: number) => left[first + n * 12_000]!
  expect(at(0)).toBeCloseTo(1, 5)
  expect(at(1)).toBeCloseTo(0.5, 3)
  expect(at(2)).toBeCloseTo(0.175, 3)
  expect(at(3)).toBeCloseTo(0.06125, 3)
})

test('a compressor keeps the last of a sound', async ({ page }) => {
  // The click is held back by 6 ms, and nothing follows it.
  const { left } = await render(page, {
    sources: [{ shape: 'click', level: 1 }],
    mixes: [{ compressor: { on: true, thresholdDb: 0, ratio: 1 } }],
    sec: (4800 + 1) / RATE + 0.05,
    endAtClick: true,
  })
  expect(peakAt(left)).toBe(4800 + DELAY)
  expect(peak(left)).toBeGreaterThan(0.2)
})

test('muting silences echoes', async ({ page }) => {
  needsPause()
  const echo = { on: true, beats: 0.5, feedback: 0.35, level: 0.5 } as const
  const cut = await render(page, {
    sources: [{ shape: 'click', level: 1 }],
    mixes: [{ echo }],
    then: { atSec: 0.2, mixes: [{ muted: true }] },
  })
  expect(peak(cut.left, 0.3 * RATE)).toBeLessThan(1e-3)
})

test('reverb lasts about as long as asked, and is the same every time', async ({ page }) => {
  const scene: Scene = { sources: [{ shape: 'click', level: 1 }], mixes: [{ reverb: 1 }], master: { reverbSec: 1 }, sec: 2 }
  const a = await render(page, scene)
  const tail = (from: number) => peak(a.left, (0.12 + from) * RATE, (0.17 + from) * RATE)
  expect(tail(0)).toBeGreaterThan(0.005)
  expect(db(tail(0.9) / tail(0))).toBeLessThan(-45)
  expect(peak(a.left, 1.2 * RATE)).toBeLessThan(1e-6)
  expect(await render(page, scene)).toEqual(a)
})

test('changing any setting while it plays makes no jump', async ({ page }) => {
  needsPause()
  test.slow()
  const busy: TrackMixChange = {
    eq: { lowDb: 3 },
    compressor: { on: true },
    echo: { on: true },
    reverb: 0.5,
  }
  const sources: Source[] = [{ shape: 'tone', hz: 200, level: 0.3 }]
  const changes: [string, TrackMixChange, Scene['then']][] = [
    ['volume', {}, { atSec: 0.5, mixes: [{ volumeDb: -60 }] }],
    ['pan', {}, { atSec: 0.5, mixes: [{ pan: 1 }] }],
    ['mute', {}, { atSec: 0.5, mixes: [{ muted: true }] }],
    ['eq on', {}, { atSec: 0.5, mixes: [{ eq: { lowDb: 12 } }] }],
    ['eq moved', busy, { atSec: 0.5, mixes: [{ eq: { lowDb: -12, midDb: 9, midHz: 300 } }] }],
    ['eq off', busy, { atSec: 0.5, mixes: [{ eq: { lowDb: 0 } }] }],
    ['compressor on', {}, { atSec: 0.5, mixes: [{ compressor: { on: true } }] }],
    ['compressor off', busy, { atSec: 0.5, mixes: [{ compressor: { on: false } }] }],
    ['echo on', {}, { atSec: 0.5, mixes: [{ echo: { on: true, level: 1 } }] }],
    ['echo off', busy, { atSec: 0.5, mixes: [{ echo: { on: false } }] }],
    ['echo time', busy, { atSec: 0.5, mixes: [{ echo: { beats: 0.25 } }] }],
    ['tempo', busy, { atSec: 0.5, bpm: 97 }],
    ['reverb on', {}, { atSec: 0.5, mixes: [{ reverb: 1 }] }],
    ['reverb off', busy, { atSec: 0.5, mixes: [{ reverb: 0 }] }],
    ['reverb length', busy, { atSec: 0.5, master: { reverbSec: 4 } }],
    ['master', busy, { atSec: 0.5, master: { volumeDb: -60 } }],
    ['removed', busy, { atSec: 0.5, removeFirst: true }],
  ]
  const jumps: string[] = []
  for (const [name, mix, then] of changes) {
    const { left, right } = await render(page, { sources, mixes: [mix], then })
    // The largest change of slope. A smooth tone hardly has any, and a click is nothing else.
    const bend = (samples: number[], from: number, to: number) => {
      let max = 0
      for (let i = Math.round(from * RATE); i < to * RATE; i++) {
        max = Math.max(max, Math.abs(samples[i + 1]! - 2 * samples[i]! + samples[i - 1]!))
      }
      return max
    }
    const after = Math.max(bend(left, 0.495, 0.95), bend(right, 0.495, 0.95))
    if (after > 0.01) jumps.push(`${name}: ${after.toFixed(4)}`)
  }
  expect(jumps).toEqual([])
})

test('the tail covers echoes and reverb', async ({ page }) => {
  const click: Source[] = [{ shape: 'click', level: 1 }]
  expect((await render(page, { sources: click })).tailSec).toBe(0)
  expect((await render(page, { sources: click, mixes: [{ echo: { on: true }, reverb: 1, muted: true }] })).tailSec).toBe(0)
  const mixes: TrackMixChange[] = [{ echo: { on: true, beats: 0.25, feedback: 0.6, level: 1 }, reverb: 1 }]
  const { left, tailSec } = await render(page, { sources: click, mixes, master: { reverbSec: 1 }, sec: 5 })
  expect(tailSec).toBeGreaterThan(1)
  expect(tailSec).toBeLessThan(4.5)
  expect(db(peak(left, Math.round((0.106 + tailSec) * RATE)))).toBeLessThan(-60)
})

test('a change glides only what changed, and the glide ends', async ({ page }) => {
  needsPause()
  await page.goto(BLANK)
  const { glides, endings } = await page.evaluate(async () => {
    const paths = ['/src/engine/mixer.ts', '/src/model/commands.ts', '/src/model/project.ts']
    const [{ Mixer }, { applyCommand }, { createProject, createTrack }] = (await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    )) as [
      typeof import('../../src/engine/mixer'),
      typeof import('../../src/model/commands'),
      typeof import('../../src/model/project'),
    ]
    const change = { eq: { lowDb: 3 }, compressor: { on: true }, echo: { on: true }, reverb: 0.3 }
    let project = { ...createProject(), tracks: ['a', 'b', 'c'].map((id) => createTrack({ id, name: '', color: '' })) }
    for (const trackId of ['a', 'b', 'c']) project = applyCommand(project, { type: 'setTrackMix', trackId, change })
    const ctx = new OfflineAudioContext(2, 48_000, 48_000)
    const mixer = new Mixer(ctx, ctx.destination)
    mixer.setProject(project)
    const calls = { glides: 0, endings: 0 }
    const { setTargetAtTime, setValueAtTime } = AudioParam.prototype
    AudioParam.prototype.setTargetAtTime = function (...args) {
      calls.glides++
      return setTargetAtTime.apply(this, args)
    }
    AudioParam.prototype.setValueAtTime = function (...args) {
      calls.endings++
      return setValueAtTime.apply(this, args)
    }
    void ctx.suspend(0.5).then(() => {
      mixer.setProject(applyCommand(project, { type: 'setTrackMix', trackId: 'b', change: { volumeDb: -6 } }))
      return ctx.resume()
    })
    await ctx.startRendering()
    return calls
  })
  // The left and right volume of one track.
  expect(glides).toBe(2)
  // A glide that is never ended keeps the browser working on it for good.
  expect(endings).toBe(2)
})

test('several quick changes to an effect never silence the track', async ({ page }) => {
  needsPause()
  await page.goto(BLANK)
  const quietest = await page.evaluate(async () => {
    const paths = ['/src/engine/mixer.ts', '/src/model/commands.ts', '/src/model/project.ts']
    const [{ Mixer }, { applyCommand }, { createProject, createTrack }] = (await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    )) as [
      typeof import('../../src/engine/mixer'),
      typeof import('../../src/model/commands'),
      typeof import('../../src/model/project'),
    ]
    type Change = { mix?: import('../../src/model/mix').TrackMixChange; master?: Partial<import('../../src/model/mix').MasterMix> }
    /** The lowest 10 ms peak while the changes happen, as a share of the level before them. */
    const run = async (first: Change, changes: Change[], everySec: number, direct = true) => {
      const rate = 48_000
      const ctx = new OfflineAudioContext(2, 3 * rate, rate)
      let project = { ...createProject(), tracks: [createTrack({ id: 't', name: '', color: '' })] }
      const change = ({ mix = {}, master = {} }: Change) => {
        project = applyCommand(project, { type: 'setTrackMix', trackId: 't', change: mix })
        project = applyCommand(project, { type: 'setMaster', change: master })
      }
      change(first)
      const mixer = new Mixer(ctx, ctx.destination)
      mixer.setProject(project)
      const tone = new OscillatorNode(ctx, { frequency: 1000 })
      const quiet = new GainNode(ctx, { gain: 0.3 })
      tone.connect(quiet).connect(mixer.input('t'))
      tone.start()
      changes.forEach((next, i) => {
        void ctx.suspend(1.5 + i * everySec).then(() => {
          change(next)
          mixer.setProject(project)
          return ctx.resume()
        })
      })
      const out = await ctx.startRendering()
      const sides = [out.getChannelData(0), out.getChannelData(1)]
      // Without the direct sound, only what the effect adds is left.
      const wet = (i: number) => Math.abs(sides[0]![i]! - (direct ? 0 : 0.3 * Math.sin((2 * Math.PI * 1000 * (i - 288)) / rate)))
      const levels: number[] = []
      for (let at = 1.4; at < 2.8; at += 0.01) {
        let peak = 0
        for (let i = Math.round(at * rate); i < Math.round((at + 0.01) * rate); i++) peak = Math.max(peak, wet(i))
        levels.push(peak)
      }
      return Math.min(...levels.slice(10)) / Math.max(...levels.slice(0, 10))
    }
    const eq = (lowDb: number): Change => ({ mix: { eq: { lowDb } } })
    const compressor = (on: boolean): Change => ({ mix: { compressor: { on, thresholdDb: 0, ratio: 1.5 } } })
    const echo = (beats: 0.25 | 0.5 | 1): Change => ({ mix: { echo: { on: true, beats, level: 0.8 } } })
    const result: Record<string, number> = {}
    for (const gap of [0.02, 0.06, 0.1, 0.145, 0.16, 0.2]) {
      result[`EQ through 0, ${gap} s`] = await run(eq(-0.5), [eq(0), eq(0.5)], gap)
      result[`EQ to 0, back and to 0, ${gap} s`] = await run(eq(-0.5), [eq(0), eq(0.5), eq(0)], gap)
      result[`compressor on and off, ${gap} s`] = await run(compressor(false), [compressor(true), compressor(false)], gap)
      result[`compressor on, off and on, ${gap} s`] = await run(compressor(false), [true, false, true].map(compressor), gap)
    }
    const lengths = Array.from({ length: 12 }, (_, i): Change => ({ master: { reverbSec: 2 + i / 10 } }))
    result['reverb length drag'] = await run({ mix: { reverb: 1 } }, lengths, 0.05, false)
    result['echo time'] = await run(echo(0.25), [echo(0.5), echo(1), echo(0.25)], 0.05, false)
    return result
  })
  for (const [change, level] of Object.entries(quietest)) {
    expect.soft(level, change).toBeGreaterThan(change.startsWith('reverb') ? 0.2 : change.startsWith('echo') ? 0.3 : 0.85)
  }
})
