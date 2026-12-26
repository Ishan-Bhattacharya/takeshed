import { expect, test, type Page } from '@playwright/test'
import type { TrackMixChange } from '../../src/model/mix'
import type { Project } from '../../src/model/project'
import { BLANK, fakeMicrophone } from './helpers'

test.use({ launchOptions: fakeMicrophone() })

interface Song {
  /** A click (one full-scale sample) at the start of each clip, or two tones. */
  sound: 'click' | 'tones'
  clips: { beat: number; sec: number }[][]
  mixes?: TrackMixChange[]
  /** What reading does after this many frames. */
  broken?: { how: 'throws' | 'ends' | 'silent'; afterFrames: number }
  noSuspend?: boolean
  abortAt?: number
  /** Also play it, and compare. */
  compare?: boolean
}

const run = (page: Page, song: Song) =>
  page.evaluate(async (song) => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const [{ renderMix }, { exportWav }, { applyCommand }, { createProject, createTrack }, { Mixer }, { Transport }] =
      (await Promise.all(
        [
          '/src/engine/render.ts',
          '/src/app/exportWav.ts',
          '/src/model/commands.ts',
          '/src/model/project.ts',
          '/src/engine/mixer.ts',
          '/src/engine/transport.ts',
        ].map(load),
      )) as [
        typeof import('../../src/engine/render'),
        typeof import('../../src/app/exportWav'),
        typeof import('../../src/model/commands'),
        typeof import('../../src/model/project'),
        typeof import('../../src/engine/mixer'),
        typeof import('../../src/engine/transport'),
      ]
    if (song.noSuspend) delete (OfflineAudioContext.prototype as Partial<OfflineAudioContext>).suspend
    let project: Project = {
      ...createProject(),
      assets: { a: { id: 'a', name: 'Vocal', durationSec: 3600, channels: 1 } },
      tracks: song.clips.map((clips, t) =>
        createTrack({
          id: `t${t}`,
          name: `Track ${t}`,
          color: '',
          clips: clips.map(({ beat, sec }, i) => ({ id: `${t}-${i}`, assetId: 'a', startBeat: beat, offsetSec: 0, durationSec: sec })),
        }),
      ),
    }
    song.mixes?.forEach((change, i) => (project = applyCommand(project, { type: 'setTrackMix', trackId: `t${i}`, change })))
    let mostRead = 0
    const read = async (_id: string, from: number, frames: number) => {
      mostRead = Math.max(mostRead, from + frames)
      const { broken } = song
      if (broken && from + frames > broken.afterFrames) {
        if (broken.how === 'throws') throw new Error('disk')
        if (broken.how === 'silent') return []
        frames = Math.max(0, broken.afterFrames - from)
      }
      const samples = new Float32Array(frames)
      for (let i = 0; i < frames; i++) {
        const at = from + i
        samples[i] = song.sound === 'click' ? (at === 0 ? 0.9 : 0) : Math.sin(at * 0.03) * 0.2 + Math.sin(at * 0.17) * 0.2 * (at % 24_000 < 9000 ? 1 : 0.1)
      }
      return [samples]
    }
    const progress: number[] = []
    const control = new AbortController()
    const options = {
      signal: control.signal,
      onProgress(fraction: number) {
        progress.push(fraction)
        if (song.abortAt !== undefined && fraction >= song.abortAt) control.abort()
      },
    }
    const startedMs = performance.now()
    let file: Blob
    let peakDb: number
    try {
      ;({ file, peakDb } = await exportWav(project, read, options))
    } catch (error) {
      return { failed: `${(error as Error).name}: ${(error as Error).message}`, ms: performance.now() - startedMs }
    }
    const header = new DataView(await file.slice(0, 44).arrayBuffer())
    const samples = new Int16Array(await file.slice(44).arrayBuffer())
    const clicks: number[] = []
    for (let i = 0; i < samples.length; i += 2) {
      const isPeak = Math.abs(samples[i]!) > 12_000 && Math.abs(samples[i]!) >= Math.abs(samples[i - 2] ?? 0) && Math.abs(samples[i]!) > Math.abs(samples[i + 2] ?? 0)
      if (isPeak) clicks.push(i / 2)
    }
    const result = { rate: header.getUint32(24, true), sec: samples.length / 2 / 44_100, clicks, peakDb, progress, mostRead, type: file.type, differenceDb: 0, playedPeak: 0 }
    if (!song.compare) return result

    const ctx = new AudioContext({ sampleRate: 48_000 })
    const code = `registerProcessor('tape', class extends AudioWorkletProcessor {
      process([input]) { if (input[0]) this.port.postMessage({ at: currentFrame, sides: input.map((side) => side.slice()) }); return true } })`
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    const tape = new AudioWorkletNode(ctx, 'tape', { channelCount: 2, channelCountMode: 'explicit' })
    const blocks: { at: number; sides: Float32Array[] }[] = []
    tape.port.onmessage = ({ data }) => blocks.push(data)
    tape.connect(ctx.destination)
    const transport = new Transport(ctx, new Mixer(ctx, tape), read, () => {})
    transport.setProject(project)
    // A compressor needs a moment after the page opens.
    await new Promise((resolve) => setTimeout(resolve, 600))
    await transport.play()
    const first = Math.round(transport.startedAtSec * 48_000)
    const rendered = await renderMix(project, read, { signal: new AbortController().signal, onProgress: () => {} })
    const length = rendered[0].length
    while ((blocks.at(-1)?.at ?? 0) < first + length + 128) await new Promise((resolve) => setTimeout(resolve, 100))
    transport.stop()
    let worst = 0
    for (const { at, sides } of blocks) {
      for (const side of [0, 1] as const) {
        sides[side]!.forEach((sample, i) => {
          const wanted = rendered[side][at + i - first]
          if (wanted === undefined) return
          worst = Math.max(worst, Math.abs(sample - wanted))
          result.playedPeak = Math.max(result.playedPeak, Math.abs(sample))
        })
      }
    }
    await ctx.close()
    result.differenceDb = 20 * Math.log10(worst)
    return result
  }, song)

