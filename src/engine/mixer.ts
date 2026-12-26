import { dbToGain, isAudible, type TrackMix } from '../model/mix'
import type { Id, Project, Track } from '../model/project'
import { beatsToSec } from '../model/time'
import { CUTS_COMPRESSOR_TAIL, LOOP_EXTRA_FRAMES } from './quirks'
import { reverbImpulse } from './reverb'

/** The browser's compressor holds its sound back by this much, so every track is, to stay together. */
export const MIXER_DELAY_SEC = 0.006
const LOW_HZ = 120
const HIGH_HZ = 8000
const MAX_ECHO_SEC = 1.5
/** Settings glide to a new value at this rate. */
const GLIDE_SEC = 0.01
/** A new effect hears this much sound before it is faded in. A compressor needs the most time to settle. */
const LEAD_SEC = 0.15
const FADE_SEC = 0.003
/** The audio thread runs ahead of the clock seen here by up to about this much. */
const CANCEL_SEC = 0.05
/** After this many times its rate, a glide has less than 0.01% to go. */
const GLIDE_RATES = 10
const CLEAN_UP_MS = 200
const METER_FRAMES = 2048
const SILENCE = 0.001
/** Far below hearing, but enough to count as sound. */
const KEEP_AWAKE_LEVEL = 1e-9

/** One version of an effect. Its fader is what lets it replace another without a click. */
interface Unit {
  /** Units with the same key are interchangeable. */
  key: string
  first: AudioNode
  fader: GainNode
  update?(mix: TrackMix): void
}

interface Strip {
  input: GainNode
  eq: Slot
  dynamics: Slot
  echo: Slot
  left: GainNode
  right: GainNode
  send: GainNode
  output: AudioNode
}

/** A swap of one unit for another, which starts a little later so that the new one can settle. */
interface Swap {
  old: Unit | null
  atSec: number
  isCancelled: boolean
}

/** A place in the graph for one effect, or for none. */
class Slot {
  /** The newest unit. While a swap waits to start, the old one is still what is heard. */
  private unit: Unit | null = null
  private swap: Swap | null = null

  constructor(
    private readonly mixer: Mixer,
    private readonly from: AudioNode,
    private readonly to: AudioNode,
  ) {}

  /** Swaps in what create makes, unless a unit with that key is already there. A null key empties the slot. */
  use(key: string | null, create: () => Omit<Unit, 'key' | 'fader'> & { last: AudioNode }): Unit | null {
    if (key === (this.unit?.key ?? null)) return this.unit
    // Replaced before anyone heard it, so the old unit simply stays until the newest is ready.
    if (this.swap && this.mixer.canCancel(this.swap.atSec)) this.cancel(this.swap)
    if (key === (this.unit?.key ?? null)) return this.unit

    const swap: Swap = { old: this.unit, atSec: this.mixer.nextFadeSec(), isCancelled: false }
    this.swap = swap
    this.unit = null
    if (key !== null) {
      const { first, last, update } = create()
      const fader = this.mixer.gain(0)
      last.connect(fader).connect(this.to)
      this.from.connect(first)
      this.unit = { key, first, fader, update }
      this.mixer.fade(fader.gain, 1, swap.atSec)
    }
    const { old } = swap
    if (old) {
      this.mixer.fade(old.fader.gain, 0, swap.atSec)
      this.mixer.later(() => {
        if (!swap.isCancelled) this.remove(old)
      })
    }
    return this.unit
  }

  private cancel(swap: Swap): void {
    swap.isCancelled = true
    if (this.unit) this.remove(this.unit)
    swap.old?.fader.gain.cancelScheduledValues(swap.atSec)
    this.unit = swap.old
    this.swap = null
  }

  private remove(unit: Unit): void {
    this.from.disconnect(unit.first)
    unit.fader.disconnect()
  }
}

/** Mixes tracks down to one stereo output. Playback and export both use this, so they sound the same. */
export class Mixer {
  private readonly strips = new Map<Id, Strip>()
  private readonly master: GainNode
  private readonly reverbIn: GainNode
  private readonly reverb: Slot
  private readonly meters = new Map<AudioNode, AnalyserNode[]>()
  /** Where each setting is heading, so that only changes are sent. */
  private readonly targets = new WeakMap<AudioParam, number>()
  private readonly samples = new Float32Array(METER_FRAMES)

  constructor(
    private readonly ctx: BaseAudioContext,
    out: AudioNode,
  ) {
    this.master = this.gain(1)
    this.master.connect(out)
    this.reverbIn = this.gain(1)
    this.reverb = new Slot(this, this.reverbIn, this.master)
  }

