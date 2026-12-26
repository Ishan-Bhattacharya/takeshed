import { expect, test, type Page } from '@playwright/test'
import { BLANK, button, importFiles, listen, loudest, position, storedFiles, tone, toneWav } from './helpers'

/** Leaves behind exactly what stage 1 stored: the original file, and the project in database version 1. */
async function seedStage1(page: Page, original: Buffer, options: { halfConverted?: boolean } = {}) {
  await page.goto(BLANK)
  await page.evaluate(
    async ({ bytes, halfConverted }) => {
      const root = await navigator.storage.getDirectory()
      const write = async (folder: string, data: BlobPart) => {
        const directory = await root.getDirectoryHandle(folder, { create: true })
        const writable = await (await directory.getFileHandle('a1', { create: true })).createWritable()
        await writable.write(new Blob([data]))
        await writable.close()
      }
      await write('assets', new Uint8Array(bytes))
      if (halfConverted) await write('pcm', new Float32Array(1000))
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('tapeyard', 1)
        request.onerror = () => reject(request.error)
        request.onupgradeneeded = () =>
          request.result.createObjectStore('projects', { keyPath: 'id' }).createIndex('savedAt', 'savedAt')
        request.onsuccess = () => {
          const project = {
            schemaVersion: 1,
            id: 'p1',
            name: 'Old song',
            bpm: 100,
            beatsPerBar: 4,
            assets: { a1: { id: 'a1', name: 'riff.wav', durationSec: 3, channels: 1 } },
            tracks: [
              {
                id: 't1',
                name: 'riff',
                color: '#2f7f79',
                clips: [{ id: 'c1', assetId: 'a1', startBeat: 0, offsetSec: 0, durationSec: 3 }],
              },
            ],
          }
          const tx = request.result.transaction('projects', 'readwrite')
          tx.objectStore('projects').put({ id: 'p1', savedAt: Date.now(), project })
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      })
    },
    { bytes: [...original], halfConverted: options.halfConverted ?? false },
  )
}

for (const halfConverted of [false, true]) {
  test(`a stage 1 project opens and plays${halfConverted ? ', even if converting it was interrupted' : ''}`, async ({
    page,
  }) => {
    await listen(page)
    await seedStage1(page, toneWav(3), { halfConverted })
    await page.goto('/')
    await expect(page.getByLabel('Project name')).toHaveValue('Old song')
    await expect(button(page, 'Remove riff')).toBeVisible()
    expect(await storedFiles(page)).toEqual({ a1: 3 * 48_000 * 4 })
    await expect.poll(() => storedFiles(page, 'assets')).toEqual({})
    await button(page, 'Play').click()
    await expect.poll(() => loudest(page)).toBeGreaterThan(0.2)
    await button(page, 'Stop').click()
    await page.getByLabel('Project name').fill('Older song')
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('Project name')).toHaveValue('Older song')
    await expect(button(page, 'Remove riff')).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}

test('a stage 4 project opens, plays and saves again', async ({ page }) => {
  await listen(page)
  await page.goto('/')
  await importFiles(page, [tone('riff.wav', 2)])
  await expect(button(page, 'Remove riff')).toBeVisible()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.goto(BLANK)
  // Puts the saved project back to exactly what stage 4 stored.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('tapeyard')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const tx = request.result.transaction('projects', 'readwrite')
          const all = tx.objectStore('projects').getAll()
          all.onsuccess = () => {
            for (const saved of all.result) {
              saved.project.schemaVersion = 2
              for (const track of saved.project.tracks) delete track.instrument
              tx.objectStore('projects').put(saved)
            }
          }
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      }),
  )
  await page.goto('/')
  await expect(button(page, 'Remove riff')).toBeVisible()
  await button(page, 'Play').click()
  await expect.poll(() => loudest(page)).toBeGreaterThan(0.2)
  await button(page, 'Stop').click()
  await page.getByLabel('Project name').fill('Older song')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Project name')).toHaveValue('Older song')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('an original that cannot be converted is kept', async ({ page }) => {
  const original = Buffer.from('not audio at all')
  await seedStage1(page, original)
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('riff.wav')
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('riff.wav')
  expect(await storedFiles(page, 'assets')).toEqual({ a1: original.length })
  expect(await storedFiles(page)).toEqual({})
})

test('an import that runs out of space says so and leaves no partial file', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 2_000_000 })
  await importFiles(page, [tone('long.wav', 20)])
  await expect(page.getByRole('alert')).toContainText("Couldn't store long.wav")
  expect(await storedFiles(page)).toEqual({})
  await expect(button(page, 'Remove long')).toHaveCount(0)
})

test('saving recovers after the database connection closes', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Project name').fill('Before')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Storage.clearDataForOrigin', { origin: new URL(page.url()).origin, storageTypes: 'indexeddb' })
  await page.getByLabel('Project name').fill('After')
  await page.waitForTimeout(700)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Project name')).toHaveValue('After')
  await expect(position(page)).toBeVisible()
})
