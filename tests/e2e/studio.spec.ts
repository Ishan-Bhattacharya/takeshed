import { expect, test, type Page } from '@playwright/test'
import { addTrack, button, importFiles, position, storedFiles, tone } from './helpers'

const broken = { name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio') }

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
  await page.locator('.ruler').click({ position: { x: 320, y: 15 } })
  await expect(position(page)).toHaveText(/^3\.1/)
})

test('removing a track needs no confirmation, because it can be undone', async ({ page }) => {
  let dialogs = 0
  page.on('dialog', (dialog) => {
    dialogs++
    void dialog.accept()
  })
  await page.goto('/')
  await importFiles(page, [tone()])
  await button(page, 'Remove tone').click()
  await expect(button(page, 'Remove tone')).toHaveCount(0)
  expect(dialogs).toBe(0)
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

test("a removed track's audio is kept for undo, and deleted on the next open", async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [tone('keep.wav'), tone('drop.wav')])
  await expect(button(page, 'Remove drop')).toBeVisible()
  await button(page, 'Remove drop').click()
  const inMemory = await page.evaluate(async () => {
    const path = '/src/app/useStudio.ts'
    const { getStudio } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')
    return getStudio().peaks.size
  })
  expect(inMemory).toBe(2)
  await page.waitForTimeout(600)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(button(page, 'Remove keep')).toBeVisible()
  await expect.poll(async () => Object.keys(await storedFiles(page)).length).toBe(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

/** Makes the browser report that it ran out of sound, as it does when the effects are too much for the computer. */
const reportGaps = (page: Page) =>
  page.evaluate(() => {
    const gaps = { underrunEvents: 0, underrunDuration: 0 }
    Object.defineProperty(AudioContext.prototype, 'playbackStats', { get: () => gaps, configurable: true })
    setInterval(() => {
      gaps.underrunEvents++
      gaps.underrunDuration += 0.05
    }, 50)
  })

test('gaps because the song is too heavy are explained, once', async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [tone('tone.wav', 5)])
  await expect(button(page, 'Remove tone')).toBeVisible()
  await reportGaps(page)
  await button(page, 'Play').click()
  await expect(page.getByRole('alert')).toContainText("computer can't keep up")
  await button(page, 'Dismiss').click()
  await page.waitForTimeout(500)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a note played by hand says so when the browser refuses to start sound', async ({ page }) => {
  await page.addInitScript(() => {
    AudioContext.prototype.resume = () => Promise.reject(new DOMException('no', 'InvalidStateError'))
    Object.defineProperty(AudioContext.prototype, 'state', { get: () => 'suspended' })
  })
  await page.goto('/')
  await addTrack(page, 'Synth')
  await page.locator('[data-pitch="60"]').click()
  await expect(page.getByRole('alert')).toContainText("Couldn't start audio")
})
