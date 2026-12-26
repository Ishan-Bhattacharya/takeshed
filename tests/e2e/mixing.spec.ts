import { expect, test, type Locator, type Page } from '@playwright/test'
import { button, clipOptions, fakeMicrophone, importFiles, tone } from './helpers'

test.use({ launchOptions: fakeMicrophone(), viewport: { width: 1280, height: 800 } })

type StudioModule = typeof import('../../src/app/useStudio')
const STUDIO = '/src/app/useStudio.ts'

/** Opens the app with one ten-second tone per name. */
async function openWith(page: Page, ...names: string[]) {
  await page.goto('/')
  await expect(button(page, 'Play')).toBeVisible()
  if (names.length === 0) return
  await importFiles(page, names.map((name) => tone(`${name}.wav`, 10)))
  await expect(clipOptions(page)).toHaveCount(names.length)
  await expect(button(page, 'Import audio')).toBeEnabled()
}

const head = (page: Page, name: string) => page.locator('.heads li').filter({ hasText: name })
const mixer = (page: Page) => page.getByRole('region', { name: 'Mixer' })
const effects = (page: Page) => page.getByRole('region', { name: 'Effects' })
const channel = (page: Page, name: string) => mixer(page).getByRole('group', { name, exact: true })
const slider = (within: Locator, name: string | RegExp) => within.getByRole('slider', { name })

const mixes = (page: Page) =>
  page.evaluate(async (path) => {
    const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
    const { project } = studio.getState()
    return { tracks: project.tracks.map((track) => track.mix), master: project.master }
  }, STUDIO)

/** The loudest sample leaving the mixer over a third of a second, once it has settled. */
const loudness = (page: Page) =>
  page.evaluate(async (path) => {
    const studio = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
    studio.peak('master')
    await new Promise((resolve) => setTimeout(resolve, 300))
    let peak = 0
    for (let i = 0; i < 10; i++) {
      peak = Math.max(peak, studio.peak('master'))
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    return peak
  }, STUDIO)

/** Drags a slider with the mouse to a share of its length, in several moves. */
async function dragTo(page: Page, control: Locator, share: number, { pauseMs = 0 } = {}) {
  const box = (await control.boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width / 2, y)
  await page.mouse.down()
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(box.x + box.width * (0.5 + ((share - 0.5) * i) / 5), y)
    if (i === 3) await page.waitForTimeout(pauseMs)
  }
  await page.mouse.up()
}

test('volume, mute and solo change what is heard, and are saved', async ({ page }) => {
  await openWith(page, 'a', 'b')
  await button(page, 'Mixer').click()
  await button(page, 'Play').click()
  // Two equal tones of 0.244 add up.
  expect(await loudness(page)).toBeCloseTo(0.488, 1)
  await head(page, 'a').getByRole('button', { name: 'Mute a' }).click()
  expect(await loudness(page)).toBeCloseTo(0.244, 1)
  await channel(page, 'a').getByRole('button', { name: 'Mute a' }).click()
  await channel(page, 'b').getByRole('button', { name: 'Solo b' }).click()
  expect(await loudness(page)).toBeCloseTo(0.244, 1)
  await slider(channel(page, 'b'), 'b volume').fill('-60')
  expect(await loudness(page)).toBeLessThan(0.001)
  await slider(channel(page, 'b'), 'b volume').fill('0')
  await slider(channel(page, 'Master'), 'Master volume').fill('-6')
  expect(await loudness(page)).toBeCloseTo(0.122, 1)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(head(page, 'b').getByRole('button', { name: 'Solo b' })).toHaveAttribute('aria-pressed', 'true')
  await expect(slider(channel(page, 'Master'), 'Master volume')).toHaveValue('-6')
})

test('the metronome is not part of the mix', async ({ page }) => {
  await openWith(page)
  await button(page, 'Add track').click()
  await button(page, 'Metronome').click()
  await button(page, 'Play').click()
  await page.waitForTimeout(600)
  expect(await loudness(page)).toBe(0)
})

