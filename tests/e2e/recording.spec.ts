import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { AudioClip } from '../../src/model/project'
import { addTrack, beats, button, chromiumOnly, clipOptions, debuggerFor, fakeMicrophone, importFiles, storedFiles, withMicrophone } from './helpers'

test.use(withMicrophone)

type StudioModule = typeof import('../../src/app/useStudio')
const STUDIO = '/src/app/useStudio.ts'

/** Records through the app itself for the given time after the count-in. */
const recordFor = (page: Page, ms: number) =>
  page.evaluate(
    async ({ path, ms }) => {
      const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
      const until = (state: string) =>
        new Promise<void>((resolve) => {
          const check = () => studio.getState().recording === state && resolve()
          studio.subscribe(check)
          check()
        })
      const done = studio.toggleRecord()
      await until('recording')
      await new Promise((resolve) => setTimeout(resolve, ms))
      await studio.toggleRecord()
      await done
    },
    { path: STUDIO, ms },
  )

/**
 * Feeds everything sent to the speakers back as the microphone, late by exactly the given time.
 * It skips the browser's media streams, whose own delay varies by about 10 ms each time one is opened.
 */
const loopBack = (page: Page, delaySec: number) =>
  page.addInitScript((delaySec) => {
    const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown
    const loops = new WeakMap<BaseAudioContext, AudioNode>()
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options)
        const delay = this.createDelay(1)
        delay.delayTime.value = delaySec
        // A microphone always gives something, if only noise far below hearing. Firefox passes on nothing at all otherwise.
        const noise = this.createConstantSource()
        noise.offset.value = 1e-9
        connect.call(noise, delay)
        noise.start()
        loops.set(this, delay)
      }
      override createMediaStreamSource() {
        const microphone = this.createGain()
        connect.call(loops.get(this)!, microphone)
        return microphone as unknown as MediaStreamAudioSourceNode
      }
    }
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      const loop = loops.get(this.context)
      if (loop && args[0] === this.context.destination) connect.call(this, loop)
      return connect.apply(this, args)
    } as typeof AudioNode.prototype.connect
  }, delaySec)

const calibrate = (page: Page) =>
  page.evaluate(
    async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().calibrate(),
    STUDIO,
  )

