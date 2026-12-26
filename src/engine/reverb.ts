/** Small repeatable random numbers, so that playback and export share exactly one reverb. */
function createNoise(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) | 0
    return state / 2 ** 31
  }
}

/** The sound of a room: noise that fades by 60 dB, different on each side. */
export function reverbImpulse(sec: number, sampleRate: number): [left: Float32Array, right: Float32Array] {
  const frames = Math.round(sec * sampleRate)
  const fadePerFrame = 10 ** (-3 / frames)
  const side = (seed: number) => {
    const noise = createNoise(seed)
    const samples = new Float32Array(frames)
    let level = 1
    for (let i = 0; i < frames; i++) {
      samples[i] = noise() * level
      level *= fadePerFrame
    }
    return samples
  }
  return [side(1), side(2)]
}
