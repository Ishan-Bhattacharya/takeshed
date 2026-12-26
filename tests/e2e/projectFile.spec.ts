import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { addTrack, button, importFiles, storedFiles, tone } from './helpers'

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
async function openFile(page: Page, buffer: Buffer, name = 'shared.tapeyard') {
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
  expect(file.name).toBe('Song one.tapeyard')
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'Delete Song' }).click()
  await dialog(page).getByRole('button', { name: 'Delete project' }).click()
  await expect(nameField(page)).toHaveValue('Untitled')
  await expect.poll(() => storedFiles(page)).toEqual({})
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
    await expect.poll(async () => Object.keys(await storedFiles(page)).length).toBe(i + 2)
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
    await expect(page.getByRole('alert')).toContainText("isn't a Tapeyard project, or it's damaged")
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
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 700_000 })
  await openFile(page, bytes)
  await expect(page.getByRole('alert')).toContainText("isn't enough storage space")
  expect(await storedFiles(page)).toEqual(before)
  await expect(button(page, 'Remove riff')).toBeVisible()
})

test('a project dropped on the page opens, after audio dropped with it is imported', async ({ page }) => {
  await song(page)
  const { bytes } = await saveFile(page)
  await nameField(page).fill('Mine')
  await saved(page)
  await page.evaluate(
    ({ project, audio }) => {
      const data = new DataTransfer()
      data.items.add(new File([new Uint8Array(project)], 'shared.TAPEYARD'))
      data.items.add(new File([new Uint8Array(audio)], 'extra.wav', { type: 'audio/wav' }))
      document.querySelector('.studio')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true }))
    },
    { project: [...bytes], audio: [...tone('extra.wav').buffer] },
  )
  await expect(nameField(page)).toHaveValue('Song: "one"')
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'Open Mine' }).click()
  await expect(button(page, 'Remove extra')).toBeVisible()
})
