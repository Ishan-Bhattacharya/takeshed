import { expect, test, type Page } from '@playwright/test'
import type { NoteClip } from '../../src/model/notes'
import { addTrack, button, clipOptions, fakeMicrophone, importFiles, position, tone } from './helpers'

test.use({ launchOptions: fakeMicrophone() })

const STUDIO = '/src/app/useStudio.ts'
type StudioModule = typeof import('../../src/app/useStudio')
const BEAT = 40
const ROW = 88

const noteClips = (page: Page) =>
  page.evaluate(async (path) => {
    const { project } = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState()
    return project.tracks.flatMap((track, row) =>
      (track.clips as NoteClip[]).map((clip) => ({ row, start: clip.startBeat, length: clip.lengthBeats })),
    )
  }, STUDIO)
const notesPanel = (page: Page) => page.getByRole('region', { name: 'Notes' })
const lane = async (page: Page, row: number, beat: number) => {
  const box = (await page.locator('.timeline').boundingBox())!
  return { x: box.x + beat * BEAT, y: box.y + 34 + row * ROW + ROW / 2 }
}

test.beforeEach(({ page }) => page.goto('/'))

test('adding drums or synth gives a clip ready to edit', async ({ page }) => {
  await addTrack(page, 'Drums')
  await expect(button(page, 'Remove Drums')).toBeVisible()
  await expect(button(page, 'Arm Drums')).toHaveCount(0)
  await expect(clipOptions(page)).toHaveAccessibleName('Drums, 1 bar pattern, starts at 1.1, lasts 1 bar')
  await expect(clipOptions(page)).toHaveAttribute('aria-selected', 'true')
  await expect(notesPanel(page)).toContainText('Drums')
  await expect(notesPanel(page).getByLabel('Kit')).toHaveValue('dry')

  await page.locator('.ruler').click({ position: { x: 9 * BEAT, y: 5 } })
  await addTrack(page, 'Synth')
  await addTrack(page, 'Synth')
  await expect(clipOptions(page).nth(1)).toHaveAccessibleName('Synth, 1 bar pattern, starts at 3.1, lasts 1 bar')
  await expect(button(page, 'Remove Synth 2')).toBeVisible()
  await expect(notesPanel(page).getByLabel('Sound')).toHaveValue('keys')
  // Track and clip are one step.
  await button(page, 'Undo').click()
  await expect(clipOptions(page)).toHaveCount(2)
  await expect(button(page, 'Remove Synth 2')).toHaveCount(0)
})

