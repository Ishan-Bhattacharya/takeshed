import { expect, test } from '@playwright/test'

test('a clip planned one second in starts on exactly that sample', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const path = '/src/engine/schedule.ts'
    const { scheduleClips } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/engine/schedule')
    const ctx = new OfflineAudioContext(1, 96000, 48000)
    const buffer = ctx.createBuffer(1, 4800, 48000)
    buffer.getChannelData(0).fill(1)
    const clip = { trackId: 't1', delaySec: 1, offsetSec: 0, durationSec: 0.05 }
    const sources = scheduleClips(
      ctx,
      ctx.destination,
      [
        { ...clip, assetId: 'a1' },
        { ...clip, assetId: 'missing' },
      ],
      new Map([['a1', buffer]]),
      0,
    )
    const samples = (await ctx.startRendering()).getChannelData(0)
    return {
      sources: sources.length,
      first: samples.findIndex((s) => s !== 0),
      last: samples.findLastIndex((s) => s !== 0),
    }
  })
  expect(result.sources).toBe(1)
  expect(result.first).toBe(48000)
  expect(Math.abs(result.last - 50399)).toBeLessThanOrEqual(1)
})

test('the metronome click is short and audible', async ({ page }) => {
  await page.goto('/')
  const { peak, tail } = await page.evaluate(async () => {
    const path = '/src/engine/schedule.ts'
    const { scheduleClick } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/engine/schedule')
    const ctx = new OfflineAudioContext(1, 48000, 48000)
    scheduleClick(ctx, ctx.destination, 0.5, true)
    const samples = (await ctx.startRendering()).getChannelData(0)
    const max = (from: number, to: number) => Math.max(...samples.slice(from, to).map(Math.abs))
    return { peak: max(24000, 25440), tail: max(25500, 48000) }
  })
  expect(peak).toBeGreaterThan(0.1)
  expect(tail).toBe(0)
})
