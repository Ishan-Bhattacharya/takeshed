// Takes the pictures in docs/screenshots again: npm run screenshots
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({ root, cacheDir: 'node_modules/.vite-screenshots', logLevel: 'error', server: { port: 5195, strictPort: true } })
await server.listen()
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const take = (name) => page.screenshot({ path: `${root}docs/screenshots/${name}.png` })
  const openNotes = async (track, nth = 0) => {
    await page.getByRole('option', { name: new RegExp(`^${track}`) }).nth(nth).click()
    if (!(await page.getByRole('region', { name: 'Notes' }).isVisible())) await button('Notes').click()
  }

  await page.goto('http://localhost:5195/')
  await button('Open the demo song').click()
  await button('Remove Drums').waitFor()
  await page.waitForTimeout(500)
  await take('studio')
  await openNotes('Drums', 1)
  await take('drums')
  await openNotes('Lead')
  await take('piano-roll')
} finally {
  await browser.close()
  await server.close()
}
