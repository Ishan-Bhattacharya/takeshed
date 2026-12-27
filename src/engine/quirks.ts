/** Where browsers differ in ways that can be heard. Measured once when the page opens, where that is possible. */

const RATE = 48_000
const DELAY_FRAMES = 1024

/** Chromium adds a block of 128 to every trip round a feedback loop. Firefox does not. */
async function measureLoopExtra(): Promise<number> {
  const ctx = new OfflineAudioContext(1, DELAY_FRAMES * 3, RATE)
  const click = clickIn(ctx)
  const loop = new DelayNode(ctx, { delayTime: DELAY_FRAMES / RATE, maxDelayTime: 1 })
  click.connect(loop)
  loop.connect(new GainNode(ctx, { gain: 0.5 })).connect(loop)
  loop.connect(ctx.destination)
  const samples = (await ctx.startRendering()).getChannelData(0)
  const second = samples.findIndex((sample, i) => i > DELAY_FRAMES + 1 && sample > 0.25)
  return second - DELAY_FRAMES * 2
}

/** Firefox stops a compressor as soon as its input stops, and loses the last sound still inside it. */
async function measureCompressorCut(): Promise<boolean> {
  const ctx = new OfflineAudioContext(1, DELAY_FRAMES * 2, RATE)
  const click = clickIn(ctx)
  click.connect(new DynamicsCompressorNode(ctx, { threshold: 0, ratio: 1 })).connect(ctx.destination)
  const samples = (await ctx.startRendering()).getChannelData(0)
  return !samples.some((sample) => Math.abs(sample) > 0.01)
}

function clickIn(ctx: OfflineAudioContext): AudioBufferSourceNode {
  const buffer = ctx.createBuffer(1, 1, RATE)
  buffer.getChannelData(0)[0] = 1
  const click = new AudioBufferSourceNode(ctx, { buffer })
  click.start()
  return click
}

const isBrowser = 'OfflineAudioContext' in globalThis
const [loopExtra, compressorCut] = isBrowser
  ? await Promise.all([measureLoopExtra().catch(() => 128), measureCompressorCut().catch(() => false)])
  : [128, false]

export const LOOP_EXTRA_FRAMES = loopExtra
export const CUTS_COMPRESSOR_TAIL = compressorCut

/** What Firefox reported in tests, give or take 6 ms. */
const FIREFOX_OUTPUT_LATENCY_SEC = 0.04
// The one thing here that can't be measured, because measuring it is what does the harm.
const isFirefox = isBrowser && navigator.userAgent.includes('Firefox/')

/**
 * How long sound takes from the browser to the speakers. About one time in eighty, asking Firefox never returns, which
 * freezes the page and loses the take being made. Check timing measures the real delay.
 */
export const outputLatencySec = (ctx: AudioContext): number =>
  // Not every browser reports it.
  isFirefox ? FIREFOX_OUTPUT_LATENCY_SEC : ctx.outputLatency || 0

/**
 * Does some work, and gives the audio clock's time after it. Firefox's own clock stands still until the page is idle, so
 * a sound started by it would be late by as long as the work took. Like the clock, this gives only whole blocks: a
 * compressor sounds slightly different when a sound starts in the middle of one.
 */
export function timeAfter(ctx: BaseAudioContext, work: () => void): number {
  const audioSec = ctx.currentTime
  const pageMs = performance.now()
  work()
  const blockSec = 128 / ctx.sampleRate
  const workedSec = Math.ceil((performance.now() - pageMs) / 1000 / blockSec) * blockSec
  return Math.max(ctx.currentTime, audioSec + workedSec)
}
