import { expect, test, type Locator, type Page } from '@playwright/test'
import type { AudioClip } from '../../src/model/project'
import { addTrack, button, clipOptions, importFiles, position, tone } from './helpers'

const STUDIO = '/src/app/useStudio.ts'
type StudioModule = typeof import('../../src/app/useStudio')
type Command = Parameters<ReturnType<StudioModule['getStudio']>['dispatch']>[0]

const BEAT = 40
const ROW = 88

/** Every clip, named by its file, in track order and then bottom to top. */
const clips = (page: Page) =>
  page.evaluate(async (path) => {
    const { project } = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState()
    return project.tracks.flatMap((track, row) =>
      (track.clips as AudioClip[]).map((clip) => ({
        name: project.assets[clip.assetId]!.name,
        row,
        start: Number(clip.startBeat.toFixed(3)),
        offset: Number(clip.offsetSec.toFixed(3)),
        length: Number(clip.durationSec.toFixed(3)),
      })),
    )
  }, STUDIO)

/** Moves the nth clip directly, without a gesture. */
const place = (page: Page, index: number, startBeat: number, row: number) =>
  page.evaluate(
    async ({ path, index, startBeat, row }) => {
      const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
      const { tracks } = studio.getState().project
      const clip = tracks.flatMap((track) => track.clips)[index]!
      studio.dispatch({ type: 'moveClip', clipId: clip.id, trackId: tracks[row]!.id, startBeat } satisfies Command)
    },
    { path: STUDIO, index, startBeat, row },
  )
const undo = (page: Page) =>
  page.evaluate(async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().undo(), STUDIO)

const clipBox = (page: Page, name: string) => page.getByRole('listbox', { name: 'Clips' }).getByRole('option', { name: new RegExp(`^${name}`) })
const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible()

/** Opens the app with one track per file. A 2 s clip is 4 beats, or 160 px, long. */
async function openWith(page: Page, ...files: [name: string, seconds: number][]) {
  await page.goto('/')
  await importFiles(
    page,
    files.map(([name, seconds]) => tone(`${name}.wav`, seconds)),
  )
  await expect(clipOptions(page)).toHaveCount(files.length)
}

/** Presses on a clip at an x position inside it, and moves without letting go. */
async function grab(page: Page, clip: Locator, x: number, dx: number, dy = 0) {
  const box = (await clip.boundingBox())!
  const from = { x: box.x + x, y: box.y + box.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 })
}
async function drag(page: Page, clip: Locator, x: number, dx: number, dy = 0) {
  await grab(page, clip, x, dx, dy)
  await page.mouse.up()
}

test('dragging a clip moves it to the nearest beat', async ({ page }) => {
  await openWith(page, ['a', 2])
  await drag(page, clipBox(page, 'a'), 80, 95)
  expect(await clips(page)).toMatchObject([{ start: 2 }])
  await expect(clipBox(page, 'a')).toHaveAccessibleName('a.wav, starts at 1.3, 2.0 seconds')
  await saved(page)
  await page.reload()
  await expect(clipBox(page, 'a')).toBeVisible()
  expect(await clips(page)).toMatchObject([{ start: 2 }])
})

test('holding Alt ignores snap', async ({ page }) => {
  await openWith(page, ['a', 2])
  await page.keyboard.down('Alt')
  await drag(page, clipBox(page, 'a'), 80, 94)
  await page.keyboard.up('Alt')
  expect(await clips(page)).toMatchObject([{ start: 2.35 }])
})

test('dragging to another track with a shaky hand keeps the timing', async ({ page }) => {
  await openWith(page, ['a', 2], ['b', 2])
  await place(page, 0, 1.3, 0)
  await drag(page, clipBox(page, 'a'), 80, 5, ROW)
  expect(await clips(page)).toMatchObject([
    { name: 'b.wav', row: 1, start: 0 },
    { name: 'a.wav', row: 1, start: 1.3 },
  ])
  // Below the last track, the last track is used.
  await drag(page, clipBox(page, 'a'), 80, 0, 200)
  expect(await clips(page)).toHaveLength(2)
})

test('dragging the edges trims, and dragging back restores the audio', async ({ page }) => {
  await openWith(page, ['a', 4])
  await drag(page, clipBox(page, 'a'), 2, BEAT * 2)
  expect(await clips(page)).toMatchObject([{ start: 2, offset: 1, length: 3 }])
  await drag(page, clipBox(page, 'a'), 6 * BEAT - 2, -BEAT)
  expect(await clips(page)).toMatchObject([{ start: 2, offset: 1, length: 2.5 }])
  await drag(page, clipBox(page, 'a'), 5 * BEAT - 2, BEAT * 5)
  await drag(page, clipBox(page, 'a'), 2, -BEAT * 2)
  expect(await clips(page)).toMatchObject([{ start: 0, offset: 0, length: 4 }])
})

