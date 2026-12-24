import { test, expect } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startService } from '../../server/service.ts'
import { openLibrary, provision, newPassword } from '../../server/accounts.ts'

test('A01 · offline shortcut, service lifetime, theme, navigation and recovery', async ({ browser }, testInfo) => {
  const directory = mkdtempSync(join(tmpdir(), 'leerycs-browser-'))
  const options = { bundle: resolve('dist'), database: join(directory, 'test.sqlite'), port: 0 }
  const db=await openLibrary(options.database)
  const artist={email:'artist@example.com',password:newPassword()}
  await provision(db,{artist,listener:{email:'listener@example.com',password:newPassword()}})
  db.close()
  let service = await startService(options)
  const { origin } = service
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 }, colorScheme: 'light' })
  try {
    const unexpected: string[] = []
    // Simulate no external network without disabling the loopback service.
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.protocol === 'file:' || url.origin === origin) return route.continue()
      unexpected.push(url.href)
      return route.abort()
    })
    const shortcut = join(directory, 'Open leerycs.html')
    const source = readFileSync('Open leerycs.html', 'utf8')
    expect(source).toContain('http://127.0.0.1:4731')
    writeFileSync(shortcut, source.replace('http://127.0.0.1:4731', origin))
    const launch = async () => {
      const page = await context.newPage()
      await page.goto(pathToFileURL(shortcut).href, { waitUntil: 'commit' })
      return page
    }
    const first = await launch()
    await first.getByLabel('Email address').fill(artist.email)
    await first.getByLabel('Password',{exact:true}).fill(artist.password)
    await first.getByRole('button',{name:'Sign in',exact:true}).click()
    await expect(first.getByRole('status')).toHaveText('Local service online')
    await expect(first.getByRole('heading', { name: 'Your library' })).toBeVisible()
    await first.screenshot({ path: testInfo.outputPath('fern.png'), fullPage: true })
    await first.keyboard.press('Tab')
    await expect(first.getByText('Skip to content')).toBeFocused()
    await first.keyboard.press('Enter')
    await expect(first.getByRole('heading', { name: 'Your library' })).toBeFocused()
    await first.getByRole('button', { name: 'Use Evergreen dark mode' }).click()
    await first.reload()
    await expect(first.locator('html')).toHaveAttribute('data-theme', 'dark')
    await first.close()
    expect((await fetch(origin + '/api/health')).ok).toBe(true)

    const second = await launch()
    await expect(second.getByRole('button', { name: 'Use Fern light mode' })).toBeVisible()
    await second.screenshot({ path: testInfo.outputPath('evergreen.png'), fullPage: true })
    for (const width of [1121, 1024, 911, 768, 681, 500, 390, 360, 320]) {
      await second.setViewportSize({ width, height: 820 })
      await expect(second.getByRole('navigation')).toBeVisible()
      expect(await second.evaluate(() => document.documentElement.scrollWidth), 'page width').toBe(width)
      const row = await second.locator('nav a').evaluateAll(items => items.map(a => a.getBoundingClientRect().top))
      expect(new Set(row).size).toBe(1)
      if ([1024, 681, 390, 320].includes(width)) {
        await second.screenshot({ path: testInfo.outputPath('width-' + width + '.png'), fullPage: true })
      }
    }
    for (const name of ['Notebook', 'Favorites', 'Queue', 'Library']) {
      const link = second.getByRole('navigation').getByText(name)
      await link.click()
      await expect(link).toHaveAttribute('aria-current', 'page')
    }
    await second.getByRole('button', { name: 'Artist account' }).click()
    await expect(second.getByRole('dialog')).toBeVisible()
    await second.keyboard.press('Escape')
    await expect(second.getByRole('dialog')).toHaveCount(0)
    await service.close()
    const stopped = await launch()
    await expect(stopped.getByRole('heading')).toHaveText('Start your local service')
    await expect(second.getByText('npm.cmd run leerycs')).toBeVisible({timeout:10000})
    service = await startService({ ...options, port: Number(new URL(origin).port) })
    await stopped.getByRole('button', { name: 'Try again' }).click()
    await expect(stopped.getByRole('status')).toHaveText('Local service online')
    await expect(second.getByRole('status')).toHaveText('Local service online', { timeout: 9000 })
    expect(unexpected).toEqual([])
  } finally {
    await context.close()
    await service.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