for (const frozen of [false, true]) test(`a crash mid-take${frozen ? ' with the page frozen since the count-in' : ''} is recovered on the next open, once`, async ({ playwright, baseURL }) => {
  chromiumOnly()
  const profile = mkdtempSync(join(tmpdir(), 'takeshed-take-'))
  const launch = async () => {
    const context = await playwright.chromium.launchPersistentContext(profile, fakeMicrophone())
    const page = context.pages()[0]!
    await page.goto(baseURL!)
    await expect(button(page, 'Play')).toBeVisible()
    return { context, page }
  }
  try {
    const first = await launch()
    if (frozen) {
      void first.page
        .evaluate(async (path) => {
          const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
          studio.subscribe(() => {
            if (studio.getState().recording !== 'counting') return
            // Long enough for the note to be written, but well within the count-in.
            setTimeout(() => {
              for (const end = performance.now() + 20_000; performance.now() < end; );
            }, 300)
          })
          await studio.toggleRecord()
        }, STUDIO)
        .catch(() => {})
    } else {
      void recordFor(first.page, 60_000).catch(() => {})
    }
    // Up to a second and a half to start, two of count-in, then three of performance.
    await first.page.waitForTimeout(6500)
    execFileSync('pkill', ['-KILL', '-f', '--', `user-data-dir=${profile}`])
    await new Promise((resolve) => setTimeout(resolve, 500))

    const { context, page } = await launch()
    await expect(page.getByRole('alert')).toContainText('Recovered Recording 1')
    await expect(button(page, 'Remove Recording 1')).toBeVisible()
    const clip = await page.evaluate(
      async (path) =>
        ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState().project.tracks[0]!.clips[0] as AudioClip,
      STUDIO,
    )
    expect(clip.offsetSec).toBeGreaterThan(1.9)
    expect(clip.durationSec).toBeGreaterThan(1.8)
    await page.reload()
    await expect(button(page, 'Remove Recording 1')).toHaveCount(1)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await context.close()
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})

for (const music of ['the metronome', 'two tracks, one with a compressor', 'drums']) test(`a take played along to ${music} lands on the beat`, async ({ page }) => {
  await loopBack(page, 0.05)
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  expect(await calibrate(page)).toEqual({ ok: true, delaySec: expect.closeTo(0.05, 3) })
  if (music === 'the metronome') {
    await button(page, 'Metronome').click()
  } else if (music === 'drums') {
    await page.evaluate(async (path) => {
      const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
      const RIM = 7
      const notes = [0, 1, 2, 3].map((beat) => ({ id: String(beat), pitch: RIM, beat, lengthBeats: 0.25, velocity: 1 }))
      const clip = { id: 'c', startBeat: 0, lengthBeats: 16, offsetBeats: 0, pattern: { bars: 1 as const, notes } }
      const mix = { volumeDb: 0, pan: 0, muted: false, soloed: false, eq: { lowDb: 0, midDb: 0, midHz: 1000, highDb: 0 }, compressor: { on: false, thresholdDb: -24, ratio: 4 }, echo: { on: false, beats: 0.5 as const, feedback: 0.35, level: 0.3 }, reverb: 0 }
      studio.dispatch({ type: 'addEmptyTrack', track: { id: 'd', name: 'Drums', color: '#c8553d', mix, instrument: { type: 'drums', kit: 'dry' }, clips: [clip] } })
    }, STUDIO)
  } else {
    await importFiles(page, [beats('beats.wav', 4), beats('more.wav', 4)])
    await expect(clipOptions(page)).toHaveCount(2)
    await page.evaluate(async (path) => {
      const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
      const [track] = studio.getState().project.tracks
      studio.dispatch({ type: 'setTrackMix', trackId: track!.id, change: { compressor: { on: true } } })
    }, STUDIO)
  }
  await recordFor(page, 3200)
  const errorsMs = await page.evaluate(
    async (paths) => {
      const studio = ((await import(/* @vite-ignore */ paths.studio)) as StudioModule).getStudio()
      const { createPcmStore } = (await import(/* @vite-ignore */ paths.store)) as typeof import('../../src/storage/pcmStore')
      const clip = studio.getState().project.tracks.at(-1)!.clips[0] as AudioClip
      const [samples] = await createPcmStore().read(clip.assetId, 1, 0, 1e9)
      const errors: number[] = []
      for (let beat = 0; beat * 0.5 + 0.2 < clip.durationSec; beat++) {
        const at = Math.round((clip.offsetSec + beat * 0.5) * 48_000)
        // The first clear sound within 100 ms either side of the beat.
        let onset = -4800
        while (onset < 4800 && Math.abs(samples![at + onset] ?? 0) < 0.05) onset++
        errors.push((onset / 48_000) * 1000)
      }
      return errors
    },
    { studio: STUDIO, store: '/src/storage/pcmStore.ts' },
  )
  expect(errorsMs.length).toBeGreaterThanOrEqual(6)
  for (const error of errorsMs) expect(Math.abs(error)).toBeLessThan(1)
})

test('calibrating measures an added delay, and remembers it for that microphone', async ({ page, context }) => {
  const other = await context.newPage()
  await loopBack(page, 0)
  await loopBack(other, 0.05)
  const measured: number[] = []
  for (const each of [page, other]) {
    await each.goto('/')
    await expect(button(each, 'Play')).toBeVisible()
    const result = await calibrate(each)
    if (!result.ok) throw new Error('not measured')
    measured.push(result.delaySec)
    if (each === page) await page.goto('about:blank')
  }
  expect(measured[0]).toBeCloseTo(0, 3)
  expect(measured[1]).toBeCloseTo(0.05, 3)
  expect(await other.evaluate(() => Object.values(JSON.parse(localStorage.getItem('tapeyard-settings')!).latencySec))).toEqual([
    measured[1],
  ])
  expect(await storedFiles(other)).toEqual({})
})

const record = (page: Page) => page.getByRole('button', { name: 'Record', exact: true })
const status = (page: Page) => page.getByRole('status', { name: 'Recording status' })
const takes = (page: Page) =>
  page.evaluate(
    async (path) =>
      ((await import(/* @vite-ignore */ path)) as StudioModule)
        .getStudio()
        .getState()
        .project.tracks.map((track) => ({ name: track.name, seconds: (track.clips as AudioClip[]).map((clip) => clip.durationSec) })),
    STUDIO,
  )

test('record, stop, play, reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(/headphones/i)).toBeVisible()
  await record(page).click()
  await expect(status(page)).toHaveText(/^[1-4]$/)
  await expect(status(page)).toHaveText(/^Recording/)
  await page.waitForTimeout(1000)
  await button(page, 'Stop').click()
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText(/headphones/i)).toHaveCount(0)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await button(page, 'Back to start').click()
  await button(page, 'Play').click()
  await expect(page.getByRole('timer', { name: 'Position' })).not.toHaveText(/^1\.1\b/)
  await page.reload()
  await expect(button(page, 'Remove Recording 1')).toBeVisible()
  const [take] = await takes(page)
  expect(take!.seconds).toHaveLength(1)
  expect(take!.seconds[0]).toBeGreaterThan(0.8)
})

