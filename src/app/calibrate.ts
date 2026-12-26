import { findDelaySec } from '../engine/latency'
import type { Microphone } from '../engine/microphone'
import { scheduleClick } from '../engine/schedule'
import { FIRST_SOUND_WAIT_MS, withTimeout } from './recording'
import { SAMPLE_RATE, type PcmStore } from '../storage/pcmStore'

const CLICKS = 8
const SPACING_SEC = 0.5
const LEAD_SEC = 0.3

/** Plays clicks, listens for them, and returns how late they arrive. Null if they could not be heard clearly. */
export async function measureDelay(ctx: AudioContext, microphone: Microphone, store: PcmStore): Promise<number | null> {
  const id = crypto.randomUUID()
  try {
    const writer = await store.create(id, 1)
    const firstFrame = await withTimeout(microphone.record(writer.takePort()), FIRST_SOUND_WAIT_MS)
    const startAt = ctx.currentTime + LEAD_SEC
    const times = Array.from({ length: CLICKS }, (_, i) => startAt + i * SPACING_SEC)
    for (const time of times) scheduleClick(ctx, ctx.destination, time, false)
    await new Promise((resolve) => setTimeout(resolve, (LEAD_SEC + CLICKS * SPACING_SEC + 0.1) * 1000))
    await microphone.stop()
    const frames = await writer.close()
    const [samples] = await store.read(id, 1, 0, frames)
    return findDelaySec(
      samples!,
      SAMPLE_RATE,
      times.map((time) => time - firstFrame / SAMPLE_RATE),
    )
  } finally {
    await microphone.stop()
    await store.remove(id).catch(() => {})
  }
}
