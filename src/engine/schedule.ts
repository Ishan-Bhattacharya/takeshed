const CLICK_SEC = 0.03

export function scheduleClick(ctx: BaseAudioContext, out: AudioNode, at: number, accent: boolean): void {
  const osc = ctx.createOscillator()
  const envelope = ctx.createGain()
  osc.frequency.value = accent ? 1600 : 1000
  envelope.gain.setValueAtTime(accent ? 0.5 : 0.3, at)
  envelope.gain.exponentialRampToValueAtTime(0.001, at + CLICK_SEC)
  osc.connect(envelope).connect(out)
  osc.start(at)
  osc.stop(at + CLICK_SEC)
}