  /** Before the audio clock starts, settings apply at once. After that they glide. */
  setProject(project: Project): void {
    for (const [id, strip] of this.strips) {
      if (!project.tracks.some((track) => track.id === id)) this.removeStrip(id, strip)
    }
    for (const track of project.tracks) this.updateStrip(project, track)
    this.glide(this.master.gain, dbToGain(project.master.volumeDb))
    const { reverbSec } = project.master
    this.reverb.use(usesReverb(project) ? String(reverbSec) : null, () => {
      const node = this.ctx.createConvolver()
      const sides = reverbImpulse(reverbSec, this.ctx.sampleRate)
      const buffer = this.ctx.createBuffer(2, sides[0].length, this.ctx.sampleRate)
      sides.forEach((side, i) => buffer.copyToChannel(side as Float32Array<ArrayBuffer>, i))
      node.buffer = buffer
      const entry = this.createEntry()
      entry.connect(node)
      return { first: entry, last: node }
    })
  }

  /** Where a track's sound goes in. */
  input(trackId: Id): AudioNode {
    const strip = this.strips.get(trackId)
    if (!strip) throw new Error(`No track ${trackId} in the mixer`)
    return strip.input
  }

  /** The loudest recent sample on either side, after the volume. */
  peak(trackId: Id | 'master'): number {
    const node = trackId === 'master' ? this.master : this.strips.get(trackId)?.output
    if (!node) return 0
    let peak = 0
    for (const meter of this.metersFor(node)) {
      meter.getFloatTimeDomainData(this.samples)
      for (const sample of this.samples) peak = Math.max(peak, Math.abs(sample))
    }
    return peak
  }

  gain(value: number): GainNode {
    // Always stereo, so that a mono track doesn't change level when an effect makes it stereo.
    return new GainNode(this.ctx, { gain: value, channelCount: 2, channelCountMode: 'explicit' })
  }

  /** When a unit made now can be faded in. */
  nextFadeSec(): number {
    return this.ctx.currentTime + LEAD_SEC
  }

  /** Whether a fade is still far enough off that the audio thread can't have started it. */
  canCancel(atSec: number): boolean {
    return !this.isIdle && this.ctx.currentTime < atSec - CANCEL_SEC
  }

  /** Fades a unit in or out, after any fade it already has. Faders that start together always add up to one. */
  fade(param: AudioParam, target: number, atSec: number): void {
    if (this.isIdle) {
      param.value = target
      return
    }
    param.setTargetAtTime(target, atSec, FADE_SEC)
    param.setValueAtTime(target, atSec + FADE_SEC * GLIDE_RATES)
  }

  /** Runs once fades made now are over. */
  later(action: () => void): void {
    if (this.isIdle) return action()
    const until = this.ctx.currentTime + LEAD_SEC + FADE_SEC * 20
    const check = () => {
      if (this.ctx.currentTime >= until || this.ctx.state === 'closed') action()
      else setTimeout(check, CLEAN_UP_MS)
    }
    setTimeout(check, CLEAN_UP_MS)
  }

  private get isIdle(): boolean {
    return this.ctx.currentTime === 0
  }

  private glide(param: AudioParam, target: number): void {
    if ((this.targets.get(param) ?? param.value) === Math.fround(target)) return
    this.targets.set(param, Math.fround(target))
    if (this.isIdle) {
      param.value = target
      return
    }
    const { currentTime } = this.ctx
    param.cancelScheduledValues(currentTime)
    param.setTargetAtTime(target, currentTime, GLIDE_SEC)
    // Left to itself, a glide goes on for good, and costs far more than a fixed value.
    param.setValueAtTime(target, currentTime + GLIDE_SEC * GLIDE_RATES)
  }

  private createStrip(): Strip {
    const input = this.gain(1)
    const afterEq = this.gain(1)
    const afterDynamics = this.gain(1)
    const afterEcho = this.gain(1)
    const split = new ChannelSplitterNode(this.ctx, { numberOfOutputs: 2 })
    const merge = new ChannelMergerNode(this.ctx, { numberOfInputs: 2 })
    const left = new GainNode(this.ctx, { gain: 0 })
    const right = new GainNode(this.ctx, { gain: 0 })
    const send = this.gain(0)
    afterDynamics.connect(afterEcho)
    afterEcho.connect(split)
    split.connect(left, 0).connect(merge, 0, 0)
    split.connect(right, 1).connect(merge, 0, 1)
    merge.connect(this.master)
    merge.connect(send).connect(this.reverbIn)
    return {
      input,
      eq: new Slot(this, input, afterEq),
      dynamics: new Slot(this, afterEq, afterDynamics),
      echo: new Slot(this, afterDynamics, afterEcho),
      left,
      right,
      send,
      output: merge,
    }
  }

  private updateStrip(project: Project, track: Track): void {
    const { mix } = track
    let strip = this.strips.get(track.id)
    if (!strip) {
      strip = this.createStrip()
      this.strips.set(track.id, strip)
    }
    const { eq, compressor } = mix
    const isFlat = eq.lowDb === 0 && eq.midDb === 0 && eq.highDb === 0
    strip.eq.use(isFlat ? 'flat' : 'eq', () => (isFlat ? this.createWire() : this.createEq(mix)))?.update?.(mix)
    strip.dynamics
      .use(compressor.on ? 'compressor' : 'delay', () => (compressor.on ? this.createCompressor(mix) : this.createDelay()))
      ?.update?.(mix)
    const echoSec = beatsToSec(mix.echo.beats, project.bpm)
    strip.echo.use(mix.echo.on ? String(echoSec) : null, () => this.createEcho(mix, echoSec))?.update?.(mix)

    const volume = isAudible(project, track) ? dbToGain(mix.volumeDb) : 0
    this.glide(strip.left.gain, volume * Math.min(1, 1 - mix.pan))
    this.glide(strip.right.gain, volume * Math.min(1, 1 + mix.pan))
    this.glide(strip.send.gain, mix.reverb)
  }

