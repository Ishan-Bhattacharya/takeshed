import { expect, test, type Page } from '@playwright/test'
import type { NoteClip } from '../../src/model/notes'
import { addTrack, button, clipOptions, expectSilence, forgetTape, heard, openTaped, withMicrophone } from './helpers'

test.use(withMicrophone)

const STUDIO = '/src/app/useStudio.ts'
type StudioModule = typeof import('../../src/app/useStudio')

const panel = (page: Page) => page.getByRole('region', { name: 'Notes' })
const roll = (page: Page) => panel(page).getByRole('listbox', { name: 'Notes in the pattern' })
const noteBox = (page: Page, name: string) => roll(page).getByRole('option', { name })
/** Each note as pitch, beat and length. */
const notes = (page: Page) =>
  page.evaluate(async (path) => {
    const { project } = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState()
    const clip = project.tracks[0]!.clips[0] as NoteClip | undefined
    return clip?.pattern.notes.map(({ pitch, beat, lengthBeats }) => [pitch, beat, lengthBeats]).sort((a, b) => a[1]! - b[1]! || a[0]! - b[0]!)
  }, STUDIO)
const setNotes = (page: Page, wanted: [pitch: number, beat: number, length: number][], bars: 1 | 2 | 4 | 8 = 1) =>
  page.evaluate(
    async ({ path, wanted, bars }) => {
      const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
      const clipId = studio.getState().project.tracks[0]!.clips[0]!.id
      const notes = wanted.map(([pitch, beat, lengthBeats], i) => ({ id: `n${i}`, pitch, beat, lengthBeats, velocity: 0.7 }))
      studio.setPattern(clipId, { bars, notes }, null)
    },
    { path: STUDIO, wanted, bars },
  )
/** The middle of a pitch's row, at a beat of a one-bar pattern. */
const at = async (page: Page, pitch: number, beat: number, bars = 1) => {
  const box = (await roll(page).boundingBox())!
  return [box.x + (box.width * beat) / (bars * 4), box.y + (box.height * (96 - pitch + 0.5)) / 73] as const
}
const drag = async (page: Page, from: readonly [number, number], to: readonly [number, number]) => {
  await page.mouse.move(...from)
  await page.mouse.down()
  await page.mouse.move(...to, { steps: 5 })
  await page.mouse.up()
}
const position = (page: Page) =>
  page.evaluate(async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().transport.positionSec, STUDIO)
const playUntil = async (page: Page, sec: number) => expect.poll(() => position(page), { intervals: [50], timeout: 20_000 }).toBeGreaterThan(sec)

test.beforeEach(async ({ page }) => {
  await openTaped(page)
  await addTrack(page, 'Synth')
  await expect(roll(page)).toBeVisible()
})

test('draw, move, resize and remove a note, each as one undo step', async ({ page }) => {
  await drag(page, await at(page, 60, 1.1), await at(page, 60, 2))
  expect(await notes(page)).toEqual([[60, 1, 1]])
  // The next note is as long as the last.
  await page.mouse.click(...(await at(page, 64, 2.6)))
  expect(await notes(page)).toEqual([[60, 1, 1], [64, 2.5, 1]])
  await drag(page, await at(page, 60, 1.5), await at(page, 57, 0.8))
  expect(await notes(page)).toEqual([[57, 0.25, 1], [64, 2.5, 1]])
  const [x, y] = await at(page, 57, 1.25)
  await drag(page, [x - 3, y], await at(page, 57, 2))
  expect(await notes(page)).toEqual([[57, 0.25, 1.75], [64, 2.5, 1]])
  await page.mouse.dblclick(...(await at(page, 57, 1)))
  expect(await notes(page)).toEqual([[64, 2.5, 1]])
  const undone = [[[57, 0.25, 1.75], [64, 2.5, 1]], [[57, 0.25, 1], [64, 2.5, 1]], [[60, 1, 1], [64, 2.5, 1]], [[60, 1, 1]], []]
  for (const expected of undone) {
    await button(page, 'Undo').click()
    expect(await notes(page)).toEqual(expected)
  }
})

test('double-clicking an empty place leaves the note it made', async ({ page }) => {
  await page.mouse.dblclick(...(await at(page, 60, 1.1)))
  expect(await notes(page)).toHaveLength(1)
})