test('the output delay is used, except in Firefox, where asking for it can freeze the page', async ({ page, browserName }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { asked: number }
    w.asked = 0
    Object.defineProperty(AudioContext.prototype, 'outputLatency', { get: () => ((w.asked += 1), 0.05) })
  })
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  await recordFor(page, 300)
  await expect(clipOptions(page)).toHaveCount(1)
  const asked = await page.evaluate(() => (window as unknown as { asked: number }).asked)
  if (browserName === 'firefox') expect(asked).toBe(0)
  else expect(asked).toBeGreaterThan(0)
})

test('arming one track disarms the other, and takes go to the armed one', async ({ page }) => {
  await page.goto('/')
  await addTrack(page)
  await addTrack(page)
  await button(page, 'Arm Track 1').click()
  await button(page, 'Arm Track 2').click()
  await expect(button(page, 'Arm Track 1')).toHaveAttribute('aria-pressed', 'false')
  await expect(button(page, 'Arm Track 2')).toHaveAttribute('aria-pressed', 'true')
  await recordFor(page, 500)
  expect((await takes(page)).map((track) => [track.name, track.seconds.length])).toEqual([
    ['Track 1', 0],
    ['Track 2', 1],
  ])
})

test('R starts and stops recording, except while typing', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Project name').press('r')
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false')
  await page.getByLabel('Project name').blur()
  await page.keyboard.press('r')
  await expect(status(page)).toHaveText(/^Recording/)
  // Anything under 0.1 s is treated as a slip and dropped.
  await page.waitForTimeout(500)
  await page.keyboard.press('r')
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(button(page, 'Remove Recording 1')).toBeVisible()
})

test('controls that would disturb a take are disabled, and leaving warns', async ({ page }) => {
  await page.goto('/')
  await addTrack(page)
  await record(page).click()
  await expect(status(page)).toHaveText(/^Recording/)
  for (const name of ['Back to start', 'Import audio', 'Add track', 'Arm Track 1', 'Remove Track 1', 'Input settings']) {
    await expect(button(page, name)).toBeDisabled()
  }
  await expect(page.getByLabel('Tempo')).toBeDisabled()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  const dialog = page.waitForEvent('dialog')
  void page.close({ runBeforeUnload: true })
  expect((await dialog).type()).toBe('beforeunload')
  await (await dialog).dismiss()
})

test('input settings check the level and the timing, and let the microphone go', async ({ page }) => {
  await loopBack(page, 0.05)
  await page.goto('/')
  await button(page, 'Input settings').click()
  await expect(page.getByLabel('Microphone')).toBeVisible()
  await button(page, 'Check timing').click()
  await expect(page.getByText(/Measured 50 ms/)).toBeVisible({ timeout: 10_000 })
  const delay = page.getByLabel('Delay in milliseconds')
  await expect(delay).toHaveValue('50')
  await delay.fill('62')
  await delay.press('Enter')
  await page.reload()
  await button(page, 'Input settings').click()
  await expect(delay).toHaveValue('62')
  await button(page, 'Use browser estimate').click()
  await expect(delay).toHaveValue('')
})

