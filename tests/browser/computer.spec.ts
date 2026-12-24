import { test,expect } from '@playwright/test'
import { createHash,randomUUID } from 'node:crypto'
import { appendFileSync,mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { newPassword,openLibrary,provision } from '../../server/accounts.ts'
import { startService } from '../../server/service.ts'
import { fixtures } from '../../trial/samples.ts'

test('E04 · cold local sign-in, never-played originals, skip, seek and repair with external requests blocked',async({browser},info)=>{
  test.setTimeout(75000)
  const folder=mkdtempSync(join(tmpdir(),'s09-local-'))
  const database=join(folder,'prepared.sqlite')
  const options={database,bundle:resolve('dist'),port:0}
  const artist={email:'artist@example.com',password:newPassword()}
  const db=await openLibrary(database)
  const samples=fixtures()
  const mp3=samples.chunk('mp3',0)!
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1280,height:800}})
  let host:Awaited<ReturnType<typeof startService>>|undefined
  try {
    await provision(db,{artist,listener:{email:'listener@example.com',password:newPassword()}})
    host=await startService(options)
    function add(name:string,format:string,data:Buffer,order:number,missing=false) {
      const id=randomUUID(),version=randomUUID()
      const file=join(database+'.media',version+'.audio')
      const hash=createHash('sha256')
      let bytes=0
      const chunks=format==='wav'?25:1
      for (let i=0;i<chunks;i++) {
        const chunk=i===0?data:samples.chunk('wav1',i)!
        if (!missing) appendFileSync(file,chunk)
        hash.update(chunk)
        bytes+=chunk.byteLength
      }
      db.prepare("INSERT INTO tracks(id,owner,title,createdAt) SELECT ?,userId,?,? FROM library_role WHERE role='artist'").run(id,name,order)
      db.prepare("INSERT INTO track_versions(id,trackId,ordinal,name,originalName,format,codec,bytes,seconds,sha256) VALUES(?,?,1,'Version 1',?,?,?,?,?,?)")
        .run(version,id,name+'.'+format,format,format==='m4a'?'aac':format,bytes,format==='wav'?(bytes-44)/176400:8,hash.digest('hex'))
      return version
    }
    const versions=[
      add('Dawn','mp3',mp3,4),
      add('River','m4a',samples.chunk('m4a',0)!,3),
      add('Night','wav',samples.chunk('wav1',0)!,2),
      add('Lost original','mp3',mp3,1,true),
    ]
    await host.close()
    db.close()
    // Reopen the on-disk library with all prior handles closed and no browser cache.
    host=await startService(options)
    const origin=host.origin
    expect(new URL(origin).hostname).toBe('127.0.0.1')
    const unexpected:string[]=[], errors:string[]=[]
    await context.route('**/*',route=>{
      const url=new URL(route.request().url())
      if (url.origin!==origin) {
        unexpected.push(url.href)
        return route.abort('internetdisconnected')
      }
      if (url.pathname.startsWith('/api/listener/') || url.pathname==='/api/artist/sync') {
        return route.fulfill({status:503,body:'Unavailable'})
      }
      return route.continue()
    })
    await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}))
    const page=await context.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    const audio=page.getByLabel('Music playback')
    const seek=page.getByRole('slider',{name:'Seek'})
    const time=()=>audio.evaluate(a=>(a as HTMLAudioElement).currentTime)
    await page.goto(origin+'/?s09')
    await expect(page.getByLabel('Email address')).toHaveValue('')
    await page.getByLabel('Email address').fill(artist.email)
    await page.getByLabel('Password',{exact:true}).fill(artist.password)
    await button('Sign in').click()
    await expect(button('Play library')).toBeVisible()
    await expect(page.locator('.recording')).toHaveCount(4)
    await expect.poll(()=>page.locator('.recording img').first().evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await page.screenshot({path:info.outputPath('computer-library.png')})
    await button('Play library').click()
    for (const version of versions.slice(0,3)) {
      await expect(audio).toHaveAttribute('src',new RegExp(version+'/audio$'))
      await expect.poll(time).toBeGreaterThan(0.1)
      await button('Pause').click()
      await expect(seek).toBeEnabled()
      const duration=await audio.evaluate(a=>(a as HTMLAudioElement).duration)
      if (version===versions[2]) expect(duration).toBeGreaterThan(560)
      await seek.press('End')
      await seek.press('ArrowLeft')
      await seek.press('ArrowLeft')
      await expect.poll(time).toBeCloseTo(duration-2,1)
      await button('Play').click()
      await expect.poll(time).toBeGreaterThan(duration-1.9)
      await button('Next track').click()
    }
    await expect(button('Repair original')).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('Lost original.mp3')
    await page.screenshot({path:info.outputPath('computer-missing.png')})
    await button('Minimize player').click()
    await expect(button('Repair original')).toBeVisible()
    await button('Play River').click()
    await expect.poll(time).toBeGreaterThan(0.1)
    await page.locator('.player-links a').click()
    await expect(page.getByRole('heading',{name:'Up next'})).toBeVisible()
    await expect(audio).toHaveJSProperty('paused',false)
    await page.getByRole('navigation').getByText('Library').click()
    await button('Play Lost original').click()
    const pick=async(buffer:Buffer)=>{
      const chooser=page.waitForEvent('filechooser')
      await button('Repair original').click()
      await (await chooser).setFiles({name:'backup.mp3',mimeType:'audio/mpeg',buffer})
    }
    const wrong=Buffer.from(mp3)
    wrong[0]^=1
    await pick(wrong)
    await expect(page.getByRole('alert')).toContainText('doesn’t match')
    await pick(mp3)
    await expect(page.getByText(/Original restored/)).toBeVisible()
    await button('Play recording').click()
    await expect.poll(time).toBeGreaterThan(0.1)
    await expect(audio).toHaveAttribute('src',new RegExp(versions[3]+'/audio$'))
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(unexpected).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await context.close()
    await host?.close()
    if (db.isOpen) db.close()
    rmSync(folder,{recursive:true,force:true,maxRetries:4})
  }
})
