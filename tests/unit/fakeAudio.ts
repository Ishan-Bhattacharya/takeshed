import { vi } from 'vitest'

export interface FakeSource {
  startedAt: number
  offset: number
  duration: number
  first: number
  stopped: boolean
  start(at: number, offset?: number): void
  stop: ReturnType<typeof vi.fn>
}

/** Just enough of an AudioContext, with a clock the test controls. */
export class FakeContext {
  currentTime = 0
  sampleRate = 48_000
  state = 'suspended'
  destination = {}
  sources: FakeSource[] = []
  clickTimes: number[] = []
  resume = vi.fn(async () => {
    this.state = 'running'
  })

  private node<T extends object>(extra: T) {
    return { connect: vi.fn((next: unknown) => next), disconnect: vi.fn(), ...extra }
  }
  createGain() {
    return this.node({ gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } })
  }
  createBuffer(_channels: number, length: number, rate: number) {
    let first = 0
    return { duration: length / rate, copyToChannel: (data: Float32Array) => (first = data[0]!), first: () => first }
  }
  createBufferSource() {
    const { sources } = this
    const source = this.node({
      buffer: null as null | { duration: number; first(): number },
      startedAt: NaN,
      offset: 0,
      duration: 0,
      first: 0,
      stopped: false,
      onended: null,
      start(at: number, offset = 0) {
        Object.assign(this, { startedAt: at, offset, duration: this.buffer!.duration - offset, first: this.buffer!.first() })
        sources.push(this as unknown as FakeSource)
      },
      stop: vi.fn(function (this: { stopped: boolean }) {
        this.stopped = true
      }),
    })
    return source
  }
  createOscillator() {
    return this.node({ frequency: { value: 0 }, start: (at: number) => this.clickTimes.push(at), stop: vi.fn() })
  }
}

/** Audio whose every sample is the frame number divided by one million, so a block says where it came from. */
export const readRamp = async (_id: string, from: number, frames: number) => [
  Float32Array.from({ length: frames }, (_, i) => (i === 0 ? from / 1e6 : 0)),
]
