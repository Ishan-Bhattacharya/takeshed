import { expect, test, type Page } from '@playwright/test'
import { button, importFiles, listen, loudest, position, tone } from './helpers'

const STUDIO = '/src/app/useStudio.ts'
type StudioModule = typeof import('../../src/app/useStudio')

const call = (page: Page, action: 'undo' | 'redo') =>
  page.evaluate(
    async ([path, name]) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()[name](),
    [STUDIO, action] as const,
  )
const canUndo = (page: Page) =>
  page.evaluate(
    async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().getState().canUndo,
    STUDIO,
  )

test('a removed track comes back with its waveform and sound', async ({ page }) => {
  await listen(page)
  await page.goto('/')
  await importFiles(page, [tone('keep.wav', 3)])
  await button(page, 'Remove keep').click()
  await expect(button(page, 'Remove keep')).toHaveCount(0)
  await call(page, 'undo')
  await expect(button(page, 'Remove keep')).toBeVisible()
  const waveforms = await page.evaluate(
    async (path) => ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio().peaks.size,
    STUDIO,
  )
  expect(waveforms).toBe(1)
  await button(page, 'Play').click()
  await expect.poll(() => loudest(page)).toBeGreaterThan(0.1)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('an undone import can be redone, and is saved', async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [tone()])
  await expect(button(page, 'Remove tone')).toBeVisible()
  await call(page, 'undo')
  await expect(button(page, 'Remove tone')).toHaveCount(0)
  await call(page, 'redo')
  await expect(button(page, 'Remove tone')).toBeVisible()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(button(page, 'Remove tone')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await canUndo(page)).toBe(false)
})

test('typing a tempo is one step', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Tempo').focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp')
  await expect(page.getByLabel('Tempo')).toHaveValue('125')
  await page.keyboard.press('Enter')
  await call(page, 'undo')
  await expect(page.getByLabel('Tempo')).toHaveValue('120')
  expect(await canUndo(page)).toBe(false)
})

test('undoing while playing keeps playing from the same place', async ({ page }) => {
  await page.goto('/')
  await importFiles(page, [tone('one.wav', 20), tone('two.wav', 20)])
  await expect(button(page, 'Remove two')).toBeVisible()
  await button(page, 'Play').click()
  await expect(position(page)).toHaveText(/^2\./, { timeout: 8000 })
  await call(page, 'undo')
  await expect(button(page, 'Remove two')).toHaveCount(0)
  await expect(button(page, 'Stop')).toBeVisible()
  await expect(position(page)).toHaveText(/^2\./)
  await expect(position(page)).toHaveText(/^3\./, { timeout: 8000 })
})
