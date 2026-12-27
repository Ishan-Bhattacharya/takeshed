import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { defaultTrackMix, type TrackMixChange } from '../../src/model/mix'
import type { Instrument, Note } from '../../src/model/notes'
import type { AudioClip, Project, Track } from '../../src/model/project'
import { BLANK, button, clipOptions, debuggerFor, importFiles, tone, withMicrophone } from './helpers'

test.use(withMicrophone)

interface Song {
  /** A click (one full-scale sample) at the start of each clip, or two tones. */
  sound: 'click' | 'tones'
  clips: { beat: number; sec: number }[][]
  mixes?: TrackMixChange[]
  /** Added after the others. */
  instruments?: Track[]
  bpm?: number
  /** What reading does after this many frames. */
  broken?: { how: 'throws' | 'ends' | 'silent'; afterFrames: number }
  noSuspend?: boolean
  abortAt?: number
  /** Also play it, and compare. */
  compare?: boolean
}

const RIM = 7
const drums: Instrument = { type: 'drums', kit: 'dry' }
const pad: Instrument = { type: 'synth', preset: 'pad', brightness: 0.5, releaseSec: 1 }
/** A track that repeats one bar of these notes. */
const notesTrack = (index: number, instrument: Instrument, lengthBeats: number, notes: Omit<Note, 'id' | 'velocity'>[]): Track => ({
  id: `t${index}`,
  name: `Notes ${index}`,
  color: '',
  mix: defaultTrackMix,
  instrument,
  clips: [
    {
      id: `n${index}`,
      startBeat: 0,
      lengthBeats,
      offsetBeats: 0,
      pattern: { bars: 1, notes: notes.map((note, i) => ({ ...note, id: String(i), velocity: 1 })) },
    },
  ],
})
const hits = (pitch: number, beats: number[]) => beats.map((beat) => ({ pitch, beat, lengthBeats: 0.25 }))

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
    project = { ...project, bpm: song.bpm ?? 120, tracks: [...project.tracks, ...(song.instruments ?? [])] }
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
        if (song.abortAt === undefined || fraction < song.abortAt || control.signal.aborted) return
        startedMs = performance.now()
        control.abort()
      },
    }
    /** Or cancelled. */
    let startedMs = performance.now()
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
    const result = { rate: header.getUint32(24, true), sec: samples.length / 2 / 44_100, clicks, peakDb, progress, mostRead, type: file.type, differenceDb: 0, playedPeak: 0, skipped: false }
    if (!song.compare) return result

    // Not while playing, which the app never does either: it keeps the page busy for longer than playback plans ahead.
    const rendered = await renderMix(project, read, { signal: new AbortController().signal, onProgress: () => {} })
    const length = rendered[0].length
    const ctx = new AudioContext({ sampleRate: 48_000 })
    const code = `registerProcessor('tape', class extends AudioWorkletProcessor {
      process([input]) { if (input[0]) this.port.postMessage({ at: currentFrame, sides: input.map((side) => side.slice()) }); return true } })`
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    const tape = new AudioWorkletNode(ctx, 'tape', { channelCount: 2, channelCountMode: 'explicit' })
    const blocks: { at: number; sides: Float32Array[] }[] = []
    // The browser's clock sometimes repeats a step and then catches up, though no sound is lost.
    tape.port.onmessage = ({ data }) => blocks.push({ ...data, at: Math.max(data.at, (blocks.at(-1)?.at ?? -Infinity) + 128) })
    tape.connect(ctx.destination)
    const transport = new Transport(ctx, new Mixer(ctx, tape), read, () => (result.skipped = true))
    transport.setProject(project)
    // A new compressor needs a moment of sound to settle, and the sound may start later than the page.
    while (ctx.currentTime < 0.6) await new Promise((resolve) => setTimeout(resolve, 50))
    await transport.play()
    const first = Math.round(transport.startedAtSec * 48_000)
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
  const song: Song = {
    sound: 'tones',
    clips: [[{ beat: 0, sec: 2.3 }], [{ beat: 1, sec: 1.5 }]],
    mixes: [mix, { pan: -0.6, reverb: 0.2 }],
    compare: true,
  }
  let result = await run(page, song)
  // A busy computer can make playback skip, which it reports. There is nothing to compare then.
  for (let tries = 0; tries < 2 && 'skipped' in result && result.skipped; tries++) result = await run(page, song)
  if ('failed' in result) throw new Error(result.failed)
  expect(result.playedPeak).toBeGreaterThan(0.1)
  expect(result.differenceDb).toBeLessThan(-60)
})

