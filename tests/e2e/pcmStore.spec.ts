import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, test } from '@playwright/test'
import { chromiumOnly, debuggerFor } from './helpers'

const BLANK = '/tests/e2e/blank.html'
const STORE = '/src/storage/pcmStore.ts'
type StoreModule = typeof import('../../src/storage/pcmStore')

test('stereo samples come back exactly, from any position', async ({ page }) => {
  await page.goto(BLANK)
  const result = await page.evaluate(async (path) => {
    const store = ((await import(/* @vite-ignore */ path)) as StoreModule).createPcmStore()
    const samples = Float32Array.from({ length: 6000 }, (_, i) => (i % 2 ? -1 : 1) * Math.fround(i / 6000))
    const writer = await store.create('a', 2)
    await writer.append(samples.slice(0, 2500))
    await writer.append(samples.slice(2500))
    const frames = await writer.close()
    // Closing again changes nothing.
    if ((await Promise.race([writer.close(), new Promise((r) => setTimeout(r, 1000))])) !== frames) throw new Error('second close')
    const [left, right] = await store.read('a', 2, 1000, 500)
    let wrong = 0
    for (let i = 0; i < 500; i++) {
      if (left![i] !== samples[(1000 + i) * 2] || right![i] !== samples[(1000 + i) * 2 + 1]) wrong++
    }
    const tail = await store.read('a', 2, 2900, 500)
    const past = await store.read('a', 2, 9000, 10)
    return {
      frames,
      wrong,
      count: await store.frameCount('a', 2),
      missing: await store.frameCount('nope', 2),
      tail: tail.map((c) => c.length),
      past: past.map((c) => c.length),
    }
  }, STORE)
  expect(result).toEqual({ frames: 3000, wrong: 0, count: 3000, missing: null, tail: [100, 100], past: [0, 0] })
})

test('closing waits for everything sent through the port', async ({ page }) => {
  await page.goto(BLANK)
  const result = await page.evaluate(async (path) => {
    const store = ((await import(/* @vite-ignore */ path)) as StoreModule).createPcmStore()
    const writer = await store.create('a', 1)
    const port = writer.takePort()
    for (let i = 0; i < 200; i++) port.postMessage({ samples: new Float32Array(1000).fill(i) })
    const closing = writer.close()
    port.postMessage({ end: true })
    const frames = await closing
    const [samples] = await store.read('a', 1, 0, frames)
    return { frames, ordered: samples!.every((x, i) => x === Math.floor(i / 1000)) }
  }, STORE)
  expect(result).toEqual({ frames: 200_000, ordered: true })
})

test('keepOnly and remove delete audio and waveforms', async ({ page }) => {
  await page.goto(BLANK)
  const left = await page.evaluate(async (path) => {
    const store = ((await import(/* @vite-ignore */ path)) as StoreModule).createPcmStore()
    for (const id of ['a', 'b', 'c']) {
      const writer = await store.create(id, 1)
      await writer.append(new Float32Array(10))
      await writer.close()
      await store.savePeaks(id, new Float32Array([0.5]))
    }
    await store.keepOnly(new Set(['a', 'b']))
    await store.remove('b')
    await store.remove('never existed')
    return Promise.all(['a', 'b', 'c'].map(async (id) => [await store.frameCount(id, 1), (await store.loadPeaks(id))?.[0]]))
  }, STORE)
  expect(left).toEqual([
    [10, 0.5],
    [null, undefined],
    [null, undefined],
  ])
})

test('a full disk rejects, reports, and keeps what fitted', async ({ page }) => {
  await page.goto(BLANK)
  const cdp = await debuggerFor(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 4_000_000 })
  const result = await page.evaluate(async (path) => {
    const store = ((await import(/* @vite-ignore */ path)) as StoreModule).createPcmStore()
    const writer = await store.create('a', 1)
    let reported = 0
    writer.onError(() => reported++)
    let rejected = false
    for (let i = 0; i < 100 && !rejected; i++) {
      await writer.append(new Float32Array(48_000).fill(1)).catch(() => (rejected = true))
    }
    const frames = await writer.close()
    return { rejected, reported, frames, count: await store.frameCount('a', 1) }
  }, STORE)
  expect(result.rejected).toBe(true)
  expect(result.reported).toBe(1)
  expect(result.frames).toBeGreaterThan(48_000)
  expect(result.count).toBe(result.frames)
})

test('knows whether there is room, and leaves nothing behind', async ({ page }) => {
  await page.goto(BLANK)
  const cdp = await debuggerFor(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 4_000_000 })
  const result = await page.evaluate(async (path) => {
    const store = ((await import(/* @vite-ignore */ path)) as StoreModule).createPcmStore()
    const room = [await store.hasRoomFor(1_000_000), await store.hasRoomFor(50_000_000)]
    const pcm = await (await navigator.storage.getDirectory()).getDirectoryHandle('pcm', { create: true })
    let files = 0
    for await (const _ of pcm.keys()) files++
    return { room, files }
  }, STORE)
  expect(result).toEqual({ room: [true, false], files: 0 })
})

test('audio written before a crash survives', async ({ baseURL }) => {
  chromiumOnly()
  const profile = mkdtempSync(join(tmpdir(), 'takeshed-crash-'))
  try {
    let context = await chromium.launchPersistentContext(profile)
    let page = context.pages()[0]!
    await page.goto(baseURL + BLANK)
    const saved = await page.evaluate(async (path) => {
      const store = ((await import(/* @vite-ignore */ path)) as StoreModule).createPcmStore()
      const writer = await store.create('take', 1)
      // Real time, 100 ms at a time, for 1.5 s.
      for (let i = 0; i < 15; i++) {
        await writer.append(new Float32Array(4800).fill(0.25))
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      return writer.savedFrames
    }, STORE)
    expect(saved).toBeGreaterThan(48_000)
    execFileSync('pkill', ['-KILL', '-f', '--', `user-data-dir=${profile}`])
    await new Promise((resolve) => setTimeout(resolve, 500))

    context = await chromium.launchPersistentContext(profile)
    page = context.pages()[0]!
    await page.goto(baseURL + BLANK)
    const found = await page.evaluate(
      async (path) => ((await import(/* @vite-ignore */ path)) as StoreModule).createPcmStore().frameCount('take', 1),
      STORE,
    )
    await context.close()
    expect(found).toBeGreaterThanOrEqual(saved)
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})
