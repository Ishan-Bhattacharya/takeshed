/** The plainest archive there is: a 512-byte header before each file, which every archive program can open. */

const BLOCK = 512
const NAME_BYTES = 100
const SIZE_AT = 124
const SIZE_BYTES = 12
const CHECKSUM_AT = 148
const TYPE_AT = 156
const MAX_ENTRIES = 10_000
/** Set in the first byte of a size that is too large to write as text. */
const BINARY = 0x80

const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK

function checksum(header: Uint8Array): number {
  let sum = 0
  // Its own eight bytes count as spaces.
  header.forEach((byte, i) => (sum += i >= CHECKSUM_AT && i < CHECKSUM_AT + 8 ? 32 : byte))
  return sum
}

export function tarHeader(name: string, size: number): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(BLOCK)
  const text = (at: number, value: string) => header.set(new TextEncoder().encode(value), at)
  const octal = (at: number, value: number, digits: number) => text(at, value.toString(8).padStart(digits, '0'))
  const encoded = new TextEncoder().encode(name)
  if (encoded.length > NAME_BYTES) throw new Error(`Too long for an archive: ${name}`)
  header.set(encoded)
  octal(100, 0o644, 7)
  octal(108, 0, 7)
  octal(116, 0, 7)
  if (size < 8 ** 11) octal(SIZE_AT, size, 11)
  else {
    header[SIZE_AT] = BINARY
    let rest = size
    for (let i = SIZE_AT + SIZE_BYTES - 1; rest > 0; i--) {
      header[i] = rest % 256
      rest = Math.floor(rest / 256)
    }
  }
  octal(136, Math.floor(Date.now() / 1000), 11)
  text(TYPE_AT, '0')
  text(257, 'ustar\x0000')
  octal(CHECKSUM_AT, checksum(header), 6)
  text(CHECKSUM_AT + 6, '\0 ')
  return header
}

const textIn = (header: Uint8Array, at: number, length: number) =>
  new TextDecoder().decode(header.subarray(at, at + length)).split('\0')[0]!

export function sizeIn(header: Uint8Array): number {
  if (header[SIZE_AT]! !== BINARY) return parseInt(textIn(header, SIZE_AT, SIZE_BYTES), 8)
  return header.subarray(SIZE_AT + 1, SIZE_AT + SIZE_BYTES).reduce((size, byte) => size * 256 + byte, 0)
}

/** The files are referred to, not copied, so this takes no memory worth mentioning. */
export function tar(files: { name: string; data: Blob }[]): Blob {
  const parts = files.flatMap(({ name, data }) => [
    tarHeader(name, data.size),
    data,
    new Uint8Array(padding(data.size)),
  ])
  return new Blob([...parts, new Uint8Array(BLOCK * 2)], { type: 'application/octet-stream' })
}

/** Every file inside, by name. Refuses an archive that is damaged or cut short. */
export async function readTar(archive: Blob): Promise<Map<string, Blob>> {
  const files = new Map<string, Blob>()
  for (let at = 0, count = 0; count < MAX_ENTRIES; count++) {
    const header = new Uint8Array(await archive.slice(at, at + BLOCK).arrayBuffer())
    if (header.length < BLOCK) throw new Error('The archive is cut short.')
    if (header.every((byte) => byte === 0)) return files
    const size = sizeIn(header)
    if (parseInt(textIn(header, CHECKSUM_AT, 8), 8) !== checksum(header) || !Number.isSafeInteger(size)) {
      throw new Error('This is not an archive, or it is damaged.')
    }
    at += BLOCK
    if (at + size > archive.size) throw new Error('The archive is cut short.')
    // Folders and notes left by other programs are passed over.
    const type = textIn(header, TYPE_AT, 1)
    if (type === '0' || type === '') {
      files.set(textIn(header, 0, NAME_BYTES).replace(/^\.\//, ''), archive.slice(at, at + size))
    }
    at += size + padding(size)
  }
  throw new Error('The archive holds too many files.')
}
