import { expect, test, type Page } from '@playwright/test'

/** A mono 16-bit WAV holding a quiet 220 Hz tone. */
function toneWav(seconds: number, rate = 8000): Buffer {
  const frames = seconds * rate
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + frames * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.sin((i / rate) * 220 * 2 * Math.PI) * 8000, 44 + i * 2)
  return wav
}

const tone = (name = 'tone.wav', seconds = 1) => ({ name, mimeType: 'audio/wav', buffer: toneWav(seconds) })
const broken = { name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio') }

async function importFiles(page: Page, files: ReturnType<typeof tone>[]) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Import audio' }).first().click()
  await (await chooser).setFiles(files)
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const position = (page: Page) => page.getByRole('timer', { name: 'Position' })

test('import, play, reload', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  await page.goto('/')
  await importFiles(page, [tone()])
  await expect(button(page, 'Remove tone')).toBeVisible()

  const start = await position(page).textContent()
  await button(page, 'Play').click()
  await expect(position(page)).not.toHaveText(start!)
  await button(page, 'Stop').click()
  await button(page, 'Back to start').click()
  await expect(position(page)).toHaveText(start!)

  await page.getByLabel('Tempo').fill('90')
  await page.getByLabel('Tempo').press('Enter')
  await page.getByLabel('Project name').fill('Demo')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()

  await expect(button(page, 'Remove tone')).toBeVisible()
  await expect(page.getByLabel('Tempo')).toHaveValue('90')
  await expect(page.getByLabel('Project name')).toHaveValue('Demo')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await button(page, 'Play').click()
  await expect(position(page)).not.toHaveText(start!)
  expect(problems).toEqual([])
})

test('a bad file is named in an alert and the good one still arrives', async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [broken, tone('kick.wav')])
  await expect(page.getByRole('alert')).toContainText('broken.mp3')
  await expect(button(page, 'Remove kick')).toBeVisible()
})

test('a second tab is told the project is open', async ({ page, context }) => {
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByText('open in another tab')).toBeVisible()
  await expect(button(second, 'Play')).toHaveCount(0)
})

test('leaving with unsaved work warns', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Project name').fill('Unsaved')
  const dialog = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const shown = await dialog
  expect(shown.type()).toBe('beforeunload')
  await shown.accept()
})

test('space toggles playback, except while typing', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(button(page, 'Stop')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(button(page, 'Play')).toBeVisible()
  await page.getByLabel('Project name').fill('My')
  await page.getByLabel('Project name').press('Space')
  await expect(page.getByLabel('Project name')).toHaveValue('My ')
  await expect(button(page, 'Play')).toBeVisible()
})

test('clicking the timeline moves the playhead', async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [tone('long.wav', 20)])
  await expect(button(page, 'Remove long')).toBeVisible()
  await page.getByRole('slider', { name: 'Playhead' }).click({ position: { x: 320, y: 60 } })
  await expect(position(page)).toHaveText(/^3\.1/)
})

test('removing a track asks first', async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [tone()])
  page.once('dialog', (d) => void d.dismiss())
  await button(page, 'Remove tone').click()
  await expect(button(page, 'Remove tone')).toBeVisible()
  page.once('dialog', (d) => void d.accept())
  await button(page, 'Remove tone').click()
  await expect(button(page, 'Remove tone')).toHaveCount(0)
})