test('a slider drag is one undo step, and Ctrl+Z works straight after it', async ({ page }) => {
  await openWith(page, 'a')
  const volume = slider(head(page, 'a'), 'a volume')
  // Even when it is held still for longer than quick repeats are joined.
  await dragTo(page, volume, 0.2, { pauseMs: 1200 })
  const { volumeDb } = (await mixes(page)).tracks[0]!
  expect(volumeDb).toBeLessThan(-30)
  await dragTo(page, volume, 0.8)
  await page.keyboard.press('Control+z')
  expect((await mixes(page)).tracks[0]!.volumeDb).toBe(volumeDb)
  await page.keyboard.press('Control+z')
  expect((await mixes(page)).tracks[0]!.volumeDb).toBe(0)
  await expect(clipOptions(page)).toHaveCount(1)
})

test('Space plays and S splits after using a slider', async ({ page }) => {
  await openWith(page, 'a')
  await clipOptions(page).click()
  const volume = slider(head(page, 'a'), 'a volume')
  await volume.focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  expect((await mixes(page)).tracks[0]!.volumeDb).toBe(-1)
  await page.keyboard.press('Space')
  await expect(button(page, 'Stop')).toBeVisible()
  await page.waitForTimeout(500)
  await page.keyboard.press('Space')
  await page.keyboard.press('s')
  await expect(clipOptions(page)).toHaveCount(2)
  await expect(volume).toBeFocused()
})

test('double-click resets a slider, as one step', async ({ page }) => {
  await openWith(page, 'a')
  await head(page, 'a').getByRole('button', { name: 'a', exact: true }).click()
  await button(page, 'Effects').click()
  const low = slider(effects(page), 'Low')
  await low.fill('9')
  await expect(low).toHaveAttribute('aria-valuetext', '+9.0 dB')
  await low.dblclick({ position: { x: 5, y: 5 } })
  expect((await mixes(page)).tracks[0]!.eq.lowDb).toBe(0)
  await button(page, 'Undo').click()
  expect((await mixes(page)).tracks[0]!.eq.lowDb).toBe(9)
})

test('effects belong to the selected track', async ({ page }) => {
  await openWith(page)
  await button(page, 'Add track').click()
  await button(page, 'Add track').click()
  await button(page, 'Effects').click()
  await expect(effects(page).getByText('Choose a track to change its effects.')).toBeVisible()
  await head(page, 'Track 2').getByRole('button', { name: 'Track 2', exact: true }).click()
  await effects(page).getByRole('button', { name: 'Compressor' }).click()
  await slider(effects(page), 'Ratio').fill('8')
  await effects(page).getByRole('button', { name: 'Echo' }).click()
  await effects(page).getByLabel('Time').selectOption('1/4 beat')
  await slider(effects(page), 'Mid pitch').fill(String(Math.log2(3000)))
  await slider(effects(page), 'Amount').fill('0.5')
  await slider(effects(page), 'Length').fill('3')
  const { tracks, master } = await mixes(page)
  expect(tracks[1]).toMatchObject({
    compressor: { on: true, ratio: 8 },
    echo: { on: true, beats: 0.25 },
    eq: { midHz: 3000 },
    reverb: 0.5,
  })
  expect(master.reverbSec).toBe(3)
  expect(tracks[0]).toMatchObject({ compressor: { on: false }, echo: { on: false }, reverb: 0 })
  await head(page, 'Track 1').getByRole('button', { name: 'Track 1', exact: true }).click()
  await expect(slider(effects(page), 'Amount')).toHaveValue('0')
  await expect(slider(effects(page), 'Length')).toHaveValue('3')
  await button(page, 'Remove Track 1').click()
  await expect(effects(page).getByText('Choose a track to change its effects.')).toBeVisible()
})

test('selecting a clip selects its track, also after it moves to another', async ({ page }) => {
  await openWith(page, 'a', 'b')
  await button(page, 'Effects').click()
  await clipOptions(page).last().click()
  await expect(effects(page).getByRole('heading', { name: 'b' })).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await expect(effects(page).getByRole('heading', { name: 'a' })).toBeVisible()
})

