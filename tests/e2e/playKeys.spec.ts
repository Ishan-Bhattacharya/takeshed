import { expect, test, type Page } from '@playwright/test'
import type { NoteClip } from '../../src/model/notes'
import { addTrack, button, clipOptions, forgetTape, heard, tapeOutput, withMicrophone } from './helpers'

test.use(withMicrophone)

const STUDIO = '/src/app/useStudio.ts'
type StudioModule = typeof import('../../src/app/useStudio')

const panel = (page: Page) => page.getByRole('region', { name: 'Notes' })
const keysSwitch = (page: Page) => panel(page).getByRole('button', { name: 'Play with keyboard' })
const noteCount = (page: Page) =>
  page.evaluate(async (path) => {
    const { project } = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState()
    return project.tracks.flatMap((track) => track.clips as NoteClip[]).reduce((sum, clip) => sum + clip.pattern.notes.length, 0)
  }, STUDIO)
/** The loudest sample in the next moment. */
const levelNow = async (page: Page, ms = 150) => {
  await forgetTape(page)
  await page.waitForTimeout(ms)
  return (await heard(page)).peak
}
const expectSilence = (page: Page) => expect.poll(() => levelNow(page), { timeout: 5000 }).toBeLessThan(0.0001)

test.beforeEach(async ({ page }) => {
  await tapeOutput(page)
  await page.goto('/')
})

test('a held note has no bump where its pieces meet', async ({ page }) => {
  await addTrack(page, 'Synth')
  await panel(page).getByRole('combobox', { name: 'Sound' }).selectOption('organ')
  await keysSwitch(page).click()
  await forgetTape(page)
  await page.keyboard.down('a')
  await page.waitForTimeout(1200)
  // The loudest sample in each 1/40 s of an organ note, which should all be alike.
  const levels = await page.evaluate(() => {
    const { tape } = window as unknown as { tape: { samples: Float32Array }[] }
    const samples = tape.flatMap((block) => [...block.samples])
    const from = samples.findIndex((x) => Math.abs(x) > 0.001) + 2400
    return Array.from({ length: Math.floor((samples.length - from) / 1200) }, (_, i) =>
      samples.slice(from + i * 1200, from + (i + 1) * 1200).reduce((most, x) => Math.max(most, Math.abs(x)), 0),
    )
  })
  await page.keyboard.up('a')
  expect(levels.length).toBeGreaterThan(30)
  const usual = [...levels].sort((a, b) => a - b)[Math.floor(levels.length / 2)]!
  expect(Math.max(...levels) / usual).toBeLessThan(1.1)
})

test('letters play the selected instrument, and stop when let go', async ({ page }) => {
  await addTrack(page, 'Synth')
  await panel(page).getByRole('combobox', { name: 'Sound' }).selectOption('organ')
  await keysSwitch(page).click()
  await expect(keysSwitch(page)).toHaveAttribute('aria-pressed', 'true')
  const pitch = async () => {
    await page.waitForTimeout(150)
    await forgetTape(page)
    await page.waitForTimeout(300)
    return (await heard(page)).crossingsPerSec
  }
  await page.keyboard.down('a')
  const low = await pitch()
  expect(low).toBeGreaterThan(0)
  await page.keyboard.up('a')
  await expectSilence(page)
  await page.keyboard.press('x')
  await page.keyboard.down('a')
  expect((await pitch()) / low).toBeCloseTo(2, 1)
  // The octave can change while a note is held, and the note still stops.
  await page.keyboard.press('z')
  await page.keyboard.up('a')
  await expectSilence(page)
  expect(await noteCount(page)).toBe(0)

  await addTrack(page, 'Drums')
  // It stays on for the next track.
  await expect(keysSwitch(page)).toHaveAttribute('aria-pressed', 'true')
  await forgetTape(page)
  await page.keyboard.press('s')
  await expect.poll(async () => (await heard(page)).peak).toBeGreaterThan(0.05)
  await button(page, 'Mute Drums').click()
  await page.waitForTimeout(800)
  await forgetTape(page)
  await page.keyboard.press('s')
  await page.waitForTimeout(200)
  expect((await heard(page)).peak).toBeLessThan(0.0001)
})

