import { expect, test } from '@playwright/test'
import { button, withMicrophone } from './helpers'

test.use(withMicrophone)

for (const [what, remove] of Object.entries<() => void>({
  'private file storage': () => void delete (StorageManager.prototype as Partial<StorageManager>).getDirectory,
  'sound processing': () => void delete (window as Partial<typeof window>).AudioWorkletNode,
})) {
  test(`without ${what}, the page names browsers that work`, async ({ page }) => {
    await page.addInitScript(remove)
    await page.goto('/')
    await expect(page.getByRole('heading')).toHaveText("Tapeyard can't run in this browser")
    await expect(page.getByText('Chrome, Edge or Firefox')).toBeVisible()
  })
}

test('where files may not be kept, as in some private windows, it says so before any work is lost', async ({ page }) => {
  await page.addInitScript(() => {
    StorageManager.prototype.getDirectory = () => Promise.reject(new DOMException('no', 'SecurityError'))
  })
  await page.goto('/')
  await expect(page.getByRole('heading')).toHaveText("Tapeyard can't keep your work here")
  await expect(button(page, 'Play')).toHaveCount(0)
})

test('a browser that does not report its sound delay still records in the right place', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['outputLatency', 'baseLatency']) delete (AudioContext.prototype as unknown as Record<string, unknown>)[name]
  })
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  await page.evaluate(async (path) => {
    const studio = ((await import(/* @vite-ignore */ path)) as typeof import('../../src/app/useStudio')).getStudio()
    const until = (state: string) =>
      new Promise<void>((resolve) => {
        const check = () => studio.getState().recording === state && resolve()
        studio.subscribe(check)
        check()
      })
    const done = studio.toggleRecord()
    await until('recording')
    await new Promise((resolve) => setTimeout(resolve, 600))
    await studio.toggleRecord()
    await done
  }, '/src/app/useStudio.ts')
  await expect(button(page, 'Remove Recording 1')).toBeVisible()
  await expect(page.getByRole('option', { name: /Recording 1/ })).toHaveCount(1)
})
