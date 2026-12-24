import { test, expect, chromium, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixtures } from '../../trial/samples.ts'
import { handler } from '../../trial/server.ts'

async function launch() {
  const server = createServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const addr = server.address()
  if (!addr || typeof addr==='string') throw Error('Expected a test port')
  const host = '127.0.0.1:'+addr.port
  server.on('request',handler(host,fixtures(),false))
  return { server, origin:'http://'+host }
}

async function play(page:Page) {
  await page.getByRole('button',{name:'Near end'}).click()
  await expect.poll(()=>page.locator('audio').first().evaluate(a=>a instanceof HTMLAudioElement && a.currentTime>2 && !a.paused)).toBe(true)
}

test('S02 · offline samples, interruption, compatibility, report and trust gate',async ({page,context},info)=>{
  test.setTimeout(120000)
  const { server, origin } = await launch()
  try {
    await page.setViewportSize({width:360,height:800})
    await page.goto(origin)
    await expect(page.getByText(/Offline player cached/)).toBeVisible()
    await expect(page.getByRole('button',{name:'Record',exact:true})).toBeDisabled()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360)
    await page.screenshot({ path:info.outputPath('trial.png'),fullPage:true })
    await page.getByLabel('Device model').fill('Desktop Edge test')
    await page.getByText('Small sync',{exact:true}).click()
    await expect(page.getByText(/Small sync complete/).first()).toBeVisible({timeout:30000})
    const picker = page.getByLabel('Saved audio')
    for (const id of ['mp3','m4a','wv-copy']) {
      await picker.selectOption(id)
      await play(page)
    }
    await page.getByText('Simulate full storage').click()
    await expect(page.getByText(/QuotaExceededError/).first()).toBeVisible()
    let interrupted=false
    const parts:number[]=[]
    await page.route('**/chunk/wav1/*',route=>{
      const n=Number(route.request().url().split('/').pop())
      parts.push(n)
      if (n===2 && !interrupted) {
        interrupted=true
        return route.abort()
      }
      return route.continue()
    })
    await page.getByText('100 MB WAV',{exact:true}).click()
    await expect(page.getByRole('status').first()).toHaveText(/Single WAV.*Saved chunks kept/)
    expect(parts).toEqual([0,1,2])
    await page.reload()
    await page.getByText('100 MB WAV',{exact:true}).click()
    await expect(page.getByRole('status').first()).toHaveText(/Single WAV complete|Single WAV.*Saved chunks kept/,{timeout:60000})
    expect(await page.getByRole('status').first().textContent()).toContain('Single WAV complete')
    expect(parts.slice(0,4)).toEqual([0,1,2,2])
    await page.close()
    server.close()
    await context.setOffline(true)
    const reopened = await context.newPage()
    await reopened.goto(origin)
    await expect(reopened.getByLabel('Device model')).toHaveValue('Desktop Edge test')
    await reopened.getByLabel('Saved audio').selectOption('wav1')
    await play(reopened)
    await expect.poll(()=>reopened.locator('audio').first().evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(560)
    const downloading = reopened.waitForEvent('download')
    await reopened.getByText('Export JSON').click()
    const data=JSON.parse(readFileSync(await (await downloading).path(),'utf8'))
    expect(data.fullWavCount).toBe(1)
    expect(data.checked['wv-copy']).toBeCloseTo(8,0)
    expect(data.events.some((e:{online:boolean,message:string})=>!e.online && e.message.includes('WAV 01 seeked'))).toBe(true)
  } finally { if (server.listening) server.close() }
})

test('S02 · optional desktop 5 GB catalog',async ({},info)=>{
  test.skip(process.env.S02_FULL!=='1','Set S02_FULL=1 to use 5 GB of temporary storage')
  test.setTimeout(900000)
  const { server,origin } = await launch()
  const profile=mkdtempSync(join(tmpdir(),'s02-edge-'))
  const start=()=>chromium.launchPersistentContext(profile,{ channel:process.env.PW_CHANNEL || 'msedge' })
  let context=await start()
  try {
    const page=await context.newPage()
    await page.goto(origin)
    page.on('dialog',d=>d.accept())
    await page.getByText('5 GB catalog',{exact:true}).click()
    await expect(page.getByText(/Full catalog complete|Saved chunks kept/).first()).toBeVisible({timeout:840000})
    console.log(await page.getByRole('status').first().textContent())
    await expect(page.getByText('50 / 50')).toBeVisible()
    await page.screenshot({path:info.outputPath('full.png'),fullPage:true})
    await context.close()
    server.close()
    context=await start()
    await context.setOffline(true)
    const offline=await context.newPage()
    await offline.goto(origin)
    await expect(offline.getByText('50 / 50')).toBeVisible()
    await offline.getByLabel('Saved audio').selectOption('wav50')
    await play(offline)
    await expect.poll(()=>offline.locator('audio').first().evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(560)
  } finally {
    await context.close()
    if (server.listening) server.close()
    rmSync(profile,{recursive:true,force:true,maxRetries:5})
  }
})