test('one drag is one undo step', async ({ page }) => {
  await openWith(page, ['a', 2])
  await drag(page, clipBox(page, 'a'), 80, 200)
  await drag(page, clipBox(page, 'a'), 80, 80)
  expect(await clips(page)).toMatchObject([{ start: 7 }])
  await undo(page)
  expect(await clips(page)).toMatchObject([{ start: 5 }])
  await undo(page)
  expect(await clips(page)).toMatchObject([{ start: 0 }])
})

test('Esc cancels a drag', async ({ page }) => {
  await openWith(page, ['a', 2])
  await grab(page, clipBox(page, 'a'), 80, 200)
  await expect(clipBox(page, 'a')).toHaveAccessibleName(/starts at 2\.2/)
  await page.keyboard.press('Escape')
  await expect(clipBox(page, 'a')).toHaveAccessibleName(/starts at 1\.1/)
  await page.mouse.move(900, 300)
  await page.mouse.up()
  expect(await clips(page)).toMatchObject([{ start: 0 }])
})

test('undo during a drag leaves nothing half done', async ({ page }) => {
  await openWith(page, ['a', 2])
  await grab(page, clipBox(page, 'a'), 80, 200)
  // Undoes the import, so the clip being dragged is gone.
  await undo(page)
  await page.mouse.move(700, 300)
  await page.mouse.up()
  expect(await clips(page)).toEqual([])
  await page.evaluate(
    async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().redo(),
    STUDIO,
  )
  await page.mouse.move(800, 300)
  expect(await clips(page)).toMatchObject([{ start: 0 }])
  await expect(clipBox(page, 'a')).toHaveAccessibleName(/starts at 1\.1/)
})

test('a drag ends if the button was released where the page could not see it', async ({ page }) => {
  await openWith(page, ['a', 2])
  await grab(page, clipBox(page, 'a'), 80, 200)
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', { clientX: 900, clientY: 200, buttons: 0 })))
  await expect(clipBox(page, 'a')).toHaveAccessibleName(/starts at 1\.1/)
  await page.mouse.up()
  expect(await clips(page)).toMatchObject([{ start: 0 }])
})

test('dragging to the edge scrolls', async ({ page }) => {
  await openWith(page, ['a', 2])
  const { x } = (await clipBox(page, 'a').boundingBox())!
  await grab(page, clipBox(page, 'a'), 80, page.viewportSize()!.width - 5 - 80 - x)
  await expect.poll(() => page.locator('.board').evaluate((e) => e.scrollLeft)).toBeGreaterThan(400)
  await page.mouse.up()
  expect((await clips(page))[0]!.start).toBeGreaterThan(34)
})

test('clicking a clip selects it without moving the playhead', async ({ page }) => {
  await openWith(page, ['a', 2], ['b', 2])
  await clipBox(page, 'b').click()
  await expect(clipBox(page, 'b')).toHaveAttribute('aria-selected', 'true')
  await expect(clipBox(page, 'a')).toHaveAttribute('aria-selected', 'false')
  await expect(position(page)).toHaveText(/^1\.1/)
  // An empty lane moves the playhead, to the nearest beat, and clears the selection.
  await page.getByRole('slider', { name: 'Playhead' }).click({ position: { x: 330, y: 60 } })
  await expect(position(page)).toHaveText('3.1  0:04.0')
  await expect(clipBox(page, 'b')).toHaveAttribute('aria-selected', 'false')
})

test('clicking the ruler over a scrolled clip moves the playhead', async ({ page }) => {
  await openWith(page, ['a', 10])
  for (let i = 0; i < 12; i++) await addTrack(page)
  await page.locator('.board').evaluate((e) => (e.scrollTop = 40))
  await page.locator('.ruler').click({ position: { x: 160, y: 15 } })
  await expect(position(page)).toHaveText(/^2\.1/)
  await expect(clipBox(page, 'a')).toHaveAttribute('aria-selected', 'false')
})