test('the level meter moves only while the microphone is open', async ({ page }) => {
  await page.goto('/')
  const level = page.getByRole('meter', { name: 'Input level' })
  const value = async () => Number(await level.getAttribute('aria-valuenow'))
  await button(page, 'Input settings').click()
  await expect.poll(value).toBeGreaterThan(5)
  await button(page, 'Input settings').click()
  await expect.poll(value).toBe(0)
})

test('the level meter is empty once a take ends', async ({ page }) => {
  // A steady tone, so that the last level heard is never silence.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const tone = ctx.createOscillator()
      const out = ctx.createMediaStreamDestination()
      tone.connect(out)
      tone.start()
      return out.stream
    }
  })
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  await recordFor(page, 500)
  await expect(page.getByRole('meter', { name: 'Input level' })).toHaveAttribute('aria-valuenow', '0', { timeout: 3000 })
})

test('low storage is mentioned before recording', async ({ page }) => {
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  const cdp = await debuggerFor(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 30_000_000 })
  await record(page).click()
  await expect(page.getByRole('alert')).toContainText('less than 10 minutes')
  await expect(status(page)).toHaveText(/^Recording/)
})

test('says when the chosen microphone is missing, and names the one in use', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('tapeyard-settings', JSON.stringify({ inputId: 'unplugged-interface', latencySec: {} })),
  )
  await page.goto('/')
  await record(page).click()
  await expect(page.getByRole('alert')).toContainText("Your chosen microphone isn't connected")
  await expect(page.locator('.strip')).toContainText(/Fake|Default Audio Device/)
})

test('a take removed after a failed save does not come back', async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'projects' && (window as unknown as { failSaves?: boolean }).failSaves) throw new Error('no')
      return put.apply(this, args)
    }
  })
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  await page.evaluate(() => ((window as unknown as { failSaves: boolean }).failSaves = true))
  await recordFor(page, 500)
  await expect(page.getByText('Not saved', { exact: true })).toBeVisible()
  await page.evaluate(() => ((window as unknown as { failSaves: boolean }).failSaves = false))
  await button(page, 'Remove Recording 1').click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(record(page)).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(button(page, 'Remove Recording 1')).toHaveCount(0)
})

test('choosing a microphone while closing the settings does not leave it on', async ({ page }) => {
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  const states = await page.evaluate(async (path) => {
    const tracks: MediaStreamTrack[] = []
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (request) => {
      const stream = await open(request)
      tracks.push(...stream.getTracks())
      return stream
    }
    const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
    await studio.openPreview()
    const choosing = studio.chooseInput(null)
    await Promise.all([choosing, studio.closePreview()])
    await new Promise((resolve) => setTimeout(resolve, 300))
    return tracks.map((track) => track.readyState)
  }, STUDIO)
  expect(states.length).toBeGreaterThan(0)
  expect(new Set(states)).toEqual(new Set(['ended']))
})

const studioStep = (page: Page, name: 'undo' | 'redo') =>
  page.evaluate(
    async ([path, step]) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()[step](),
    [STUDIO, name] as const,
  )
const undoState = (page: Page) =>
  page.evaluate(async (path) => {
    const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
    const { canUndo, project } = studio.getState()
    const clips = project.tracks.flatMap((track) => track.clips as AudioClip[])
    return { canUndo, tracks: project.tracks.length, clips: clips.length, waves: clips.filter((c) => studio.peaks.has(c.assetId)).length }
  }, STUDIO)

test('a take and its new track are one undo step', async ({ page }) => {
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  await recordFor(page, 500)
  await expect(button(page, 'Remove Recording 1')).toBeVisible()
  await studioStep(page, 'undo')
  expect(await undoState(page)).toEqual({ canUndo: false, tracks: 0, clips: 0, waves: 0 })
  await studioStep(page, 'redo')
  expect(await undoState(page)).toEqual({ canUndo: true, tracks: 1, clips: 1, waves: 1 })
})

