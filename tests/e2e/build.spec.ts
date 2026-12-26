import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { expect, test } from '@playwright/test'
import { build } from 'vite'
import { button, clipOptions, withMicrophone } from './helpers'

test.use(withMicrophone)

const FOLDER = '/some/folder/'
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }

let directory: string
let server: Server
let address: string

test.beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'takeshed-build-'))
  await build({ mode: 'production', logLevel: 'error', build: { outDir: directory, emptyOutDir: true } })
  server = createServer(({ url = '' }, response) => {
    const path = normalize(new URL(url, 'http://localhost').pathname)
    try {
      if (!path.startsWith(FOLDER)) throw new Error('outside')
      const file = join(directory, path.slice(FOLDER.length) || 'index.html')
      response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve))
  address = `http://localhost:${(server.address() as AddressInfo).port}${FOLDER}`
})

test.afterAll(() => {
  server?.close()
  if (directory) rmSync(directory, { recursive: true, force: true })
})

test('the finished build works from any folder of a site: it records, keeps and exports', async ({ page }) => {
  const missing: string[] = []
  page.on('response', (response) => response.status() >= 400 && missing.push(response.url()))
  await page.goto(address)
  await button(page, 'Record').click()
  await expect(page.locator('.strip')).toContainText('Recording', { timeout: 10_000 })
  await page.waitForTimeout(700)
  await page.keyboard.press('r')
  await expect(clipOptions(page)).toHaveCount(1)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await page.reload()
  await expect(clipOptions(page)).toHaveCount(1)
  await button(page, 'Export').click()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click()
  const file = readFileSync(await (await download).path())
  expect(file.toString('latin1', 0, 4)).toBe('RIFF')
  expect(file.length).toBeGreaterThan(50_000)
  expect(missing).toEqual([])
})
