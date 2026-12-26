import { OFF_DB } from '../model/mix'

const number = (value: number, digits: number) => value.toFixed(digits).replace('-', '−')

export const formatVolume = (db: number) => (db <= OFF_DB ? 'Off' : `${number(db, 1)} dB`)
export const formatChange = (db: number) => `${db > 0 ? '+' : ''}${number(db, 1)} dB`
export const formatPan = (pan: number) =>
  Math.round(pan * 100) === 0 ? 'Centre' : `${Math.abs(Math.round(pan * 100))}% ${pan < 0 ? 'left' : 'right'}`
export const formatShare = (share: number) => `${Math.round(share * 100)}%`
export const formatHz = (hz: number) => (hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`)
export const formatRatio = (ratio: number) => `${Number(ratio.toFixed(1))}:1`
export const formatSec = (sec: number) => `${sec.toFixed(1)} s`