test('the clip on top is the one that gets dragged', async ({ page }) => {
  await openWith(page, ['a', 4], ['b', 2])
  await place(page, 1, 2, 0)
  // Both clips are under this point, 3 beats in.
  await drag(page, clipBox(page, 'a'), 3 * BEAT, 10 * BEAT)
  expect(await clips(page)).toMatchObject([
    { name: 'a.wav', start: 0 },
    { name: 'b.wav', start: 12 },
  ])
})

test('arrow keys move a focused clip, and holding one is a single undo step', async ({ page }) => {
  await openWith(page, ['a', 2], ['b', 2])
  await clipBox(page, 'a').focus()
  await expect(clipBox(page, 'a')).toHaveAttribute('aria-selected', 'true')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  expect(await clips(page)).toMatchObject([{ start: 2 }, { start: 0 }])
  await undo(page)
  expect(await clips(page)).toMatchObject([{ start: 0 }, { start: 0 }])
  await page.keyboard.press('ArrowDown')
  await expect(clipBox(page, 'a')).toBeFocused()
  expect(await clips(page)).toMatchObject([
    { name: 'b.wav', row: 1 },
    { name: 'a.wav', row: 1, start: 0 },
  ])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  expect(await clips(page)).toMatchObject([
    { name: 'a.wav', row: 0 },
    { name: 'b.wav', row: 1 },
  ])
})

test('snap is remembered', async ({ page }) => {
  await openWith(page, ['a', 2])
  await page.evaluate(
    async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().setSnap(4),
    STUDIO,
  )
  await saved(page)
  await page.reload()
  await expect(clipBox(page, 'a')).toBeVisible()
  await drag(page, clipBox(page, 'a'), 80, 100)
  expect(await clips(page)).toMatchObject([{ start: 4 }])
})

const seekBeat = (page: Page, beat: number) => page.locator('.ruler').click({ position: { x: beat * BEAT, y: 15 } })

test('split cuts the selected clip at the playhead', async ({ page }) => {
  await openWith(page, ['a', 4])
  await seekBeat(page, 2)
  await clipBox(page, 'a').click()
  await page.keyboard.press('s')
  expect(await clips(page)).toMatchObject([
    { start: 0, offset: 0, length: 1 },
    { start: 2, offset: 1, length: 3 },
  ])
  // The right part is now selected and focused, so arrows move it and it can be split again.
  await expect(clipBox(page, 'a').nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(clipBox(page, 'a').nth(1)).toBeFocused()
  await seekBeat(page, 5)
  await clipBox(page, 'a').nth(1).click()
  await button(page, 'Split').click()
  expect((await clips(page)).map((clip) => clip.start)).toEqual([0, 2, 5])
  await button(page, 'Undo').click()
  await button(page, 'Undo').click()
  expect(await clips(page)).toMatchObject([{ length: 4 }])
  await button(page, 'Redo').click()
  expect(await clips(page)).toHaveLength(2)
})

test('split is unavailable when the playhead is outside the clip, and follows playback', async ({ page }) => {
  await openWith(page, ['a', 4])
  await expect(button(page, 'Split')).toBeDisabled()
  await place(page, 0, 2, 0)
  await clipBox(page, 'a').click()
  await expect(button(page, 'Split')).toBeDisabled()
  await page.keyboard.press('s')
  expect(await clips(page)).toHaveLength(1)
  await button(page, 'Play').click()
  await expect(button(page, 'Split')).toBeEnabled()
})

test('duplicating twice makes a loop', async ({ page }) => {
  await openWith(page, ['a', 1.9])
  await clipBox(page, 'a').click()
  await page.keyboard.press('Control+d')
  await button(page, 'Duplicate').click()
  expect((await clips(page)).map((clip) => clip.start)).toEqual([0, 4, 8])
})

test('delete removes the clip, and undo brings it back', async ({ page }) => {
  await openWith(page, ['a', 2])
  await expect(button(page, 'Delete')).toBeDisabled()
  await clipBox(page, 'a').click()
  await page.keyboard.press('Delete')
  expect(await clips(page)).toEqual([])
  await expect(page.getByRole('slider', { name: 'Playhead' })).toBeFocused()
  await page.keyboard.press('Control+z')
  expect(await clips(page)).toHaveLength(1)
  await page.keyboard.press('Control+Shift+z')
  expect(await clips(page)).toEqual([])
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  expect(await clips(page)).toEqual([])
})

test('shortcuts leave text fields alone', async ({ page }) => {
  await openWith(page, ['a', 4])
  await seekBeat(page, 2)
  await clipBox(page, 'a').click()
  const name = page.getByLabel('Project name')
  await name.fill('Song')
  await name.press('Backspace')
  await name.press('s')
  await expect(name).toHaveValue('Sons')
  await name.press('Delete')
  await name.press('Control+z')
  expect(await clips(page)).toMatchObject([{ length: 4 }])
  await expect(clipOptions(page)).toHaveCount(1)
})

test('the snap menu changes where clips land', async ({ page }) => {
  await openWith(page, ['a', 2])
  await expect(page.getByLabel('Snap')).toHaveValue('1')
  await page.getByLabel('Snap').selectOption('Bar')
  await drag(page, clipBox(page, 'a'), 80, 100)
  expect(await clips(page)).toMatchObject([{ start: 4 }])
  await page.getByLabel('Snap').focus()
  await page.keyboard.press('Control+z')
  expect(await clips(page)).toMatchObject([{ start: 0 }])
  await page.keyboard.press('Control+y')
  await page.getByLabel('Snap').selectOption('Off')
  await drag(page, clipBox(page, 'a'), 80, 14)
  expect(await clips(page)).toMatchObject([{ start: 4.35 }])
})

test('space plays while a clip has focus', async ({ page }) => {
  await openWith(page, ['a', 4])
  await clipBox(page, 'a').focus()
  await page.keyboard.press('Space')
  await expect(button(page, 'Stop')).toBeVisible()
})

test('the edit bar fits a small window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await openWith(page, ['a', 2])
  const bar = page.getByRole('toolbar', { name: 'Edit' })
  expect(await bar.evaluate((e) => [e.scrollWidth - e.clientWidth, e.clientHeight <= 44])).toEqual([0, true])
})

