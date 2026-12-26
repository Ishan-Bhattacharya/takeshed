import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { button, fakeMicrophone, storedFiles } from './helpers'

test.use({ launchOptions: fakeMicrophone() })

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

test('a crash mid-take is recovered on the next open, once', async ({ playwright, baseURL }) => {
  const profile = mkdtempSync(join(tmpdir(), 'tapeyard-take-'))
  const launch = async () => {
    const context = await playwright.chromium.launchPersistentContext(profile, fakeMicrophone())
    const page = context.pages()[0]!
    await page.goto(baseURL!)
    await expect(button(page, 'Play')).toBeVisible()
    return { context, page }
  }
  try {
    const first = await launch()
    void recordFor(first.page, 60_000).catch(() => {})
    // Two seconds of count-in, then three of performance.
    await first.page.waitForTimeout(5500)
    execFileSync('pkill', ['-KILL', '-f', '--', `user-data-dir=${profile}`])
    await new Promise((resolve) => setTimeout(resolve, 500))

    const { context, page } = await launch()
    await expect(page.getByRole('alert')).toContainText('Recovered Recording 1')
    await expect(button(page, 'Remove Recording 1')).toBeVisible()
    const clip = await page.evaluate(
      async (path) =>
        ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState().project.tracks[0]!.clips[0]!,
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

test('recorded clicks land on the beat', async ({ page }) => {
  await loopBack(page, 0.05)
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  expect(await calibrate(page)).toEqual({ ok: true, delaySec: expect.closeTo(0.05, 3) })
  await button(page, 'Metronome').click()
  await recordFor(page, 3200)
  const errorsMs = await page.evaluate(
    async (paths) => {
      const studio = ((await import(/* @vite-ignore */ paths.studio)) as StudioModule).getStudio()
      const { createPcmStore } = (await import(/* @vite-ignore */ paths.store)) as typeof import('../../src/storage/pcmStore')
      const clip = studio.getState().project.tracks[0]!.clips[0]!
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
