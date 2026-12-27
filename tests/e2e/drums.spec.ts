import { expect, test, type Page } from '@playwright/test'
import type { NoteClip } from '../../src/model/notes'
import { addTrack, button, clipOptions, expectSilence, forgetTape, heard, heardStarts, openTaped, withMicrophone } from './helpers'

test.use(withMicrophone)

const STUDIO = '/src/app/useStudio.ts'
type StudioModule = typeof import('../../src/app/useStudio')

const notesPanel = (page: Page) => page.getByRole('region', { name: 'Notes' })
const cell = (page: Page, sound: string, step: number, bar?: number) =>
  notesPanel(page).getByRole('gridcell', { name: new RegExp(`^${sound}, ${bar ? `bar ${bar}, ` : ''}step ${step}, `) })
const notes = (page: Page) =>
  page.evaluate(async (path) => {
    const { project } = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState()
    const clip = project.tracks[0]!.clips[0] as NoteClip
    return clip.pattern.notes.map(({ pitch, beat, velocity }) => [pitch, beat, velocity]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!)
  }, STUDIO)
const position = (page: Page) =>
  page.evaluate(async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().transport.positionSec, STUDIO)
const playUntil = async (page: Page, sec: number) => expect.poll(() => position(page), { intervals: [50], timeout: 15_000 }).toBeGreaterThan(sec)

test.beforeEach(async ({ page }) => {
  await openTaped(page)
  await addTrack(page, 'Drums')
})

test('clicking steps makes a beat that plays on time', async ({ page }) => {
  for (const step of [1, 4, 9, 14]) await cell(page, 'Rim', step).click()
  await expect(cell(page, 'Rim', 4)).toHaveAccessibleName('Rim, step 4, on')
  await expectSilence(page)
  await page.keyboard.press('Space')
  await playUntil(page, 2)
  const wanted = [0, 3, 8, 13].map((steps) => steps * 0.125)
  const starts = (await heardStarts(page)).filter(({ sec }) => sec > -0.01 && sec < 1.9)
  expect(starts).toHaveLength(4)
  starts.forEach(({ sec }, i) => expect(Math.abs(sec - wanted[i]!)).toBeLessThan(0.001))
})

test('a slow redraw after pressing Play does not hold up the first beat', async ({ page }) => {
  await cell(page, 'Rim', 1).click()
  await page.evaluate(async (path) => {
    const studio = ((await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')).getStudio()
    let isDone = false
    studio.subscribe(() => {
      if (isDone || !studio.getState().isPlaying) return
      isDone = true
      for (const end = performance.now() + 150; performance.now() < end; );
    })
  }, '/src/app/useStudio.ts')
  await expectSilence(page)
  await button(page, 'Play').click()
  await playUntil(page, 1)
  // Before that came the sound of clicking the step.
  const [first] = (await heardStarts(page)).filter(({ sec }) => sec > -0.01)
  expect(Math.abs(first!.sec)).toBeLessThan(0.001)
})

test('sounds that take a while to make do not hold up the first beat', async ({ page }) => {
  await cell(page, 'Rim', 1).click()
  await page.evaluate(async (path) => {
    const { Sounds } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/engine/sounds')
    const { drum } = Sounds.prototype
    let isDone = false
    Sounds.prototype.drum = function (...args) {
      if (!isDone) for (const end = performance.now() + 150; performance.now() < end; );
      isDone = true
      return drum.apply(this, args)
    }
  }, '/src/engine/sounds.ts')
  await expectSilence(page)
  await button(page, 'Play').click()
  await playUntil(page, 1)
  const [first] = (await heardStarts(page)).filter(({ sec }) => sec > -0.01)
  expect(Math.abs(first!.sec)).toBeLessThan(0.001)
})

test('a painted row is one undo step, and painting starts by switching off if the first step was on', async ({ page }) => {
  const paint = async (from: number, to: number) => {
    await cell(page, 'Closed hat', from).hover()
    await page.mouse.down()
    // A quick hand skips over most of the steps.
    await cell(page, 'Closed hat', to).hover()
    await page.mouse.up()
  }
  await paint(1, 16)
  expect(await notes(page)).toEqual(Array.from({ length: 16 }, (_, i) => [3, i / 4, 0.7]))
  await paint(9, 12)
  expect(await notes(page)).toHaveLength(12)
  await button(page, 'Undo').click()
  expect(await notes(page)).toHaveLength(16)
  await button(page, 'Undo').click()
  expect(await notes(page)).toEqual([])
  await expect(clipOptions(page)).toHaveCount(1)
})

test('Shift+click accents, and an accent is louder', async ({ page }) => {
  await cell(page, 'Rim', 1).click()
  await cell(page, 'Rim', 9).click({ modifiers: ['Shift'] })
  await expect(cell(page, 'Rim', 9)).toHaveAccessibleName('Rim, step 9, accented')
  await expectSilence(page)
  await page.keyboard.press('Space')
  await playUntil(page, 1.5)
  const [normal, accent] = (await heardStarts(page)).filter(({ sec }) => sec > -0.01)
  expect(accent!.peak / normal!.peak).toBeCloseTo(0.7 ** -1.5, 1)
  await page.keyboard.press('Space')
  await cell(page, 'Rim', 9).click({ modifiers: ['Shift'] })
  await expect(cell(page, 'Rim', 9)).toHaveAccessibleName('Rim, step 9, on')
  await cell(page, 'Rim', 9).click()
  await expect(cell(page, 'Rim', 9)).toHaveAccessibleName('Rim, step 9, off')
})

test('steps changed while playing are heard without a gap', async ({ page }) => {
  for (const step of [1, 5, 9, 13]) await cell(page, 'Rim', step).click()
  await page.locator('.clip .trim[data-part="end"]').hover()
  await page.mouse.down()
  await page.mouse.move(1000, 250, { steps: 4 })
  await page.mouse.up()
  await page.locator('.timeline').focus()
  await expectSilence(page)
  await page.keyboard.press('Space')
  await playUntil(page, 0.6)
  await cell(page, 'Rim', 3).click()
  await notesPanel(page).getByLabel('Kit').selectOption('crisp')
  await notesPanel(page).getByLabel('Kit').selectOption('dry')
  await playUntil(page, 4.6)
  const starts = (await heardStarts(page)).map(({ sec }) => sec).filter((sec) => sec > -0.01 && sec < 4.4)
  for (let beat = 0; beat < 8; beat++) expect(starts.some((sec) => Math.abs(sec - beat / 2) < 0.001)).toBe(true)
  expect(starts.some((sec) => Math.abs(sec - 2.25) < 0.001)).toBe(true)
  expect(starts.some((sec) => Math.abs(sec - 4.25) < 0.001)).toBe(true)
})

test('the keyboard alone can make a beat', async ({ page }) => {
  await notesPanel(page).getByRole('button', { name: 'Play with keyboard' }).focus()
  await page.keyboard.press('Tab')
  await expect(cell(page, 'Kick', 1)).toBeFocused()
  await page.keyboard.press('Enter')
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'Shift+Enter']) await page.keyboard.press(key)
  await expect(cell(page, 'Snare', 3)).toBeFocused()
  expect(await notes(page)).toEqual([[0, 0, 0.7], [1, 0.5, 1]])
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowLeft')
  await expect(notesPanel(page).getByRole('rowheader', { name: 'Snare' })).toBeFocused()
  await forgetTape(page)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await heard(page)).peak).toBeGreaterThan(0.05)
  // One stop, so Tab leaves the grid.
  await page.keyboard.press('Tab')
  await expect(notesPanel(page).getByRole('grid').locator(':focus')).toHaveCount(0)
})