test('R and S do not record or split while the switch is on', async ({ page }) => {
  await addTrack(page, 'Drums')
  await page.locator('.ruler').click({ position: { x: 80, y: 5 } })
  await clipOptions(page).click()
  await keysSwitch(page).click()
  for (const key of ['r', 's']) await page.keyboard.press(key)
  await expect(clipOptions(page)).toHaveCount(1)
  await expect(button(page, 'Record')).toHaveAttribute('aria-pressed', 'false')
  // The rest still works.
  await page.keyboard.press('Space')
  await expect(button(page, 'Stop')).toBeVisible()
  await page.keyboard.press('Space')
  await page.keyboard.press('Control+d')
  await expect(clipOptions(page)).toHaveCount(2)
  await page.keyboard.press('Control+z')
  await expect(clipOptions(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(keysSwitch(page)).toHaveAttribute('aria-pressed', 'false')
  await clipOptions(page).click({ position: { x: 20, y: 30 } })
  await page.keyboard.press('s')
  await expect(clipOptions(page)).toHaveCount(2)
})

const endings: [string, (page: Page) => Promise<unknown>][] = [
  ['losing focus', (page) => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
  ['closing the drawer', (page) => button(page, 'Notes').click()],
  ['removing the track', (page) => button(page, 'Remove Synth').click()],
  ['choosing another track', (page) => button(page, 'Track 2').click()],
  ['turning the switch off', (page) => keysSwitch(page).click()],
]
for (const [name, end] of endings) {
  test(`${name} stops held notes`, async ({ page }) => {
    await addTrack(page, 'Synth')
    await addTrack(page)
    await button(page, 'Synth').click()
    await panel(page).getByRole('combobox', { name: 'Sound' }).selectOption('organ')
    await keysSwitch(page).click()
    await page.keyboard.down('d')
    await expect.poll(() => levelNow(page)).toBeGreaterThan(0.02)
    await end(page)
    await expectSilence(page)
    await page.keyboard.up('d')
  })
}

test('letters go on playing after a sound or a kit is chosen', async ({ page }) => {
  await addTrack(page, 'Synth')
  await keysSwitch(page).click()
  const sound = panel(page).getByRole('combobox', { name: 'Sound' })
  await sound.selectOption('lead')
  await sound.focus()
  await forgetTape(page)
  await page.keyboard.press('k', { delay: 200 })
  expect((await heard(page)).peak).toBeGreaterThan(0.02)
  await expect(sound).toHaveValue('lead')
})

test('the switch stays on for another clip, and for a track without clips', async ({ page }) => {
  await addTrack(page, 'Synth')
  await keysSwitch(page).click()
  await page.keyboard.press('x')
  await page.locator('.ruler').click({ position: { x: 80, y: 5 } })
  await panel(page).getByRole('button', { name: 'New clip' }).click()
  await expect(clipOptions(page)).toHaveCount(2)
  await clipOptions(page).first().click({ position: { x: 20, y: 30 } })
  await page.keyboard.press('s')
  await expect(clipOptions(page)).toHaveCount(2)
  await expect(keysSwitch(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page)).toContainText('from C5')
  for (let left = 1; left >= 0; left--) {
    await clipOptions(page).first().click({ position: { x: 20, y: 30 } })
    await page.keyboard.press('Delete')
    await expect(clipOptions(page)).toHaveCount(left)
  }
  await expect(keysSwitch(page)).toHaveAttribute('aria-pressed', 'true')
  await forgetTape(page)
  await page.keyboard.press('a', { delay: 200 })
  expect((await heard(page)).peak).toBeGreaterThan(0.02)
})

test('typing a project name plays nothing', async ({ page }) => {
  await addTrack(page, 'Drums')
  await keysSwitch(page).click()
  await forgetTape(page)
  const name = page.getByRole('textbox', { name: 'Project name' })
  await name.fill('')
  await name.pressSequentially('dash')
  await expect(name).toHaveValue('dash')
  expect(await levelNow(page)).toBeLessThan(0.0001)
})