test('the meters move, and say when the mix is too loud', async ({ page }) => {
  await openWith(page, 'a', 'b')
  await button(page, 'Mixer').click()
  const level = async (name: string) =>
    Number(await channel(page, name).getByRole('meter').getAttribute('aria-valuenow'))
  const warning = channel(page, 'Master').getByText('Too loud')
  expect(await level('Master')).toBe(0)
  await button(page, 'Play').click()
  await expect.poll(() => level('a')).toBeGreaterThan(50)
  await expect.poll(() => level('Master')).toBeGreaterThan(50)
  await expect(warning).toBeHidden()
  for (const name of ['a', 'b', 'Master']) await slider(channel(page, name), `${name} volume`).fill('6')
  await expect(warning).toBeVisible()
  await button(page, 'Stop').click()
  await expect.poll(() => level('Master')).toBe(0)
  await expect(warning).toBeVisible()
  await slider(channel(page, 'Master'), 'Master volume').fill('-12')
  await button(page, 'Play').click()
  await expect(warning).toBeHidden()
})

test('a mix that got too loud while the mixer was closed is still reported', async ({ page }) => {
  await openWith(page, 'a', 'b', 'c')
  for (const name of ['a', 'b', 'c']) await slider(head(page, name), `${name} volume`).fill('6')
  await button(page, 'Play').click()
  await page.waitForTimeout(600)
  await button(page, 'Stop').click()
  await button(page, 'Mixer').click()
  await expect(channel(page, 'Master').getByText('Too loud')).toBeVisible()
})

test('mixing works during a take', async ({ page }) => {
  await openWith(page, 'a')
  await button(page, 'Mixer').click()
  await button(page, 'Record').click()
  await expect(page.getByRole('status', { name: 'Recording status' })).toHaveText('Recording')
  await slider(channel(page, 'a'), 'a volume').fill('-12')
  await channel(page, 'a').getByRole('button', { name: 'Mute a' }).click()
  expect((await mixes(page)).tracks[0]).toMatchObject({ volumeDb: -12, muted: true })
  await button(page, 'Record').click()
  await expect(clipOptions(page)).toHaveCount(2)
  expect((await mixes(page)).tracks[0]).toMatchObject({ volumeDb: -12, muted: true })
})

test('16 tracks fit, with Master in view', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await openWith(page)
  for (let i = 0; i < 16; i++) await button(page, 'Add track').click()
  for (const name of ['Mixer', 'Effects']) {
    await button(page, name).click()
    const drawer = page.getByRole('region', { name })
    await expect(drawer).toBeVisible()
    expect(
      await page.evaluate(() => {
        const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement
        return [scrollWidth - clientWidth, scrollHeight - clientHeight]
      }),
    ).toEqual([0, 0])
    expect((await page.locator('.board').boundingBox())!.height).toBeGreaterThanOrEqual(280)
    expect(await drawer.evaluate((e) => e.scrollHeight - e.clientHeight)).toBe(0)
    if (name === 'Mixer') {
      const master = (await channel(page, 'Master').boundingBox())!
      expect(master.x + master.width).toBeLessThanOrEqual(1024)
      await channel(page, 'Track 16').scrollIntoViewIfNeeded()
      expect(await channel(page, 'Master').boundingBox()).toEqual(master)
      const last = (await channel(page, 'Track 16').boundingBox())!
      expect(last.x + last.width).toBeLessThanOrEqual(master.x + 1)
    } else {
      await page.getByRole('button', { name: 'Track 1', exact: true }).click()
      await expect(slider(drawer, 'Length')).toBeInViewport()
      expect(await drawer.evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight])).toEqual([0, 0])
    }
  }
})

test('the drawer is remembered', async ({ page }) => {
  await openWith(page)
  await expect(mixer(page)).toHaveCount(0)
  await button(page, 'Mixer').click()
  await expect(mixer(page)).toBeVisible()
  await button(page, 'Effects').click()
  await expect(mixer(page)).toHaveCount(0)
  await page.reload()
  await expect(effects(page)).toBeVisible()
  await button(page, 'Effects').click()
  await page.reload()
  await expect(button(page, 'Mixer')).toBeVisible()
  await expect(effects(page)).toHaveCount(0)
})