  private removeStrip(id: Id, { left, right, output, send }: Strip): void {
    this.strips.delete(id)
    this.glide(left.gain, 0)
    this.glide(right.gain, 0)
    this.later(() => {
      output.disconnect()
      send.disconnect()
      this.meters.delete(output)
    })
  }

  /** Lets sound into a new echo or reverb smoothly, because it repeats whatever it hears. */
  private createEntry(): GainNode {
    const entry = this.gain(0)
    this.glide(entry.gain, 1)
    return entry
  }

  private createWire() {
    const node = this.gain(1)
    return { first: node, last: node }
  }

  private createDelay() {
    const node = this.ctx.createDelay(MIXER_DELAY_SEC * 2)
    node.delayTime.value = MIXER_DELAY_SEC
    return { first: node, last: node }
  }

  private createEq({ eq }: TrackMix) {
    const band = (type: BiquadFilterType, frequency: number, gain: number) =>
      new BiquadFilterNode(this.ctx, { type, frequency, gain, Q: 1 })
    const low = band('lowshelf', LOW_HZ, eq.lowDb)
    const mid = band('peaking', eq.midHz, eq.midDb)
    const high = band('highshelf', HIGH_HZ, eq.highDb)
    low.connect(mid).connect(high)
    const update = (mix: TrackMix) => {
      this.glide(low.gain, mix.eq.lowDb)
      this.glide(mid.gain, mix.eq.midDb)
      this.glide(mid.frequency, mix.eq.midHz)
      this.glide(high.gain, mix.eq.highDb)
    }
    return { first: low, last: high, update }
  }

  private createCompressor({ compressor }: TrackMix) {
    const node = new DynamicsCompressorNode(this.ctx, {
      threshold: compressor.thresholdDb,
      ratio: compressor.ratio,
      // Always stereo, because Firefox starts it afresh whenever that changes.
      channelCount: 2,
      channelCountMode: 'explicit',
    })
    const update = (mix: TrackMix) => {
      this.glide(node.threshold, mix.compressor.thresholdDb)
      this.glide(node.ratio, mix.compressor.ratio)
    }
    if (CUTS_COMPRESSOR_TAIL) {
      const awake = new ConstantSourceNode(this.ctx, { offset: KEEP_AWAKE_LEVEL })
      awake.connect(node)
      awake.start()
    }
    return { first: node, last: node, update }
  }

  private createEcho({ echo }: TrackMix, sec: number) {
    const extraSec = LOOP_EXTRA_FRAMES / this.ctx.sampleRate
    const entry = this.createEntry()
    const loop = new DelayNode(this.ctx, { delayTime: sec - extraSec, maxDelayTime: MAX_ECHO_SEC + 0.1 })
    const rest = new DelayNode(this.ctx, { delayTime: extraSec })
    const feedback = this.gain(echo.feedback)
    const level = this.gain(echo.level)
    entry.connect(loop)
    loop.connect(feedback).connect(loop)
    loop.connect(rest).connect(level)
    const update = (mix: TrackMix) => {
      this.glide(feedback.gain, mix.echo.feedback)
      this.glide(level.gain, mix.echo.level)
    }
    return { first: entry, last: level, update }
  }

  private metersFor(node: AudioNode): AnalyserNode[] {
    let meters = this.meters.get(node)
    if (!meters) {
      const split = new ChannelSplitterNode(this.ctx, { numberOfOutputs: 2 })
      node.connect(split)
      meters = [0, 1].map((side) => {
        const meter = new AnalyserNode(this.ctx, { fftSize: METER_FRAMES })
        split.connect(meter, side)
        return meter
      })
      this.meters.set(node, meters)
    }
    return meters
  }
}

const usesReverb = (project: Project) => project.tracks.some((track) => track.mix.reverb > 0)

/** How long echoes and reverb need to fade out after the last sound. */
export function tailSec(project: Project): number {
  const heard = project.tracks.filter((track) => isAudible(project, track))
  const echoes = heard.map(({ mix: { echo } }) => {
    if (!echo.on || echo.level <= SILENCE) return 0
    const repeats = echo.feedback === 0 ? 1 : 1 + Math.ceil(Math.log(SILENCE / echo.level) / Math.log(echo.feedback))
    return repeats * beatsToSec(echo.beats, project.bpm)
  })
  const reverb = heard.some(({ mix }) => mix.reverb > 0) ? project.master.reverbSec : 0
  return Math.max(0, ...echoes) + reverb
}
