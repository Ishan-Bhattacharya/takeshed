import { expect, test, type Page } from '@playwright/test'
import { BLANK, chromiumOnly, fakeMicrophone, withMicrophone } from './helpers'

test.use(withMicrophone)

/** Records on a page without the studio, then compares what was stored with the audio clock. */
const record = (page: Page, options: { ms: number; blockMs?: number }) =>
  page.evaluate(async ({ ms, blockMs }) => {
    const at = (path: string) => import(/* @vite-ignore */ path)
    const { openMicrophone } = (await at('/src/engine/microphone.ts')) as typeof import('../../src/engine/microphone')
    const { createPcmStore } = (await at('/src/storage/pcmStore.ts')) as typeof import('../../src/storage/pcmStore')
    const ctx = new AudioContext({ sampleRate: 48_000 })
    const store = createPcmStore()
    const writer = await store.create('take', 1)
    const microphone = await openMicrophone(ctx)
    let peaks = 0
    let loudest = 0
    microphone.onLevel((levels) => {
      peaks += levels.length
      loudest = Math.max(loudest, ...levels)
    })
    const first = await microphone.record(writer.takePort())
    if (blockMs) for (const end = performance.now() + blockMs; performance.now() < end; );
    await new Promise((resolve) => setTimeout(resolve, ms))
    const { endFrame, skippedFrames } = await microphone.stop()
    const frames = await writer.close()
    return {
      missing: endFrame - first - frames,
      skippedFrames,
      seconds: frames / 48_000,
      peaksPerSec: peaks / (frames / 48_000),
      loudest,
      trackState: microphone.track.readyState,
      label: microphone.label,
    }
  }, options)

test('captures without gaps, reports levels, and releases the microphone', async ({ page }) => {
  await page.goto(BLANK)
  const take = await record(page, { ms: 2500 })
  expect(take).toMatchObject({ missing: 0, skippedFrames: 0 })
  expect(take.seconds).toBeGreaterThan(2.4)
  expect(take.loudest).toBeGreaterThan(0.05)
  expect(take.peaksPerSec).toBeGreaterThan(180)
  expect(take.trackState).toBe('ended')
  expect(take.label).not.toBe('')
})

test('keeps recording while the page is busy', async ({ page }) => {
  await page.goto(BLANK)
  const take = await record(page, { ms: 500, blockMs: 1000 })
  expect(take).toMatchObject({ missing: 0, skippedFrames: 0 })
  expect(take.seconds).toBeGreaterThan(1.4)
})

test('uses the default microphone if the chosen one is gone, and says when it is unplugged', async ({ page }) => {
  await page.goto(BLANK)
  const result = await page.evaluate(async () => {
    const path = '/src/engine/microphone.ts'
    const { listInputs, openMicrophone } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/engine/microphone')
    const microphone = await openMicrophone(new AudioContext({ sampleRate: 48_000 }), 'no-such-device')
    let ended = 0
    microphone.onEnded(() => ended++)
    microphone.track.dispatchEvent(new Event('ended'))
    const inputs = await listInputs()
    const settings = microphone.track.getSettings()
    await microphone.stop()
    return { ended, inputs, settings }
  })
  expect(result.ended).toBe(1)
  expect(result.inputs.length).toBeGreaterThan(0)
  expect(result.inputs.every((input) => input.deviceId && input.label)).toBe(true)
  expect(result.settings).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false })
})

test('stopping works even if audio is suspended', async ({ page }) => {
  await page.goto(BLANK)
  const frames = await page.evaluate(async () => {
    const at = (path: string) => import(/* @vite-ignore */ path)
    const { openMicrophone } = (await at('/src/engine/microphone.ts')) as typeof import('../../src/engine/microphone')
    const { createPcmStore } = (await at('/src/storage/pcmStore.ts')) as typeof import('../../src/storage/pcmStore')
    const ctx = new AudioContext({ sampleRate: 48_000 })
    const writer = await createPcmStore().create('take', 1)
    const microphone = await openMicrophone(ctx)
    await microphone.record(writer.takePort())
    await new Promise((resolve) => setTimeout(resolve, 600))
    await ctx.suspend()
    await microphone.stop()
    return writer.close()
  })
  expect(frames).toBeGreaterThan(20_000)
})

test('a failure after permission is given still releases the microphone', async ({ page }) => {
  await page.goto(BLANK)
  const state = await page.evaluate(async () => {
    const path = '/src/engine/microphone.ts'
    const { openMicrophone } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/engine/microphone')
    const ctx = new AudioContext({ sampleRate: 48_000 })
    let track!: MediaStreamTrack
    ctx.createMediaStreamSource = (stream) => {
      track = stream.getAudioTracks()[0]!
      throw new DOMException('Different sample rates', 'NotSupportedError')
    }
    const reason = await openMicrophone(ctx).then(
      () => 'opened',
      (error) => error.reason,
    )
    return [reason, track.readyState]
  })
  expect(state).toEqual(['unknown', 'ended'])
})

test('refused permission is reported as such', async ({ playwright, baseURL }) => {
  chromiumOnly()
  const browser = await playwright.chromium.launch(fakeMicrophone('deny'))
  const page = await browser.newPage()
  await page.goto(baseURL + BLANK)
  const reason = await page.evaluate(async () => {
    const path = '/src/engine/microphone.ts'
    const { openMicrophone } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/engine/microphone')
    return openMicrophone(new AudioContext()).then(
      () => 'opened',
      (error) => error.reason,
    )
  })
  await browser.close()
  expect(reason).toBe('denied')
})
