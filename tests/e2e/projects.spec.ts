import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { BLANK, button, debuggerFor, importFiles, listen, loudest, storedFiles, tone, withMicrophone } from './helpers'

test.use(withMicrophone)

const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible()
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Projects' })
const nameField = (page: Page) => page.getByLabel('Project name')
const listed = (page: Page) => dialog(page).getByRole('listitem')

async function open(page: Page) {
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
}
/** Leaves a named project with one imported tone. */
async function makeProject(page: Page, name: string, file = 'tone.wav') {
  await importFiles(page, [tone(file, 2)])
  await expect(button(page, `Remove ${file.replace('.wav', '')}`)).toBeVisible()
  await nameField(page).fill(name)
  await saved(page)
}
async function startNew(page: Page) {
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'New project' }).click()
  await expect(nameField(page)).toHaveValue('Untitled')
  await expect(dialog(page)).toHaveCount(0)
}
async function openFromList(page: Page, name: string) {
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: `Open ${name}` }).click()
  await expect(nameField(page)).toHaveValue(name)
  await expect(dialog(page)).toHaveCount(0)
}

test('a second project leaves the first and its audio alone', async ({ page }) => {
  await listen(page)
  await open(page)
  await makeProject(page, 'First')
  await startNew(page)
  await expect(page.getByText('Nothing on tape yet')).toBeVisible()
  await makeProject(page, 'Second', 'riff.wav')
  for (let i = 0; i < 2; i++) {
    await page.reload()
    await expect(button(page, 'Remove riff')).toBeVisible()
  }
  expect(Object.keys(await storedFiles(page))).toHaveLength(2)
  await openFromList(page, 'First')
  await expect(button(page, 'Remove tone')).toBeVisible()
  await button(page, 'Play').click()
  await expect.poll(() => loudest(page)).toBeGreaterThan(0.2)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('an edit just before switching is kept', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  await nameField(page).fill('First, renamed')
  await startNew(page)
  await openFromList(page, 'First, renamed')
})

test('an untouched empty project is not kept', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  await startNew(page)
  await openFromList(page, 'First')
  await button(page, 'Projects').click()
  await expect(listed(page)).toHaveCount(1)
})

test('deleting asks first, frees the space, and keeps the other projects', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  await startNew(page)
  await makeProject(page, 'Second')
  await button(page, 'Projects').click()
  await expect(listed(page)).toHaveCount(2)
  await dialog(page).getByRole('button', { name: 'Delete First' }).click()
  await expect(dialog(page)).toContainText("can't be undone")
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(listed(page)).toHaveCount(2)
  expect(Object.keys(await storedFiles(page))).toHaveLength(2)
  await dialog(page).getByRole('button', { name: 'Delete First' }).click()
  await dialog(page).getByRole('button', { name: 'Delete project' }).click()
  await expect(listed(page)).toHaveCount(1)
  await expect.poll(async () => Object.keys(await storedFiles(page))).toHaveLength(1)
  await page.reload()
  await expect(nameField(page)).toHaveValue('Second')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('deleting the open project opens the next one, and at last an empty one', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  await startNew(page)
  await makeProject(page, 'Second')
  for (const next of ['First', 'Untitled']) {
    const name = await nameField(page).inputValue()
    await button(page, 'Projects').click()
    await dialog(page).getByRole('button', { name: `Delete ${name}` }).click()
    await dialog(page).getByRole('button', { name: 'Delete project' }).click()
    await expect(nameField(page)).toHaveValue(next)
  }
  await expect.poll(() => storedFiles(page)).toEqual({})
})

test('a take cut off by a crash waits for the project it was made in', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  await startNew(page)
  await makeProject(page, 'Second')
  await page.goto(BLANK)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getDirectoryHandle('pcm')).getFileHandle('take', { create: true })
    const writable = await file.createWritable()
    await writable.write(new Float32Array(96_000).fill(0.1))
    await writable.close()
    await new Promise<void>((resolve) => {
      const request = indexedDB.open('tapeyard')
      request.onsuccess = () => {
        const tx = request.result.transaction(['projects', 'takes'], 'readwrite')
        const all = tx.objectStore('projects').getAll()
        all.onsuccess = () => {
          const first = all.result.find(({ project }) => project.name === 'First')
          tx.objectStore('takes').put({ assetId: 'take', projectId: first.id, trackId: 'gone', name: 'Recording 1', startBeat: 0, offsetSec: 0 })
        }
        tx.oncomplete = () => {
          request.result.close()
          resolve()
        }
      }
    })
  })
  await open(page)
  await expect(nameField(page)).toHaveValue('Second')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await openFromList(page, 'First')
  await expect(page.getByRole('alert')).toContainText('Recovered Recording 1')
  await expect(button(page, 'Remove Recording 1')).toBeVisible()
})

