import { expect, test, type Locator, type Page } from '@playwright/test'
import { addTrack, button, clipOptions, debuggerFor } from './helpers'

const PHONE = { width: 375, height: 667 }
const SIZES = [
  ['a small phone', 320, 568],
  ['a phone', 375, 667],
  ['a tall phone', 412, 915],
  ['a small phone on its side', 667, 375],
  ['a phone on its side', 844, 390],
  ['a tablet', 768, 1024],
  ['a small window', 1000, 700],
] as const

const board = (page: Page) => page.locator('.board')
const notes = (page: Page) => page.getByRole('listbox', { name: 'Notes in the pattern' })
const scrollOf = (target: Locator) => target.evaluate((e) => ({ left: e.scrollLeft, top: e.scrollTop }))

async function openDemo(page: Page) {
  await page.goto('/')
  await button(page, 'Open the demo song').click()
  await expect(clipOptions(page)).toHaveCount(15)
}

/** Controls that are outside the window, or that cover each other. Those inside something that scrolls are let off. */
const misplaced = (page: Page) =>
  page.evaluate(() => {
    const name = (e: Element) => e.getAttribute('aria-label') ?? (e.textContent || e.tagName)
    const shown = [...document.querySelectorAll('button, select, input, [role="timer"], .save')].filter((e) => {
      const { width, height } = e.getBoundingClientRect()
      if (width < 2 || height < 2 || !e.checkVisibility({ visibilityProperty: true })) return false
      for (let up = e.parentElement; up; up = up.parentElement) {
        if (up.scrollWidth > up.clientWidth + 1 || up.scrollHeight > up.clientHeight + 1) {
          if (['auto', 'scroll'].includes(getComputedStyle(up).overflowX)) return false
        }
      }
      return true
    })
    const problems: string[] = []
    if (document.documentElement.scrollWidth > innerWidth) problems.push('the page is too wide')
    if (document.documentElement.scrollHeight > innerHeight) problems.push('the page is too tall')
    shown.forEach((e, i) => {
      const a = e.getBoundingClientRect()
      if (a.left < 0 || a.top < 0 || a.right > innerWidth + 0.5 || a.bottom > innerHeight + 0.5) problems.push(`${name(e)} is cut off`)
      for (const other of shown.slice(i + 1)) {
        const b = other.getBoundingClientRect()
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (across > 1 && down > 1) problems.push(`${name(e)} and ${name(other)} overlap`)
      }
    })
    return problems
  })

