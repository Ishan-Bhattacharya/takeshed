/** Where browsers differ in ways that can be heard, measured once when the page opens. */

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
