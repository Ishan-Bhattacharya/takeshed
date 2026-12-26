import { expect, test } from '@playwright/test'

test('audio played in blocks matches the original, sample for sample', async ({ page }) => {
  await page.goto('/tests/e2e/blank.html')
  const result = await page.evaluate(async () => {
    const path = '/src/engine/streamPlayer.ts'
    const { StreamPlayer } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/engine/streamPlayer')
    const rate = 48_000
    const source = Float32Array.from({ length: rate * 5 }, (_, i) => Math.sin(i * 0.05) * 0.5)
    const ctx = new OfflineAudioContext(1, rate * 6, rate)
    const player = new StreamPlayer(
      ctx,
      ctx.destination,
      async (_id, from, frames) => [source.slice(from, from + frames)],
      () => {},
    )
    await player.prepare([{ trackId: 't', assetId: 'a', delaySec: 0.3, offsetSec: 0.2, durationSec: 4.8 }])
    // Deliberately not a whole number of samples.
    player.start(0.0123456)
    await player.pump()
    const out = (await ctx.startRendering()).getChannelData(0)
    const first = Math.round(0.0123456 * rate) + 0.3 * rate
    let worst = 0
    for (let i = 0; i < 4.8 * rate; i++) worst = Math.max(worst, Math.abs(out[first + i]! - source[0.2 * rate + i]!))
    return { worst, before: out[first - 1], after: out[first + 4.8 * rate] }
  })
  // Timing is stored as a fraction of a second, so allow rounding far below what 24-bit audio can hold.
  expect(result.worst).toBeLessThan(1e-8)
  expect(result).toMatchObject({ before: 0, after: 0 })
})

test('the metronome click is short and audible', async ({ page }) => {
  await page.goto('/tests/e2e/blank.html')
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
