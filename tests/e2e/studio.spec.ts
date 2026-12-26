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

const boardScroll = (page: Page) => page.locator('.board').evaluate((e) => e.scrollLeft)

async function dropFiles(page: Page, files: ReturnType<typeof tone>[]) {
  const data = await page.evaluateHandle(
    (items) => {
      const transfer = new DataTransfer()
      for (const { name, bytes } of items) transfer.items.add(new File([new Uint8Array(bytes)], name))
      return transfer
    },
    files.map(({ name, buffer }) => ({ name, bytes: [...buffer] })),
  )
  await page.dispatchEvent('.studio', 'drop', { dataTransfer: data })
}

/** Makes every decode take a while, so tests can act during an import. */
const slowDecoding = (page: Page, ms: number) =>
  page.addInitScript((delay) => {
    const decode = AudioContext.prototype.decodeAudioData
    AudioContext.prototype.decodeAudioData = async function (data: ArrayBuffer) {
      await new Promise((resolve) => setTimeout(resolve, delay))
      return decode.call(this, data)
    }
  }, ms)

const storedFiles = (page: Page) =>
  page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('assets', { create: true })
    const names: string[] = []
    for await (const name of (directory as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name)
    return names.length
  })

test('seeking brings the playhead back into view', async ({ page }) => {
  await page.goto('/')
  const playhead = page.getByRole('slider', { name: 'Playhead' })
  await playhead.focus()
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowRight')
  expect(await boardScroll(page)).toBeGreaterThan(1300)
  await page.locator('.board').evaluate((e) => (e.scrollLeft = 4000))
  await button(page, 'Back to start').click()
  await expect.poll(() => boardScroll(page)).toBe(0)
})

test('the view follows playback even after a stall, but not after scrolling away', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Tempo').fill('240')
  await page.getByLabel('Tempo').press('Enter')
  const playhead = page.getByRole('slider', { name: 'Playhead' })
  // Beat 24 of about 26 visible; 160 px per second at this tempo.
  await playhead.click({ position: { x: 960, y: 60 } })
  const parked = await position(page).textContent()
  await button(page, 'Play').click()
  // The stall only counts once audio is really running.
  await expect(position(page)).not.toHaveText(parked!)
  await page.evaluate(() => {
    const until = performance.now() + 1200
    while (performance.now() < until);
  })
  await expect.poll(() => boardScroll(page)).toBeGreaterThan(900)
  await page.locator('.board').evaluate((e) => (e.scrollLeft = 3000))
  await page.waitForTimeout(300)
  expect(await boardScroll(page)).toBe(3000)
})

test('space presses a button reached by keyboard, and plays after a mouse click', async ({ page }) => {
  await page.goto('/')
  const metronome = button(page, 'Metronome')
  await page.getByLabel('Tempo').focus()
  await page.keyboard.press('Tab')
  await expect(metronome).toBeFocused()
  await page.keyboard.press('Space')
  await expect(metronome).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Play')).toBeVisible()
  await metronome.click()
  await page.keyboard.press('Space')
  await expect(button(page, 'Stop')).toBeVisible()
  await expect(metronome).toHaveAttribute('aria-pressed', 'false')
})

test('stepping the tempo applies and saves without leaving the field', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Tempo').focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp')
  await expect(page.getByLabel('Tempo')).toHaveValue('125')
  await page.waitForTimeout(700)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Tempo')).toHaveValue('125')
})

test('files dropped during an import wait their turn', async ({ page }) => {
  await slowDecoding(page, 400)
  await page.goto('/')
  await importFiles(page, [tone('first.wav')])
  await dropFiles(page, [tone('second.wav')])
  await expect(button(page, 'Remove first')).toBeVisible()
  await expect(button(page, 'Remove second')).toBeVisible()
})

test('tracks appear one by one, and leaving mid-import warns', async ({ page }) => {
  await slowDecoding(page, 1000)
  await page.goto('/')
  await importFiles(page, [tone('one.wav'), tone('two.wav'), tone('three.wav')])
  await expect(button(page, 'Remove one')).toBeVisible()
  await expect(button(page, 'Remove three')).toHaveCount(0)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  const dialog = page.waitForEvent('dialog', { timeout: 3000 })
  await page.close({ runBeforeUnload: true })
  await (await dialog).accept()
})

test('removing a track frees its memory now and its storage on the next open', async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [tone('keep.wav'), tone('drop.wav')])
  await expect(button(page, 'Remove drop')).toBeVisible()
  page.once('dialog', (d) => void d.accept())
  await button(page, 'Remove drop').click()
  const inMemory = await page.evaluate(async () => {
    const path = '/src/app/useStudio.ts'
    const { getStudio } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')
    return getStudio().buffers.size
  })
  expect(inMemory).toBe(1)
  await page.waitForTimeout(600)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(button(page, 'Remove keep')).toBeVisible()
  await expect.poll(() => storedFiles(page)).toBe(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
})
