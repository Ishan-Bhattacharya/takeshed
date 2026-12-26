export const CLICK_SEC = 0.03
/** Of a click that is not the first in its bar. */
export const CLICK_FREQUENCY = 1000
const CLICK_LEVEL = 0.3
const CLICK_END_LEVEL = 0.001
export const CLICK_DECAY_PER_SEC = Math.log(CLICK_LEVEL / CLICK_END_LEVEL) / CLICK_SEC

export function scheduleClick(ctx: BaseAudioContext, out: AudioNode, at: number, accent: boolean): void {
  const osc = ctx.createOscillator()
  const envelope = ctx.createGain()
  osc.frequency.value = accent ? 1600 : CLICK_FREQUENCY
  envelope.gain.setValueAtTime(accent ? 0.5 : CLICK_LEVEL, at)
  envelope.gain.exponentialRampToValueAtTime(CLICK_END_LEVEL, at + CLICK_SEC)
  osc.connect(envelope).connect(out)
  osc.start(at)
  osc.stop(at + CLICK_SEC)
}