for (const [snap, drift] of [
  ['1/4 beat', 5],
  ['Off', 6],
  ['Off', 12],
] as const) {
  test(`a track change that drifts ${drift} px keeps the timing with Snap at ${snap}`, async ({ page }) => {
    await openWith(page, ['a', 2], ['b', 2])
    await place(page, 0, 1.3, 0)
    await page.getByLabel('Snap').selectOption(snap)
    await drag(page, clipBox(page, 'a'), 80, drift, ROW)
    expect((await clips(page)).find((clip) => clip.name === 'a.wav')).toMatchObject({ row: 1, start: 1.3 })
  })
}

test('a clear sideways move while changing track still changes the timing', async ({ page }) => {
  await openWith(page, ['a', 2], ['b', 2])
  await drag(page, clipBox(page, 'a'), 80, BEAT, ROW)
  expect((await clips(page)).find((clip) => clip.name === 'a.wav')).toMatchObject({ row: 1, start: 1 })
})

test('undo during a drag ends the drag, and redo still works', async ({ page }) => {
  await openWith(page, ['a', 2])
  await place(page, 0, 10, 0)
  await grab(page, clipBox(page, 'a'), 80, 3 * BEAT)
  await page.keyboard.press('Control+z')
  await page.mouse.move(900, 300)
  await expect(clipBox(page, 'a')).toHaveAccessibleName(/starts at 1\.1/)
  await page.mouse.up()
  expect(await clips(page)).toMatchObject([{ start: 0 }])
  await page.keyboard.press('Control+Shift+z')
  expect(await clips(page)).toMatchObject([{ start: 10 }])
})

test('an import that finishes during a drag does not interrupt it', async ({ page }) => {
  await openWith(page, ['a', 2])
  const chooser = page.waitForEvent('filechooser')
  await button(page, 'Import audio').click()
  const files = await chooser
  await grab(page, clipBox(page, 'a'), 80, 2 * BEAT)
  await files.setFiles([tone('b.wav', 2)])
  await expect(clipBox(page, 'b')).toBeVisible()
  await expect(clipBox(page, 'a')).toHaveAccessibleName(/starts at 1\.3/)
  await page.mouse.up()
  expect(await clips(page)).toMatchObject([
    { name: 'a.wav', start: 2 },
    { name: 'b.wav', start: 0 },
  ])
})

test('undo with nothing to undo still ends a drag', async ({ page }) => {
  await openWith(page, ['a', 2])
  await saved(page)
  await page.reload()
  await expect(clipBox(page, 'a')).toBeVisible()
  await expect(button(page, 'Undo')).toBeDisabled()
  await grab(page, clipBox(page, 'a'), 80, 3 * BEAT)
  await page.keyboard.press('Control+z')
  await page.mouse.up()
  expect(await clips(page)).toMatchObject([{ start: 0 }])
})
