import type { Id } from '../model/project'
import type { PlannedClip } from './plan'

const CLICK_SEC = 0.03

/** Works on any context, so an offline export can share it. A clip with no buffer is skipped. */
export function scheduleClips(
  ctx: BaseAudioContext,
  out: AudioNode,
  planned: PlannedClip[],
  buffers: Map<Id, AudioBuffer>,
  startAt: number,
): AudioBufferSourceNode[] {
  return planned.flatMap((clip) => {
    const buffer = buffers.get(clip.assetId)
    if (!buffer) return []
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(out)
    source.start(startAt + clip.delaySec, clip.offsetSec, clip.durationSec)
    return [source]
  })
}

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