test('Delete, S and Space in the grid never remove or split the clip', async ({ page }) => {
  await page.locator('.ruler').click({ position: { x: 80, y: 5 } })
  await clipOptions(page).click()
  await cell(page, 'Kick', 1).click()
  await page.keyboard.press('Delete')
  expect(await notes(page)).toEqual([])
  for (const key of ['Delete', 'Backspace', 's']) await page.keyboard.press(key)
  await expect(clipOptions(page)).toHaveCount(1)
  await expect(clipOptions(page)).toHaveAccessibleName(/lasts 1 bar$/)
  await page.keyboard.press('Space')
  await expect(button(page, 'Stop')).toBeVisible()
  expect(await notes(page)).toEqual([])
  await page.keyboard.press('Space')
  await expect(button(page, 'Play')).toBeVisible()
})

test('two and four bar patterns, and shortening one', async ({ page }) => {
  await cell(page, 'Kick', 1).click()
  await expect(notesPanel(page).getByRole('combobox', { name: 'Pattern' }).getByRole('option')).toHaveText(['1 bar', '2 bars', '4 bars'])
  await notesPanel(page).getByRole('combobox', { name: 'Pattern' }).selectOption('4')
  await notesPanel(page).getByRole('button', { name: 'Bar 3' }).click()
  await cell(page, 'Snare', 5, 3).click()
  await cell(page, 'Snare', 16, 3).focus()
  await page.keyboard.press('ArrowRight')
  await expect(cell(page, 'Snare', 1, 4)).toBeFocused()
  await page.keyboard.press('Enter')
  expect(await notes(page)).toEqual([[0, 0, 0.7], [1, 9, 0.7], [1, 12, 0.7]])
  await notesPanel(page).getByRole('combobox', { name: 'Pattern' }).selectOption('1')
  expect(await notes(page)).toEqual([[0, 0, 0.7]])
  await expect(cell(page, 'Kick', 1)).toHaveAccessibleName('Kick, step 1, on')
  await button(page, 'Undo').click()
  expect(await notes(page)).toHaveLength(3)
})

test('changing the kit changes the sound, and is saved', async ({ page }) => {
  const kick = async () => {
    await forgetTape(page)
    await notesPanel(page).getByRole('rowheader', { name: 'Kick' }).click()
    await page.waitForTimeout(700)
    return heard(page)
  }
  const dry = await kick()
  await notesPanel(page).getByLabel('Kit').selectOption('crisp')
  const crisp = await kick()
  expect(dry.peak).toBeGreaterThan(0.05)
  expect(crisp.peak).toBeGreaterThan(0.05)
  expect(Math.abs(crisp.crossingsPerSec / dry.crossingsPerSec - 1)).toBeGreaterThan(0.05)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await button(page, 'Drums').click()
  await expect(notesPanel(page).getByLabel('Kit')).toHaveValue('crisp')
})

test('undo during a paint, or a take starting, ends it', async ({ page }) => {
  await cell(page, 'Kick', 1).click()
  await cell(page, 'Snare', 1).hover()
  await page.mouse.down()
  await cell(page, 'Snare', 4).hover()
  await page.keyboard.press('Control+z')
  await cell(page, 'Snare', 8).hover()
  await page.mouse.up()
  expect(await notes(page)).toEqual([[0, 0, 0.7]])
  await button(page, 'Record').click()
  await cell(page, 'Kick', 5).click({ force: true })
  expect(await notes(page)).toEqual([[0, 0, 0.7]])
  await button(page, 'Record').click()
})

test('the playing step is marked', async ({ page }) => {
  await page.keyboard.press('Space')
  await expect(notesPanel(page).locator('.playing').first()).toBeAttached()
  await page.keyboard.press('Space')
  await expect(notesPanel(page).locator('.playing')).toHaveCount(0)
})
