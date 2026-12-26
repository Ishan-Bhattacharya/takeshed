import { beforeEach, expect, test, vi } from 'vitest'
import type { CaptureReply } from '../../src/engine/capture.worklet'

interface Processor {
  port: { onmessage(event: { data: unknown }): void; postMessage(message: CaptureReply): void }
  process(inputs: Float32Array[][]): boolean
}

let processor: Processor
let replies: CaptureReply[]
let stored: number[]
let ended: boolean

/** Runs one block at the given clock time, filled with the clock time so that misplaced audio shows. */
function block(frame: number): void {
  vi.stubGlobal('currentFrame', frame)
  processor.process([[Float32Array.from({ length: 128 }, (_, i) => (frame + i) / 1e6)]])
}
const send = (data: unknown) => processor.port.onmessage({ data })
const reply = <K extends string>(key: K) => replies.find((r) => key in r) as unknown as Record<K, number> | undefined

beforeEach(async () => {
  replies = []
  stored = []
  ended = false
  let Capture!: new () => Processor
  vi.stubGlobal('currentFrame', 0)
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = { onmessage: null, postMessage: (message: CaptureReply) => replies.push(message) }
    },
  )
  vi.stubGlobal('registerProcessor', (_name: string, processorClass: new () => Processor) => (Capture = processorClass))
  vi.resetModules()
  await import('../../src/engine/capture.worklet')
  processor = new Capture()
})

const sink = {
  postMessage(message: { samples: Float32Array } | { end: true }) {
    if ('samples' in message) stored.push(...message.samples)
    else ended = true
  },
}

test('stores every sample from the first block on, including the last partial batch', () => {
  block(1024)
  send({ sink })
  for (let i = 0; i < 20; i++) block(1152 + i * 128)
  send({ stop: true })
  expect(reply('firstFrame')!.firstFrame).toBe(1152)
  expect(reply('endFrame')).toEqual({ endFrame: 1152 + 2560, skippedFrames: 0 })
  expect(stored).toHaveLength(2560)
  expect(stored[2559]).toBeCloseTo((1152 + 2559) / 1e6, 7)
  expect(ended).toBe(true)
})

test('blocks the browser skips become silence, so what follows stays in time', () => {
  send({ sink })
  const start = 128
  for (let i = 0; i < 400; i++) if (i < 300 || i >= 304) block(start + i * 128)
  send({ stop: true })
  expect(stored).toHaveLength(400 * 128)
  expect(stored.slice(300 * 128, 304 * 128).every((x) => x === 0)).toBe(true)
  expect(stored[350 * 128]).toBeCloseTo((start + 350 * 128) / 1e6, 7)
  expect(reply('endFrame')).toMatchObject({ skippedFrames: 512 })
})

test('a skip while the device is starting is filled but not reported', () => {
  send({ sink })
  for (let i = 0; i < 40; i++) if (i < 5 || i >= 9) block(i * 128)
  send({ stop: true })
  expect(stored).toHaveLength(40 * 128)
  expect(reply('endFrame')).toMatchObject({ skippedFrames: 0 })
})

test('a clock that repeats a step and then catches up adds no silence', () => {
  send({ sink })
  // Every block arrives, but the 35th carries the time of the one before it.
  for (let i = 0; i < 400; i++) block((i === 34 ? 33 : i) * 128)
  send({ stop: true })
  expect(stored).toHaveLength(400 * 128)
  expect(stored[350 * 128]).toBeCloseTo((350 * 128) / 1e6, 7)
  expect(reply('endFrame')).toEqual({ endFrame: 400 * 128, skippedFrames: 0 })
})