test.beforeEach(({ page }) => page.goto(BLANK))

test('clicks land where they should in the file, from the first beat to late in a song', async ({ page }) => {
  const result = await run(page, { sound: 'click', clips: [[0, 4, 63].map((beat) => ({ beat, sec: 0.4 }))] })
  if ('failed' in result) throw new Error(result.failed)
  expect(result).toMatchObject({ rate: 44_100, type: 'audio/wav' })
  expect(result.sec).toBeCloseTo(31.9, 3)
  expect(result.clicks).toEqual([0, 2 * 44_100, 31.5 * 44_100])
  expect(result.progress.at(-1)).toBe(1)
  expect(result.progress).toEqual([...result.progress].sort((a, b) => a - b))
})

test('the file matches playback, with every effect on', async ({ page }) => {
  const mix: TrackMixChange = {
    volumeDb: -3,
    pan: 0.3,
    eq: { lowDb: 4, midDb: -3, highDb: 5 },
    compressor: { on: true, thresholdDb: -30, ratio: 6 },
    echo: { on: true, beats: 0.25, feedback: 0.4, level: 0.4 },
    reverb: 0.5,
  }
  const result = await run(page, {
    sound: 'tones',
    clips: [[{ beat: 0, sec: 2.3 }], [{ beat: 1, sec: 1.5 }]],
    mixes: [mix, { pan: -0.6, reverb: 0.2 }],
    compare: true,
  })
  if ('failed' in result) throw new Error(result.failed)
  expect(result.playedPeak).toBeGreaterThan(0.1)
  expect(result.differenceDb).toBeLessThan(-60)
})

test('mutes and solos apply, and the file leaves room for echoes', async ({ page }) => {
  const clips = [[{ beat: 0, sec: 0.5 }], [{ beat: 2, sec: 0.5 }]]
  const muted = await run(page, { sound: 'click', clips, mixes: [{ muted: true }] })
  expect(muted).toMatchObject({ clicks: [44_100] })
  const echo = { on: true, beats: 1, feedback: 0, level: 0.9 } as const
  const solo = await run(page, { sound: 'click', clips, mixes: [{}, { soloed: true, echo }] })
  expect(solo).toMatchObject({ clicks: [44_100, 66_150], sec: expect.closeTo(2, 2) })
})

for (const how of ['throws', 'ends'] as const) {
  test(`audio that ${how === 'throws' ? "can't be read" : 'is cut short'} stops the export`, async ({ page }) => {
    const song: Song = { sound: 'tones', clips: [[{ beat: 0, sec: 20 }]], broken: { how, afterFrames: 480_000 } }
    expect(await run(page, song)).toMatchObject({ failed: expect.stringContaining('Vocal') })
  })
}

test('audio already known to be missing stays silent, as in playback', async ({ page }) => {
  const result = await run(page, { sound: 'click', clips: [[{ beat: 0, sec: 1 }]], broken: { how: 'silent', afterFrames: 0 } })
  expect(result).toMatchObject({ clicks: [], sec: 1 })
})

test('cancelling stops the export quickly', async ({ page }) => {
  const result = await run(page, { sound: 'tones', clips: [[{ beat: 0, sec: 600 }]], abortAt: 0.02 })
  expect(result).toMatchObject({ failed: expect.stringMatching(/^AbortError/) })
  if (!('ms' in result)) throw new Error('not cancelled')
  expect(result.ms).toBeLessThan(5000)
})

test('a browser that cannot pause a render still exports, up to a limit', async ({ page }) => {
  const short = await run(page, { sound: 'click', clips: [[0, 40].map((beat) => ({ beat, sec: 1 }))], noSuspend: true })
  expect(short).toMatchObject({ clicks: [0, 20 * 44_100] })
  const long = await run(page, { sound: 'click', clips: [[{ beat: 0, sec: 1900 }]], noSuspend: true })
  expect(long).toMatchObject({ failed: expect.stringContaining('Chrome or Edge') })
})