for (const [name, width, height] of SIZES) {
  test.describe(`on ${name}, ${width}x${height},`, () => {
    test.use({ viewport: { width, height }, hasTouch: true })

    test('everything fits', async ({ page }) => {
      await page.goto('/')
      await expect(button(page, 'Open the demo song')).toBeInViewport({ ratio: 1 })
      await expect(button(page, 'Import audio files')).toBeInViewport({ ratio: 1 })
      expect(await misplaced(page)).toEqual([])

      await button(page, 'Open the demo song').click()
      await expect(clipOptions(page)).toHaveCount(15)
      for (const control of ['Play', 'Record', 'Export', 'Projects', 'Metronome', 'Input settings', 'Undo', 'Add track']) {
        await expect(button(page, control)).toBeInViewport({ ratio: 1 })
      }
      expect(await misplaced(page)).toEqual([])
      // Room for a track and for some of the song.
      const { width: boardWidth, height: boardHeight } = (await board(page).boundingBox())!
      expect(boardHeight).toBeGreaterThan(120)
      const heads = (await page.locator('.heads').boundingBox())!
      expect(boardWidth - heads.width).toBeGreaterThan(boardWidth / 2)
      await expect(button(page, 'Mute Drums')).toBeInViewport({ ratio: 1 })

      for (const drawer of ['Mixer', 'Effects', 'Notes']) {
        await button(page, drawer).click()
        const panel = (await page.getByRole('region', { name: drawer }).boundingBox())!
        expect(panel.height, drawer).toBeGreaterThan(150)
        expect(panel.y + panel.height, drawer).toBeLessThanOrEqual(height)
        expect(await misplaced(page), drawer).toEqual([])
        if (drawer !== 'Mixer') continue
        const title = page.getByRole('group', { name: 'Drums' }).getByText('Drums', { exact: true })
        expect((await title.boundingBox())!.height).toBeGreaterThan(14)
      }
      await button(page, 'Notes').click()
      await expect(button(page, 'Mute Drums')).toBeInViewport({ ratio: 1 })
    })

    test('the drum steps and the windows fit', async ({ page }) => {
      await page.goto('/')
      await addTrack(page, 'Drums')
      const last = page.getByRole('gridcell').last()
      await last.scrollIntoViewIfNeeded()
      await expect(last).toBeInViewport({ ratio: 1 })
      expect((await last.boundingBox())!.width).toBeGreaterThan(24)
      expect(await misplaced(page)).toEqual([])
      await button(page, 'Projects').click()
      expect(await page.getByRole('dialog').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
      await button(page, 'Close').click()
      await button(page, 'Export').click()
      const window = (await page.getByRole('dialog').boundingBox())!
      expect(window.x).toBeGreaterThanOrEqual(0)
      expect(window.x + window.width).toBeLessThanOrEqual(width)
    })
  })
}

// Each computer has its own fonts, and some are much wider. These are the narrowest windows for each layout.
for (const [width, height] of [[360, 740], [700, 900], [800, 900], [800, 390], [1000, 700], [1100, 700]] as const) {
  test(`wide letters fit at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openDemo(page)
    await page.addStyleTag({ content: '* { letter-spacing: 0.1em }' })
    expect(await misplaced(page)).toEqual([])
    // Only a phone on its side may have to scroll its editing buttons.
    const hidden = await page.getByRole('toolbar', { name: 'Edit' }).evaluate((e) => e.scrollWidth - e.clientWidth)
    if (height > 500) expect(hidden).toBeLessThanOrEqual(0)
  })
}

test('turning a phone keeps the place in the song', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await openDemo(page)
  await board(page).evaluate((e) => (e.scrollLeft = 640))
  await button(page, 'Mixer').click()
  await page.setViewportSize({ width: 667, height: 375 })
  await button(page, 'Mixer').click()
  expect((await scrollOf(board(page))).left).toBe(640)
  // The timeline is drawn as wide as the space beside the track names.
  const [canvas, heads] = [(await page.locator('.timeline').boundingBox())!, (await page.locator('.heads').boundingBox())!]
  expect(Math.abs(canvas.x - (heads.x + heads.width))).toBeLessThanOrEqual(1)
  expect(Math.abs(canvas.x + canvas.width - 667)).toBeLessThanOrEqual(16)
})

test('a panel that hides the tracks lets you choose one', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await openDemo(page)
  await button(page, 'Effects').click()
  const track = page.getByRole('combobox', { name: 'Track' })
  await track.selectOption({ label: 'Bass' })
  await expect(button(page, 'Compressor')).toBeVisible()
  await button(page, 'Notes').click()
  await expect(track.getByRole('option')).toHaveText(['Drums', 'Bass', 'Keys', 'Pad', 'Lead', 'Pluck'])
  await track.selectOption({ label: 'Drums' })
  await expect(page.getByRole('grid', { name: 'Steps' })).toBeVisible()
  // Where the tracks can be seen, they are how to choose.
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(track).toBeHidden()
})

test('a phone shows half a bar of drum steps at a time', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await page.goto('/')
  await addTrack(page, 'Drums')
  await expect(page.getByRole('gridcell')).toHaveCount(8 * 8)
  await button(page, 'Bar 1, second half').click()
  const step = page.getByRole('gridcell', { name: /^Kick, step 13,/ })
  await step.click()
  await expect(step).toHaveAccessibleName('Kick, step 13, on')
  // The keyboard crosses from one half to the other.
  await page.getByRole('gridcell', { name: /^Kick, step 9,/ }).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('gridcell', { name: /^Kick, step 8,/ })).toBeFocused()

  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(page.getByRole('gridcell')).toHaveCount(16 * 8)
  await expect(page.getByRole('gridcell', { name: 'Kick, step 13, on' })).toBeVisible()
})

test.describe('with a finger', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  /** A real swipe, which the browser may take for scrolling. */
  async function swipe(page: Page, target: Locator, dx: number, dy = 0) {
    const browser = await debuggerFor(page)
    const { x, y, width, height } = (await target.boundingBox())!
    const from = { x: Math.min(330, x + width / 2), y: y + height / 2 }
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', share: number) =>
      browser.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: from.x + dx * share, y: from.y + dy * share }],
      })
    await touch('touchStart', 0)
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', i / 10)
      await page.waitForTimeout(16)
    }
    await touch('touchEnd', 1)
  }

  test('swiping over a clip scrolls the song', async ({ page }) => {
    await openDemo(page)
    const clip = page.getByRole('option', { name: /^Keys/ }).first()
    const before = await clip.getAttribute('aria-label')
    await swipe(page, clip, -150)
    await expect.poll(async () => (await scrollOf(board(page))).left).toBeGreaterThan(80)
    await expect(clip).toHaveAttribute('aria-label', before!)
    await expect(clip).toHaveAttribute('aria-selected', 'false')
    await expect(button(page, 'Undo')).toBeDisabled()
  })

  test('a tap selects a clip, which can then be dragged', async ({ page }) => {
    await page.goto('/')
    await addTrack(page, 'Synth')
    await button(page, 'Notes').tap()
    await page.locator('.ruler').tap({ position: { x: 190, y: 20 } })
    const clip = clipOptions(page).first()
    await expect(clip).toHaveAttribute('aria-selected', 'false')
    await clip.tap({ position: { x: 60, y: 30 } })
    await expect(clip).toHaveAttribute('aria-selected', 'true')
    await swipe(page, clip, 80)
    await expect(clip).toHaveAccessibleName(/starts at 1\.3/)
    expect((await scrollOf(board(page))).left).toBe(0)
  })

  test('swiping over the notes scrolls them, and tapping adds, selects and removes', async ({ page }) => {
    await page.goto('/')
    await addTrack(page, 'Synth')
    const roll = page.locator('.roll-scroll')
    const before = await scrollOf(roll)
    await swipe(page, roll, 0, -60)
    await expect.poll(async () => (await scrollOf(roll)).top).toBeGreaterThan(before.top + 20)
    await expect(notes(page).getByRole('option')).toHaveCount(0)

    const { x, y, height } = (await roll.boundingBox())!
    await page.touchscreen.tap(x + 160, y + height / 2)
    const note = notes(page).getByRole('option')
    await expect(note).toHaveCount(1)
    // Big enough for a finger.
    expect((await note.boundingBox())!.height).toBeGreaterThanOrEqual(20)
    await expect(note).toHaveAttribute('aria-selected', 'true')
    const pitch = await note.getAttribute('aria-label')
    await swipe(page, note, 0, -48)
    await expect(note).not.toHaveAttribute('aria-label', pitch!)
    await page.waitForTimeout(600)
    await note.tap()
    await note.tap()
    await expect(note).toHaveCount(0)
  })
})

test('a tap adds a note in every browser', async ({ browser }) => {
  const context = await browser.newContext({ viewport: PHONE, hasTouch: true })
  const page = await context.newPage()
  await page.goto('/')
  await addTrack(page, 'Synth')
  const { x, y, height } = (await page.locator('.roll-scroll').boundingBox())!
  await page.touchscreen.tap(x + 160, y + height / 2)
  await expect(notes(page).getByRole('option')).toHaveCount(1)
  await expect(page.getByText('Tap to add a note')).toBeAttached()
  await context.close()
})