test('several notes move together, and stop at the edges', async ({ page }) => {
  await setNotes(page, [[60, 0, 1], [64, 1, 1], [67, 3, 1]])
  // A box around the first two.
  await page.keyboard.down('Shift')
  await drag(page, await at(page, 66, 0.1), await at(page, 58, 1.5))
  await page.keyboard.up('Shift')
  await expect(roll(page).locator('[aria-selected="true"]')).toHaveCount(2)
  await drag(page, await at(page, 60, 0.5), await at(page, 62, 1))
  expect(await notes(page)).toEqual([[62, 0.5, 1], [66, 1.5, 1], [67, 3, 1]])
  await noteBox(page, 'G4, beat 4').click({ modifiers: ['Shift'], position: { x: 20, y: 5 } })
  await expect(roll(page).locator('[aria-selected="true"]')).toHaveCount(3)
  await drag(page, await at(page, 62, 1), await at(page, 62, 3))
  expect(await notes(page)).toEqual([[62, 0.5, 1], [66, 1.5, 1], [67, 3, 1]])
  await roll(page).press('Control+a')
  await roll(page).press('ArrowLeft')
  await roll(page).press('Shift+ArrowUp')
  expect(await notes(page)).toEqual([[74, 0.25, 1], [78, 1.25, 1], [79, 2.75, 1]])
})

test('Delete removes notes, and never the clip', async ({ page }) => {
  await setNotes(page, [[60, 0, 1], [64, 1, 1]])
  await noteBox(page, 'E4').click()
  for (const key of ['Delete', 'Delete', 'Backspace', 's']) await page.keyboard.press(key)
  expect(await notes(page)).toEqual([[60, 0, 1]])
  await expect(clipOptions(page)).toHaveCount(1)
  await page.keyboard.press('Space')
  await expect(button(page, 'Stop')).toBeVisible()
  await page.keyboard.press('Space')
  expect(await notes(page)).toEqual([[60, 0, 1]])
})

test('notes edited while playing are heard without a gap or a stuck note', async ({ page }) => {
  await setNotes(page, [[60, 0, 4]])
  await panel(page).getByRole('combobox', { name: 'Sound' }).selectOption('organ')
  await page.locator('.timeline').focus()
  await expectSilence(page)
  await page.keyboard.press('Space')
  await playUntil(page, 0.6)
  await forgetTape(page)
  await drag(page, await at(page, 60, 2.2), await at(page, 64, 2.2))
  await playUntil(page, 1.6)
  // In every 20 ms there is sound.
  const quietest = await page.evaluate(() => {
    const samples = (window as unknown as { tape: { samples: Float32Array }[] }).tape.flatMap((block) => [...block.samples])
    let least = 1
    for (let i = 0; i + 960 <= samples.length; i += 960) least = Math.min(least, Math.max(...samples.slice(i, i + 960).map(Math.abs)))
    return least
  })
  expect(quietest).toBeGreaterThan(0.02)
  await playUntil(page, 2.4)
  await forgetTape(page)
  await page.waitForTimeout(400)
  expect((await heard(page)).peak).toBeLessThan(0.0001)
})