test('undo does nothing during a take, and a cancelled take is not a step', async ({ page }) => {
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  await addTrack(page)
  await record(page).click()
  await expect(status(page)).toHaveText(/^[1-4]$/)
  await studioStep(page, 'undo')
  expect(await undoState(page)).toMatchObject({ canUndo: false, tracks: 2 })
  await record(page).click()
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(button(page, 'Remove Recording 1')).toHaveCount(0)
  await studioStep(page, 'undo')
  expect(await undoState(page)).toMatchObject({ canUndo: false, tracks: 0 })
})

test('starting a take cancels a drag', async ({ page }) => {
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  await recordFor(page, 1000)
  const clip = clipOptions(page)
  const box = (await clip.boundingBox())!
  const name = await clip.getAttribute('aria-label')
  await page.mouse.move(box.x + 20, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + 220, box.y + 20, { steps: 4 })
  await expect(clip).not.toHaveAttribute('aria-label', name!)
  await page.keyboard.press('r')
  await expect(status(page)).toHaveText(/^[1-4]$/)
  await expect(clip).toHaveAttribute('aria-label', name!)
  await page.mouse.up()
  await page.keyboard.press('r')
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(clip).toHaveAttribute('aria-label', name!)
})

test('editing is unavailable during a take', async ({ page }) => {
  await page.goto('/')
  await expect(record(page)).toBeVisible()
  await recordFor(page, 1000)
  await clipOptions(page).click()
  await expect(button(page, 'Delete')).toBeEnabled()
  await record(page).click()
  await expect(status(page)).toHaveText(/^Recording/)
  for (const name of ['Undo', 'Redo', 'Split', 'Duplicate', 'Delete']) await expect(button(page, name)).toBeDisabled()
  await expect(page.getByLabel('Snap')).toBeDisabled()
  await clipOptions(page).first().focus()
  await page.keyboard.press('Delete')
  await page.keyboard.press('ArrowRight')
  expect(await undoState(page)).toMatchObject({ clips: 1 })
})

test('a mix change during a cancelled take is one step, and other edits stay blocked', async ({ page }) => {
  await page.goto('/')
  await addTrack(page)
  await button(page, 'Arm Track 1').click()
  await record(page).click()
  await expect(status(page)).toHaveText(/^[1-4]$/)
  const read = () =>
    page.evaluate(async () => {
      const path = '/src/app/useStudio.ts'
      const studio = ((await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')).getStudio()
      return studio.getState().project.tracks.map((track) => track.mix.volumeDb)
    })
  const run = (what: 'change' | 'undo') =>
    page.evaluate(async (action) => {
      const path = '/src/app/useStudio.ts'
      const studio = ((await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')).getStudio()
      if (action === 'undo') return studio.undo()
      const trackId = studio.getState().project.tracks[0]!.id
      studio.dispatch({ type: 'setTrackMix', trackId, change: { volumeDb: -9 } })
      studio.dispatch({ type: 'removeTrack', trackId })
    }, what)
  await run('change')
  expect(await read()).toEqual([-9])
  await record(page).click()
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false')
  expect(await read()).toEqual([-9])
  await run('undo')
  expect(await read()).toEqual([0])
  await run('undo')
  expect(await read()).toEqual([])
})

test('volume can be changed during a take, and undoing the take keeps it', async ({ page }) => {
  await page.goto('/')
  await addTrack(page)
  const mix = (volumeDb?: number) =>
    page.evaluate(
      async ({ path, volumeDb }) => {
        const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
        const { id } = studio.getState().project.tracks[0]!
        if (volumeDb !== undefined) studio.dispatch({ type: 'setTrackMix', trackId: id, change: { volumeDb } })
        return studio.getState().project.tracks.map((track) => track.mix.volumeDb)
      },
      { path: STUDIO, volumeDb },
    )
  const done = recordFor(page, 1000)
  await expect(status(page)).toHaveText(/^Recording/)
  expect(await mix(-12)).toEqual([-12, 0])
  await done
  await expect(clipOptions(page)).toHaveCount(1)
  await studioStep(page, 'undo')
  expect(await mix()).toEqual([-12])
  await studioStep(page, 'undo')
  expect(await mix()).toEqual([0])
})