test('projects cannot be switched while recording', async ({ page }) => {
  await open(page)
  await button(page, 'Record').click()
  await expect(button(page, 'Projects')).toBeDisabled()
  await expect(page.getByText('Recording', { exact: true })).toBeVisible({ timeout: 15_000 })
  await button(page, 'Record').click()
  await expect(button(page, 'Projects')).toBeEnabled()
})

test('the list works with the keyboard and gives the focus back', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  await button(page, 'Projects').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  // Shortcuts behind the window stay off.
  await page.keyboard.press('Space')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Projects')).toBeFocused()
  await expect(nameField(page)).toHaveValue('First')
})

test('a project from a newer version does not lock the others away', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  await page.goto(BLANK)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('tapeyard')
        request.onsuccess = () => {
          const tx = request.result.transaction('projects', 'readwrite')
          const project = { schemaVersion: 99, id: 'new', name: 'From the future', tracks: [] }
          tx.objectStore('projects').put({ id: 'new', savedAt: Date.now() + 60_000, project })
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      }),
  )
  await page.goto('/')
  await expect(page.getByText("can't be opened")).toBeVisible()
  await button(page, 'Projects').click()
  await dialog(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'a.tapeyard', mimeType: 'application/octet-stream', buffer: Buffer.from('not a project') })
  await expect(page.getByRole('alert')).toContainText("isn't a Tapeyard project")
  await button(page, 'Dismiss').click()
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'Open First' }).click()
  await expect(button(page, 'Remove tone')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('the demo song opens from an empty board, and is neither quiet nor too loud', async ({ page }) => {
  await open(page)
  await button(page, 'Open the demo song').click()
  await expect(nameField(page)).toHaveValue('Night Bus')
  await expect(button(page, 'Remove Drums')).toBeVisible()
  await button(page, 'Export').click()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click()
  const wav = readFileSync((await (await download).path())!)
  const samples = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.length))
  const peakDb = 20 * Math.log10(samples.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0) / 32_768)
  expect(peakDb).toBeGreaterThan(-6)
  expect(peakDb).toBeLessThan(-1)
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await button(page, 'Projects').click()
  await expect(listed(page)).toHaveCount(1)
})

test('with storage completely full, saved work still opens and can be deleted', async ({ page }) => {
  await open(page)
  await makeProject(page, 'First')
  const cdp = await debuggerFor(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 1 })
  await page.reload()
  await expect(button(page, 'Remove tone')).toBeVisible()
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'Delete First' }).click()
  await dialog(page).getByRole('button', { name: 'Delete project' }).click()
  await expect.poll(() => storedFiles(page).catch(() => null)).toEqual({})
})

test('without a connection, the open project stays instead of an error page', async ({ page, context }) => {
  await open(page)
  await makeProject(page, 'First')
  await context.setOffline(true)
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'New project' }).click()
  await expect(page.getByRole('alert')).toContainText('Check your connection')
  await expect(nameField(page)).toHaveValue('First')
  await context.setOffline(false)
  await startNew(page)
})

test('leaving an empty project keeps a take that is still waiting to be restored', async ({ page }) => {
  await open(page)
  await page.evaluate(async (path) => {
    const studio = ((await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')).getStudio()
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getDirectoryHandle('pcm', { create: true })).getFileHandle('take', { create: true })
    const writable = await file.createWritable()
    await writable.write(new Float32Array(96_000).fill(0.1))
    await writable.close()
    const projectId = studio.getState().project.id
    await new Promise<void>((resolve) => {
      const request = indexedDB.open('tapeyard')
      request.onsuccess = () => {
        const tx = request.result.transaction('takes', 'readwrite')
        tx.objectStore('takes').put({ assetId: 'take', projectId, trackId: 'gone', name: 'Recording 1', startBeat: 0, offsetSec: 0 })
        tx.oncomplete = () => {
          request.result.close()
          resolve()
        }
      }
    })
  }, '/src/app/useStudio.ts')
  await button(page, 'Projects').click()
  await dialog(page).getByRole('button', { name: 'New project' }).click()
  await expect(page.getByRole('alert')).toContainText('Recovered Recording 1')
})