test('the Add track menu works from the keyboard', async ({ page }) => {
  await button(page, 'Add track').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Audio' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('menuitem', { name: 'Synth' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(button(page, 'Add track')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(button(page, 'Remove Drums')).toBeVisible()
  await button(page, 'Add track').click()
  await page.locator('.wordmark').click()
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test('double-click and New clip add clips', async ({ page }) => {
  await addTrack(page, 'Drums')
  const at = await lane(page, 0, 9.5)
  await page.mouse.dblclick(at.x, at.y)
  expect(await noteClips(page)).toEqual([
    { row: 0, start: 0, length: 4 },
    { row: 0, start: 8, length: 4 },
  ])
  // The playhead is in bar 3 now, which is taken.
  await notesPanel(page).getByRole('button', { name: 'New clip' }).click()
  expect((await noteClips(page)).at(-1)).toEqual({ row: 0, start: 12, length: 4 })
  await addTrack(page)
  const audio = await lane(page, 1, 3)
  await page.mouse.dblclick(audio.x, audio.y)
  expect(await noteClips(page)).toHaveLength(3)
})

test('a clip added beside another fits the space', async ({ page }) => {
  await addTrack(page, 'Drums')
  const from = await lane(page, 0, 2)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 2 * BEAT, from.y, { steps: 5 })
  await page.mouse.up()
  const at = await lane(page, 0, 1)
  await page.mouse.dblclick(at.x, at.y)
  expect(await noteClips(page)).toEqual([
    { row: 0, start: 2, length: 4 },
    { row: 0, start: 0, length: 2 },
  ])
})

test('dragging the right edge repeats the pattern', async ({ page }) => {
  await addTrack(page, 'Drums')
  const at = await lane(page, 0, 4)
  await page.mouse.move(at.x - 3, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 12 * BEAT, at.y, { steps: 8 })
  await page.mouse.up()
  await expect(clipOptions(page)).toHaveAccessibleName('Drums, 1 bar pattern, starts at 1.1, lasts 4 bars')
  await page.getByRole('toolbar', { name: 'Edit' }).getByRole('button', { name: 'Duplicate' }).click()
  expect(await noteClips(page)).toEqual([
    { row: 0, start: 0, length: 16 },
    { row: 0, start: 16, length: 16 },
  ])
})

test('a clip will not move onto another kind of track', async ({ page }) => {
  await addTrack(page, 'Drums')
  await addTrack(page, 'Synth')
  await addTrack(page, 'Drums')
  const [from, to] = [await lane(page, 0, 2), await lane(page, 1, 6)]
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  expect(await noteClips(page)).toEqual([0, 1, 2].map((row) => ({ row, start: 0, length: 4 })))
  // The keyboard passes over it.
  await clipOptions(page).first().press('ArrowDown')
  expect(await noteClips(page)).toEqual([1, 2, 2].map((row) => ({ row, start: 0, length: 4 })))
})

test('the editor stays open when the playhead is moved', async ({ page }) => {
  await addTrack(page, 'Drums')
  await page.locator('.ruler').click({ position: { x: 6 * BEAT, y: 5 } })
  await expect(clipOptions(page)).toHaveAttribute('aria-selected', 'false')
  await expect(notesPanel(page)).toContainText('Clip at bar 1')
  await addTrack(page)
  await button(page, 'Track 2').click()
  await expect(notesPanel(page)).toContainText('Choose a drum or synth track to edit its notes.')
})

test('a longer pattern makes a one-pattern clip longer too', async ({ page }) => {
  await addTrack(page, 'Synth')
  await notesPanel(page).getByRole('combobox', { name: 'Pattern' }).selectOption('2')
  await expect(clipOptions(page)).toHaveAccessibleName('Synth, 2 bar pattern, starts at 1.1, lasts 2 bars')
  await notesPanel(page).getByRole('combobox', { name: 'Pattern' }).selectOption('1')
  await expect(clipOptions(page)).toHaveAccessibleName('Synth, 1 bar pattern, starts at 1.1, lasts 2 bars')
})

test('instrument tracks mix, mute, solo and take effects', async ({ page }) => {
  await addTrack(page, 'Drums')
  await button(page, 'Mute Drums').click()
  await button(page, 'Solo Drums').click()
  await button(page, 'Effects').click()
  await page.getByRole('button', { name: 'Echo', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Echo', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Mixer').click()
  await expect(page.getByRole('region', { name: 'Mixer' })).toContainText('Drums')
})

test('they are saved, and removing one can be undone', async ({ page }) => {
  await addTrack(page, 'Synth')
  await notesPanel(page).getByLabel('Sound').selectOption('pad')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(clipOptions(page)).toHaveCount(1)
  await button(page, 'Synth').click()
  await expect(notesPanel(page).getByLabel('Sound')).toHaveValue('pad')
  await button(page, 'Remove Synth').click()
  await expect(clipOptions(page)).toHaveCount(0)
  await button(page, 'Undo').click()
  await button(page, 'Synth').click()
  await expect(notesPanel(page).getByLabel('Sound')).toHaveValue('pad')
})

test('Record beside an instrument track makes a new audio track', async ({ page }) => {
  await addTrack(page, 'Drums')
  await button(page, 'Record').click()
  await expect(page.getByRole('status', { name: 'Recording status' })).toContainText('Recording', { timeout: 10_000 })
  await expect(notesPanel(page).getByLabel('Kit')).toBeDisabled()
  await page.waitForTimeout(500)
  await button(page, 'Record').click()
  await expect(button(page, 'Remove Recording 1')).toBeVisible()
  await expect(clipOptions(page)).toHaveCount(2)
})

test('audio still imports beside instruments', async ({ page }) => {
  await addTrack(page, 'Drums')
  await importFiles(page, [tone('riff.wav', 2)])
  await expect(button(page, 'Arm riff')).toBeVisible()
  await expect(position(page)).toBeVisible()
})

for (const [width, height] of [[1024, 768], [1440, 900]] as const) {
  test(`the board and drawer fit at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    for (const kind of ['Drums', 'Synth'] as const) {
      await addTrack(page, kind)
      const [board, panel] = [(await page.locator('.board').boundingBox())!, (await notesPanel(page).boundingBox())!]
      expect(board.height).toBeGreaterThanOrEqual(280)
      expect(panel.height).toBeLessThanOrEqual(320)
      expect(panel.y + panel.height).toBeLessThanOrEqual(height)
      expect(await notesPanel(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
    }
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
  })
}
