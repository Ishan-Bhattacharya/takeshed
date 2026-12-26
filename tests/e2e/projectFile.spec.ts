import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { addTrack, button, debuggerFor, importFiles, storedFiles, tone } from './helpers'

const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible()
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Projects' })
const nameField = (page: Page) => page.getByLabel('Project name')

async function song(page: Page) {
  await page.goto('/')
  await importFiles(page, [tone('riff.wav', 2)])
  await expect(button(page, 'Remove riff')).toBeVisible()
  await addTrack(page, 'Drums')
  await page.getByRole('gridcell', { name: /^Kick, step 1, / }).click()
  await nameField(page).fill('Song: "one"')
  await saved(page)
}
async function saveFile(page: Page) {
  await button(page, 'Projects').click()
  const download = page.waitForEvent('download')
  await dialog(page).getByRole('button', { name: 'Save as a file' }).click()
  const file = await download
  await page.keyboard.press('Escape')
  return { name: file.suggestedFilename(), bytes: readFileSync((await file.path())!) }
}
async function openFile(page: Page, buffer: Buffer, name = 'shared.takeshed') {
  await button(page, 'Projects').click()
  await dialog(page).locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
}
async function exportSong(page: Page) {
  await button(page, 'Export').click()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click()
  const bytes = readFileSync((await (await download).path())!)
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  return bytes
}

test('saved, deleted and opened again, a project exports the same sound', async ({ page }) => {
  await song(page)
  const before = await exportSong(page)
  const file = await saveFile(page)
  expect(file.name).toBe('Song one.takeshed')
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'Delete Song' }).click()
  await dialog(page).getByRole('button', { name: 'Delete project' }).click()
  await expect(nameField(page)).toHaveValue('Untitled')
  // The browser may still be copying the audio into the file, so it goes only after a while.
  await expect(button(page, 'Play')).toBeVisible()
  expect(Object.keys(await storedFiles(page))).toHaveLength(1)
  await page.evaluate(() => {
    const later = Date.now() + 24 * 3600_000
    Date.now = () => later
  })
  await page.addInitScript(() => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 24 * 3600_000
  })
  await page.reload()
  await expect.poll(() => storedFiles(page).catch(() => null)).toEqual({})
  await openFile(page, file.bytes)
  await expect(nameField(page)).toHaveValue('Song: "one"')
  await expect(button(page, 'Remove riff')).toBeVisible()
  expect((await exportSong(page)).equals(before)).toBe(true)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('opening a file twice makes two projects, and leaves the open one alone', async ({ page }) => {
  await song(page)
  const { bytes } = await saveFile(page)
  await nameField(page).fill('Mine')
  await saved(page)
  for (let i = 0; i < 2; i++) {
    await openFile(page, bytes)
    await expect(nameField(page)).toHaveValue('Song: "one"')
    // Reading fails while the page reloads.
    await expect.poll(async () => Object.keys(await storedFiles(page).catch(() => ({}))).length).toBe(i + 2)
  }
  await button(page, 'Projects').click()
  await expect(dialog(page).getByRole('listitem')).toHaveCount(3)
})

test('a damaged file leaves everything as it was', async ({ page }) => {
  await song(page)
  const { bytes } = await saveFile(page)
  const before = await storedFiles(page)
  const wrongSound = Buffer.from(bytes)
  // The WAV's sample format, just after its "fmt " label.
  wrongSound[wrongSound.indexOf('WAVEfmt ') + 12] = 1
  for (const damaged of [bytes.subarray(0, bytes.length / 2), Buffer.from('not a project'), wrongSound]) {
    await openFile(page, damaged)
    await expect(page.getByRole('alert')).toContainText("isn't a Takeshed project, or it's damaged")
    await button(page, 'Dismiss').click()
    expect(await storedFiles(page)).toEqual(before)
    await expect(nameField(page)).toHaveValue('Song: "one"')
  }
  await button(page, 'Projects').click()
  await expect(dialog(page).getByRole('listitem')).toHaveCount(1)
})

test('without enough space, nothing is left behind', async ({ page }) => {
  await song(page)
  const { bytes } = await saveFile(page)
  const before = await storedFiles(page)
  const cdp = await debuggerFor(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 700_000 })
  await openFile(page, bytes)
  await expect(page.getByRole('alert')).toContainText("isn't enough storage space")
  expect(await storedFiles(page)).toEqual(before)
  await expect(button(page, 'Remove riff')).toBeVisible()
})

for (const ending of ['TAKESHED', 'tapeyard'])
  test(`a .${ending} project dropped on the page opens, after audio dropped with it is imported`, async ({ page }) => {
    await song(page)
    const { bytes } = await saveFile(page)
    await nameField(page).fill('Mine')
    await saved(page)
    await page.evaluate(
      ({ project, audio, ending }) => {
        const data = new DataTransfer()
        data.items.add(new File([new Uint8Array(project)], `shared.${ending}`))
        data.items.add(new File([new Uint8Array(audio)], 'extra.wav', { type: 'audio/wav' }))
        document.querySelector('.studio')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true }))
      },
      { ending, project: [...bytes], audio: [...tone('extra.wav').buffer] },
    )
    await expect(nameField(page)).toHaveValue('Song: "one"')
    await button(page, 'Projects').click()
    await dialog(page).getByRole('button', { name: 'Open Mine' }).click()
    await expect(button(page, 'Remove extra')).toBeVisible()
  })

test('audio missing from the saved file is mentioned where it can be seen', async ({ page }) => {
  await song(page)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    for (const name of ['pcm', 'peaks']) await root.removeEntry(name, { recursive: true })
  })
  await page.reload()
  await button(page, 'Dismiss').click()
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'Save as a file' }).click()
  await expect(page.getByRole('alert')).toContainText('saved without riff')
  // Nothing lies over it.
  await button(page, 'Dismiss').click({ timeout: 2000 })
})

test('a project can be saved as a file even when the browser refuses to store anything more', async ({ page }) => {
  await song(page)
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })
  expect((await saveFile(page)).name).toBe('Song one.takeshed')
})