test('a browser that cannot pause a render still includes the very end', async ({ page }) => {
  const result = await run(page, { sound: 'click', clips: [[0, 7].map((beat) => ({ beat, sec: 0.1 }))], noSuspend: true })
  expect(result).toMatchObject({ clicks: [0, 3.5 * 44_100] })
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

test('a muted track is not read, so it cannot stop an export', async ({ page }) => {
  const song: Song = { sound: 'tones', clips: [[{ beat: 0, sec: 1 }]], mixes: [{ muted: true }], broken: { how: 'throws', afterFrames: 0 } }
  expect(await run(page, song)).toMatchObject({ clicks: [], sec: 1 })
})

test('many tracks add up in the file', async ({ page }) => {
  // One click each, on its own beat.
  const clips = Array.from({ length: 7 }, (_, beat) => [{ beat, sec: 0.4 }])
  expect(await run(page, { sound: 'click', clips })).toMatchObject({ clicks: clips.map((_, beat) => beat * 22_050) })
})

test('audio already known to be missing stays silent, as in playback', async ({ page }) => {
  const result = await run(page, { sound: 'click', clips: [[{ beat: 0, sec: 1 }]], broken: { how: 'silent', afterFrames: 0 } })
  expect(result).toMatchObject({ clicks: [], sec: 1 })
})

test('cancelling stops the export quickly', async ({ page }) => {
  const result = await run(page, { sound: 'tones', clips: [[{ beat: 0, sec: 600 }]], abortAt: 0.02 })
  expect(result).toMatchObject({ failed: expect.stringMatching(/^AbortError/) })
  if (!('ms' in result)) throw new Error('not cancelled')
  expect(result.ms).toBeLessThan(1000)
})

test('a cancelled or failed export gives its memory back', async ({ page }) => {
  await page.evaluate(() => {
    const refs: WeakRef<OfflineAudioContext>[] = []
    const Original = OfflineAudioContext
    window.OfflineAudioContext = class extends Original {
      constructor(...args: [number, number, number]) {
        super(...args)
        refs.push(new WeakRef(this))
      }
    } as typeof OfflineAudioContext
    Object.assign(window, { refs })
  })
  const clips = [0, 1, 2].map(() => [{ beat: 0, sec: 60 }])
  for (let i = 0; i < 3; i++) await run(page, { sound: 'tones', clips, abortAt: 0.4 })
  await run(page, { sound: 'tones', clips, broken: { how: 'throws', afterFrames: 30 * 48_000 } })
  const session = await debuggerFor(page)
  const alive = async () => {
    await session.send('HeapProfiler.collectGarbage')
    return page.evaluate(() => (window as unknown as { refs: WeakRef<object>[] }).refs.filter((ref) => ref.deref()).length)
  }
  // The browser may hold on to the last one it finished.
  await expect.poll(alive, { timeout: 10_000 }).toBeLessThanOrEqual(1)
})

test('running out of memory part way fails the export, rather than leaving it hanging', async ({ page }) => {
  await page.evaluate(() => {
    const { createBuffer } = BaseAudioContext.prototype
    let calls = 0
    BaseAudioContext.prototype.createBuffer = function (...args) {
      if (++calls > 6) throw new DOMException('out of memory', 'NotSupportedError')
      return createBuffer.apply(this, args)
    }
  })
  const result = await Promise.race([
    run(page, { sound: 'tones', clips: [[{ beat: 0, sec: 40 }]] }),
    page.waitForTimeout(5000).then(() => 'still going'),
  ])
  expect(result).toMatchObject({ failed: expect.stringContaining('NotSupportedError') })
})

test('a browser that cannot pause a render still exports, up to a limit', async ({ page }) => {
  const short = await run(page, { sound: 'click', clips: [[0, 40].map((beat) => ({ beat, sec: 1 }))], noSuspend: true })
  expect(short).toMatchObject({ clicks: [0, 20 * 44_100] })
  const long = await run(page, { sound: 'click', clips: [[{ beat: 0, sec: 1900 }]], noSuspend: true })
  expect(long).toMatchObject({ failed: expect.stringContaining('Chrome or Edge') })
})

test('notes do not count towards that limit', async ({ page, browserName }) => {
  test.skip(browserName !== 'firefox', 'Only Firefox exports without pausing, and others are slow at it')
  // Four minutes of eight tracks, which takes a slow computer most of a minute.
  test.slow()
  const instruments = Array.from({ length: 8 }, (_, i) => notesTrack(i, drums, 480, hits(RIM, [0])))
  expect(await run(page, { sound: 'click', clips: [], instruments, noSuspend: true })).toMatchObject({ sec: expect.closeTo(240, 0) })
})

/** Opens the app with ten-second tones, and answers with the Export button. */
async function openWith(page: Page, ...names: string[]) {
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  await importFiles(page, names.map((name) => tone(name, 10)))
  await expect(clipOptions(page)).toHaveCount(names.length)
  await expect(button(page, 'Export')).toBeEnabled()
}
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export' })
const start = (page: Page) => dialog(page).getByRole('button', { name: 'Export WAV' })

/** Makes every pause of an export take a while, so there is time to look at it. */
const slowExport = (page: Page) =>
  page.addInitScript(() => {
    const resume = OfflineAudioContext.prototype.resume
    OfflineAudioContext.prototype.resume = async function () {
      await new Promise((resolve) => setTimeout(resolve, 700))
      return resume.call(this)
    }
  })

test('export downloads a WAV named after the project', async ({ page }) => {
  await openWith(page, 'a.wav')
  await page.getByLabel('Project name').fill('My: song/2?')
  await button(page, 'Play').click()
  await button(page, 'Export').click()
  await expect(dialog(page).getByText('My song2.wav')).toBeVisible()
  await expect(dialog(page).getByText('0:10')).toBeVisible()
  const download = page.waitForEvent('download')
  await start(page).click()
  expect((await download).suggestedFilename()).toBe('My song2.wav')
  const file = readFileSync(await (await download).path())
  expect([file.toString('latin1', 0, 4), file.readUInt16LE(22), file.readUInt32LE(24)]).toEqual(['RIFF', 2, 44_100])
  expect((file.length - 44) / 4 / 44_100).toBeCloseTo(10, 3)
  let peak = 0
  for (let at = 44; at < file.length; at += 2) peak = Math.max(peak, Math.abs(file.readInt16LE(at)))
  expect(peak / 32_768).toBeCloseTo(0.244, 2)
  await expect(dialog(page).getByRole('status')).toHaveText(/^Exported\. The loudest part is at −12\.[23] dB\.$/)
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(dialog(page)).toBeHidden()
  await expect(button(page, 'Play')).toBeVisible()
})

test('a mix that is too loud says by how much', async ({ page }) => {
  await openWith(page, 'a.wav', 'b.wav')
  await button(page, 'Mixer').click()
  for (const name of ['a volume', 'b volume', 'Master volume']) {
    await page.getByRole('region', { name: 'Mixer' }).getByRole('slider', { name }).fill('6')
  }
  await button(page, 'Export').click()
  await start(page).click()
  await expect(dialog(page).getByRole('status')).toHaveText(
    'Exported. The mix is 5.8 dB too loud, so the loudest parts will distort. Turn Master down and export again.',
  )
})

test('cancel closes the export and nothing is downloaded', async ({ page }) => {
  await slowExport(page)
  await openWith(page, 'a.wav')
  let downloads = 0
  page.on('download', () => downloads++)
  for (const cancel of [() => dialog(page).getByRole('button', { name: 'Cancel' }).click(), () => page.keyboard.press('Escape')]) {
    await button(page, 'Export').click()
    await start(page).click()
    await expect(dialog(page).getByRole('progressbar')).toBeVisible()
    await cancel()
    await expect(dialog(page)).toBeHidden()
  }
  await page.waitForTimeout(1500)
  expect(downloads).toBe(0)
  await button(page, 'Play').click()
  await expect(button(page, 'Stop')).toBeVisible()
})

test('nothing plays, records or is deleted from the keyboard while exporting', async ({ page }) => {
  await slowExport(page)
  await openWith(page, 'a.wav')
  await clipOptions(page).click()
  await button(page, 'Export').click()
  await start(page).click()
  await expect(dialog(page).getByRole('progressbar')).toBeVisible()
  for (const key of ['Space', 'r', 'Delete', 'Control+z']) {
    await dialog(page).getByRole('heading').click()
    await page.keyboard.press(key)
  }
  await expect(button(page, 'Stop')).toHaveCount(0)
  await expect(clipOptions(page)).toHaveCount(1)
  await expect(dialog(page).getByRole('status')).toContainText('Exported.', { timeout: 10_000 })
})

test('an unreadable recording is reported, and nothing is downloaded', async ({ page }) => {
  await openWith(page, 'a.wav')
  let downloads = 0
  page.on('download', () => downloads++)
  await page.evaluate(async () => {
    const pcm = await (await navigator.storage.getDirectory()).getDirectoryHandle('pcm')
    for await (const name of pcm.keys()) await pcm.removeEntry(name)
  })
  await button(page, 'Export').click()
  await start(page).click()
  await expect(dialog(page).getByRole('alert')).toHaveText("Couldn't read a.wav, so nothing was exported.")
  expect(downloads).toBe(0)
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(dialog(page)).toBeHidden()
})

test('audio that was missing when the project opened is named', async ({ page }) => {
  await openWith(page, 'a.wav', 'b.wav')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.evaluate(async (path) => {
    const { getStudio } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')
    const id = (getStudio().getState().project.tracks[1]!.clips[0] as AudioClip).assetId
    const root = await navigator.storage.getDirectory()
    for (const folder of ['pcm', 'peaks']) await (await root.getDirectoryHandle(folder)).removeEntry(id)
  }, '/src/app/useStudio.ts')
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('b.wav')
  await button(page, 'Export').click()
  await expect(dialog(page).getByText("b.wav couldn't be loaded, so it will be silent in the file.")).toBeVisible()
  await start(page).click()
  await expect(dialog(page).getByRole('status')).toContainText('Exported.')
})

test('nothing to export, or a take in progress, disables Export', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  await expect(button(page, 'Export')).toBeDisabled()
  await openWith(page, 'a.wav')
  await button(page, 'Record').click()
  await expect(button(page, 'Export')).toBeDisabled()
  await expect(page.getByRole('status', { name: 'Recording status' })).toHaveText('Recording')
  await button(page, 'Record').click()
  await expect(button(page, 'Export')).toBeEnabled()
})

for (const bpm of [120, 97]) {
  test(`a drum on every beat is at the right samples in the file at ${bpm} BPM`, async ({ page }) => {
    const track = notesTrack(0, drums, 480, hits(RIM, [0, 1, 2, 3]))
    const errors = await page.evaluate(
      async ({ track, bpm }) => {
        const load = (path: string) => import(/* @vite-ignore */ path)
        const { renderMix } = (await load('/src/engine/render.ts')) as typeof import('../../src/engine/render')
        const { createProject } = (await load('/src/model/project.ts')) as typeof import('../../src/model/project')
        const options = { signal: new AbortController().signal, onProgress: () => {} }
        const [left] = await renderMix({ ...createProject(), bpm, tracks: [track] }, async () => [], options)
        const onset = (from: number) => {
          let at = Math.max(0, Math.round(from) - 50)
          while (Math.abs(left[at]!) < 0.1) at++
          return at
        }
        const first = onset(0)
        return Array.from({ length: 480 }, (_, beat) => onset((beat * 60 * 48_000) / bpm) - first - (beat * 60 * 48_000) / bpm)
      },
      { track, bpm },
    )
    expect(Math.max(...errors.map(Math.abs))).toBeLessThanOrEqual(1)
  })
}

test('drums, synth and audio in the file match playback', async ({ page }) => {
  const chord = [57, 60, 64].map((pitch) => ({ pitch, beat: 0.5, lengthBeats: 2 }))
  const song: Song = {
    sound: 'tones',
    clips: [[{ beat: 0, sec: 1.8 }]],
    instruments: [notesTrack(1, drums, 4, [...hits(0, [0, 2]), ...hits(1, [1, 3]), ...hits(4, [1.5])]), notesTrack(2, pad, 4, chord)],
    mixes: [{ volumeDb: -6 }, { volumeDb: -6, compressor: { on: true } }, { volumeDb: -6, pan: 0.4, reverb: 0.3 }],
    compare: true,
  }
  let result = await run(page, song)
  // The same allowance as above for a busy computer.
  for (let tries = 0; tries < 2 && 'skipped' in result && result.skipped; tries++) result = await run(page, song)
  if ('failed' in result) throw new Error(result.failed)
  expect(result.playedPeak).toBeGreaterThan(0.1)
  expect(result.differenceDb).toBeLessThan(-60)
})

test('the file runs on until the last note has faded', async ({ page }) => {
  const last = notesTrack(0, pad, 4, [{ pitch: 60, beat: 3, lengthBeats: 1 }])
  expect(await run(page, { sound: 'tones', clips: [], instruments: [last] })).toMatchObject({ sec: expect.closeTo(3, 2) })
})
