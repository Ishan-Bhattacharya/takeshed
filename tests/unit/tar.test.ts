import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readTar, sizeIn, tar, tarHeader } from '../../src/storage/tar'

const text = (value: string) => new Blob([value])
const files = [
  { name: 'project.json', data: text('{}') },
  { name: 'audio/01 Gitarre für Zoë.wav', data: text('x'.repeat(1000)) },
  { name: 'audio/' + 'n'.repeat(94), data: text('') },
]

test('files come back with their names and contents', async () => {
  const found = await readTar(tar(files))
  expect([...found.keys()]).toEqual(files.map(({ name }) => name))
  for (const { name, data } of files) expect(await found.get(name)!.text()).toBe(await data.text())
})

test('other programs can open it, and what they make can be read', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'takeshed-tar-'))
  try {
    writeFileSync(join(folder, 'a.tar'), Buffer.from(await tar(files.slice(0, 2)).arrayBuffer()))
    const run = (...args: string[]) => execFileSync('tar', args, { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] })
    run('-xf', 'a.tar')
    run('-cf', 'b.tar', './project.json', './audio')
    const again = await readTar(new Blob([execFileSync('cat', [join(folder, 'b.tar')])]))
    expect(await again.get('project.json')!.text()).toBe('{}')
    expect(again.get('audio/01 Gitarre für Zoë.wav')!.size).toBe(1000)
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('sizes over 8 GB are kept', () => {
  for (const size of [0, 8 ** 11 - 1, 8 ** 11, 9 * 2 ** 40]) expect(sizeIn(tarHeader('big', size))).toBe(size)
})

for (const [what, make] of Object.entries({
  'nothing at all': async () => text(''),
  'something else': async () => text('ID3'.repeat(1000)),
  'one cut in a file': async () => tar(files).slice(0, 1800),
  'one cut between files': async () => tar(files).slice(0, 1024),
  'one with a changed header': async () => {
    const bytes = new Uint8Array(await tar(files).arrayBuffer())
    bytes[0]!++
    return new Blob([bytes])
  },
})) {
  test(`refused: ${what}`, async () => {
    await expect(readTar(await make())).rejects.toThrow()
  })
}
