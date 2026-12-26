export const beatsToSec = (beats: number, bpm: number): number => (beats * 60) / bpm

export const secToBeats = (sec: number, bpm: number): number => (sec * bpm) / 60