test('the keyboard alone can write a tune', async ({ page }) => {
  await panel(page).getByRole('button', { name: 'Play with keyboard' }).focus()
  await page.keyboard.press('Tab')
  await expect(roll(page)).toBeFocused()
  // Two notes, one after the other, starting at middle C.
  await page.keyboard.press('Enter')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  expect(await notes(page)).toEqual([[60, 0, 0.5], [64, 0.5, 0.5]])
  // Back to the second, to make it longer and move it.
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(noteBox(page, 'E4')).toHaveAttribute('aria-selected', 'true')
  for (const key of [']', ']', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(key)
  expect(await notes(page)).toEqual([[60, 0, 0.5], [63, 0.75, 1]])
  await expect(noteBox(page, 'D sharp 4, beat 1.75, 1 beat')).toBeAttached()
  await page.keyboard.press('[')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Delete')
  expect(await notes(page)).toEqual([[60, 0, 0.5], [63, 0.75, 0.75]])
})

test('holding a key to move, lengthen or change the loudness of a note is one undo step', async ({ page }) => {
  await setNotes(page, [[60, 0, 1]], 4)
  await roll(page).focus()
  await page.keyboard.press('Enter')
  const hold = async (key: string) => {
    for (let i = 0; i < 6; i++) await page.keyboard.down(key)
    await page.keyboard.up(key)
  }
  await hold('ArrowRight')
  await hold(']')
  expect(await notes(page)).toEqual([[60, 1.5, 2.5]])
  await panel(page).getByRole('slider', { name: 'Loudness' }).focus()
  await hold('ArrowLeft')
  await button(page, 'Undo').click()
  await expect(panel(page).getByRole('slider', { name: 'Loudness' })).toHaveValue('0.7')
  expect(await notes(page)).toEqual([[60, 1.5, 2.5]])
  await button(page, 'Undo').click()
  expect(await notes(page)).toEqual([[60, 1.5, 1]])
  await button(page, 'Undo').click()
  expect(await notes(page)).toEqual([[60, 0, 1]])
})

test('Esc and undo during a drag leave nothing behind', async ({ page }) => {
  await setNotes(page, [[60, 0, 1]])
  for (const key of ['Escape', 'Control+z']) {
    await setNotes(page, [[60, 0, 1], [72, 3, 1]])
    await page.mouse.move(...(await at(page, 60, 0.5)))
    await page.mouse.down()
    await page.mouse.move(...(await at(page, 64, 2)), { steps: 4 })
    await expect(noteBox(page, 'E4')).toBeAttached()
    await page.keyboard.press(key)
    await page.mouse.move(...(await at(page, 65, 2.5)))
    await page.mouse.up()
    expect((await notes(page))![0]).toEqual([60, 0, 1])
    await expect(noteBox(page, 'E4')).toHaveCount(0)
  }
  expect(await notes(page)).toHaveLength(1)
})

test('Loudness changes the selected notes, and those drawn next', async ({ page }) => {
  await setNotes(page, [[60, 0, 1], [64, 1, 1]])
  const velocities = () =>
    page.evaluate(async (path) => {
      const { project } = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState()
      return (project.tracks[0]!.clips[0] as NoteClip).pattern.notes.map(({ velocity }) => velocity)
    }, STUDIO)
  await noteBox(page, 'E4').click()
  await panel(page).getByRole('slider', { name: 'Loudness' }).fill('1')
  expect(await velocities()).toEqual([0.7, 1])
  await page.mouse.click(...(await at(page, 67, 3.1)))
  expect(await velocities()).toEqual([0.7, 1, 1])
})

test('every preset plays, and Brightness and Release change the sound', async ({ page }) => {
  test.setTimeout(60_000)
  const key = async () => {
    await forgetTape(page)
    const box = (await panel(page).locator('[data-pitch="60"]').boundingBox())!
    await page.mouse.move(box.x + 10, box.y + 6)
    await page.mouse.down()
    await page.waitForTimeout(350)
    const held = await heard(page)
    await page.mouse.up()
    await page.waitForTimeout(150)
    await forgetTape(page)
    await page.waitForTimeout(150)
    return { ...held, after: (await heard(page)).peak }
  }
  const sound = panel(page).getByRole('combobox', { name: 'Sound' })
  const sounds = new Set<string>()
  for (const preset of ['bass', 'pluck', 'keys', 'lead', 'pad', 'organ']) {
    await sound.selectOption(preset)
    const { peak, crossingsPerSec } = await key()
    expect(peak).toBeGreaterThan(0.02)
    sounds.add(`${peak.toFixed(3)} ${crossingsPerSec.toFixed(0)}`)
  }
  expect(sounds.size).toBe(6)
  await sound.selectOption('bass')
  await panel(page).getByRole('slider', { name: 'Brightness' }).fill('0')
  const dull = await key()
  await panel(page).getByRole('slider', { name: 'Brightness' }).fill('1')
  const bright = await key()
  expect(bright.crossingsPerSec).toBeGreaterThan(dull.crossingsPerSec)
  expect(bright.after).toBeLessThan(0.001)
  await panel(page).getByRole('slider', { name: 'Release' }).fill('3')
  expect((await key()).after).toBeGreaterThan(0.005)
})

test('a chord in an eight bar pattern plays at the right pitches', async ({ page }) => {
  await setNotes(page, [[57, 28, 4], [61, 28, 4], [64, 28, 4]], 8)
  await panel(page).getByRole('combobox', { name: 'Sound' }).selectOption('organ')
  await page.locator('.timeline').evaluate((e) => e.focus())
  await page.evaluate(async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().seek(14.1), STUDIO)
  await page.keyboard.press('Space')
  await playUntil(page, 14.5)
  await forgetTape(page)
  await page.waitForTimeout(700)
  const level = await page.evaluate(() => {
    const samples = (window as unknown as { tape: { samples: Float32Array }[] }).tape.flatMap((block) => [...block.samples]).slice(0, 24_000)
    const at = (pitch: number) => {
      const step = (2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12)) / 48_000
      let [re, im] = [0, 0]
      samples.forEach((x, i) => {
        const shape = 1 - Math.cos((2 * Math.PI * i) / samples.length)
        re += x * shape * Math.cos(step * i)
        im += x * shape * Math.sin(step * i)
      })
      return Math.hypot(re, im) / samples.length
    }
    return Object.fromEntries([56, 57, 58, 60, 61, 62, 63, 64, 65].map((pitch) => [pitch, at(pitch)]))
  })
  const least = Math.min(level[57]!, level[61]!, level[64]!)
  for (const wrong of [56, 58, 60, 62, 63, 65]) expect(level[wrong]!).toBeLessThan(least / 10)
})

test('it opens around the notes, and can be left with Tab', async ({ page }) => {
  await expect(panel(page).locator('[data-pitch="60"]')).toBeInViewport()
  await setNotes(page, [[30, 0, 1]])
  await button(page, 'Mixer').click()
  await button(page, 'Notes').click()
  await expect(noteBox(page, 'F sharp 1')).toBeInViewport()
})

test('nothing can be drawn during a take', async ({ page }) => {
  await button(page, 'Record').click()
  await page.mouse.click(...(await at(page, 60, 1)))
  await button(page, 'Record').click()
  expect(await notes(page)).toEqual([])
})

test('Delete and S elsewhere in the panel never touch the clip', async ({ page }) => {
  await setNotes(page, [[60, 0, 1]])
  await page.locator('.ruler').click({ position: { x: 80, y: 5 } })
  await clipOptions(page).click({ position: { x: 20, y: 30 } })
  await noteBox(page, 'C4').click()
  const places = [
    panel(page).locator('[data-pitch="60"]'),
    panel(page).getByRole('slider', { name: 'Loudness' }),
    panel(page).getByRole('heading'),
  ]
  for (const place of places) {
    await place.click()
    for (const key of ['Delete', 's']) await page.keyboard.press(key)
    await expect(clipOptions(page)).toHaveCount(1)
  }
  // From the timeline they still work.
  await clipOptions(page).click({ position: { x: 20, y: 30 } })
  await page.keyboard.press('s')
  await expect(clipOptions(page)).toHaveCount(2)
})

test('keys pressed during a drag change nothing more', async ({ page }) => {
  await setNotes(page, [[60, 0, 1]])
  await page.mouse.move(...(await at(page, 60, 0.5)))
  await page.mouse.down()
  await page.mouse.move(...(await at(page, 62, 1.5)), { steps: 4 })
  for (const key of ['ArrowUp', 'Delete', ']', 'Enter']) await page.keyboard.press(key)
  // Time for the browser to scroll, if it is going to.
  await page.waitForTimeout(400)
  await page.mouse.up()
  expect(await notes(page)).toEqual([[62, 1, 1]])
})

test('Ctrl+D copies the clip shown here, even with nothing selected', async ({ page }) => {
  await setNotes(page, [[60, 0, 1]])
  await page.evaluate(async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().selectClip(null), STUDIO)
  await roll(page).focus()
  await page.keyboard.press('Control+d')
  await expect(clipOptions(page)).toHaveCount(2)
  await expect(roll(page).getByRole('option')).toHaveCount(1)
})

test('Alt and the side arrows change the length, for keyboards without brackets', async ({ page }) => {
  await setNotes(page, [[60, 0, 1]])
  await roll(page).focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Alt+ArrowRight')
  expect(await notes(page)).toEqual([[60, 0, 1.25]])
  await page.keyboard.press('Alt+ArrowLeft')
  await page.keyboard.press('Alt+ArrowLeft')
  expect(await notes(page)).toEqual([[60, 0, 0.75]])
  // Elsewhere these leave the page, which would be a shock here.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(roll(page)).toBeVisible()
})

test('shortening the pattern keeps the cursor where notes can be heard', async ({ page }) => {
  await setNotes(page, [], 2)
  await roll(page).focus()
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight')
  await panel(page).getByRole('combobox', { name: 'Pattern' }).selectOption('1')
  await roll(page).focus()
  await page.keyboard.press('Enter')
  expect(await notes(page)).toEqual([[60, 3.75, 0.25]])
})
