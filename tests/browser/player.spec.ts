import { test,expect } from '@playwright/test'
import { randomUUID,createHash } from 'node:crypto'
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve,join } from 'node:path'
import { openLibrary,provision,newPassword } from '../../server/accounts.ts'
import { startService } from '../../server/service.ts'
import { fixtures } from '../../trial/samples.ts'

test('A06 · uninterrupted playback, seek, history, blocked playback, role boundaries and revocation',async({page},info)=>{
  test.setTimeout(75000)
  const dir=mkdtempSync(join(tmpdir(),'s07-player-'))
  const database=join(dir,'test.sqlite')
  const db=await openLibrary(database)
  const artist={email:'artist@example.com',password:newPassword()}
  const listener={email:'listener@example.com',password:newPassword()}
  await provision(db,{artist,listener})
  const tls=process.env.S04_WIFI==='1'?(await import('../../server/phone.ts')).phoneTLS():undefined
  const host=await startService({database,bundle:resolve('dist'),port:0,tls})
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const nav=(name:string)=>page.getByRole('navigation').getByText(name).click()
  const audio=page.locator('audio')
  const time=()=>audio.evaluate(a=>(a as HTMLAudioElement).currentTime)
  const seek=page.getByRole('slider',{name:'Seek'})
  async function login(account:typeof artist) {
    await page.getByLabel('Email address').fill(account.email)
    await page.getByLabel('Password',{exact:true}).fill(account.password)
    await button('Sign in').click()
    await expect(page.getByRole('navigation')).toBeVisible()
  }
  try {
    const samples=fixtures()
    function add(title:string,format:'m4a'|'mp3',index:number) {
      const id=randomUUID(),version=randomUUID()
      const data=samples.chunk(format,0)!
      writeFileSync(join(database+'.media',version+'.audio'),data)
      db.prepare("INSERT INTO tracks(id,owner,title,createdAt,description) SELECT ?,userId,?,?,'Private arrangement' FROM library_role WHERE role='artist'").run(id,title,index)
      db.prepare("INSERT INTO track_versions(id,trackId,ordinal,name,originalName,format,codec,bytes,seconds,sha256) VALUES(?,?,1,'Version 1',?,?,?,?,8,?)")
        .run(version,id,'recording.'+format,format,format==='m4a'?'aac':'mp3',data.byteLength,createHash('sha256').update(data).digest('hex'))
      return version
    }
    const first=add('Still Water','m4a',1)
    add('Daybreak','mp3',2)
    await page.goto(host.origin)
    await login(artist)
    await button('Play Still Water').click()
    await expect(audio).toHaveCount(1)
    const original=await audio.elementHandle()
    await expect.poll(time).toBeGreaterThan(0.15)
    await expect(button('Next track')).toBeDisabled()
    await button('Pause').click()
    await expect(seek).toBeEnabled()
    await seek.click()
    await expect.poll(time).toBeCloseTo(4,0)
    await seek.press('Home')
    await seek.press('ArrowRight')
    await expect.poll(time).toBeCloseTo(1,1)
    await page.screenshot({path:info.outputPath('desktop-player.png')})
    await button('Track details').click()
    const dialog=page.getByRole('dialog')
    await expect(dialog.getByText('Private arrangement')).toHaveCount(0)
    await expect(dialog.getByText('Add to queue')).toBeEnabled()
    await dialog.getByText('Versions').click()
    await expect(page.getByRole('dialog',{name:'Versions'}).getByText('Default',{exact:true})).toBeVisible()
    await button('Back to track details').click()
    await button('Back to player').click()
    await button('Play').click()
    await nav('Notebook')
    await expect.poll(time).toBeGreaterThan(1.3)
    await expect(button('Pause')).toBeVisible()
    await button('Pause').click()
    const position=await time()
    await nav('Favorites')
    await expect.poll(time).toBeCloseTo(position,1)
    expect(await audio.evaluate((el,other)=>el===other,original)).toBe(true)
    await page.screenshot({path:info.outputPath('desktop-bar.png')})
    await button('Use Evergreen dark mode').click()
    await page.setViewportSize({width:375,height:812})
    await button('Open player for Still Water').click()
    await expect.poll(time).toBeCloseTo(position,1)
    await expect(seek).toHaveAttribute('aria-valuetext',/0:0[1-7] of 0:08/)
    await page.screenshot({path:info.outputPath('phone-player.png')})
    await page.locator('.player-links a').click()
    await expect(page.getByRole('heading',{name:'Up next'})).toBeVisible()
    await nav('Library')
    await page.screenshot({path:info.outputPath('phone-bar.png')})
    for (const width of [320,390,681,800,820,1024]) {
      await page.setViewportSize({width,height:812})
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
    }
    await page.evaluate(()=>{
      const original=HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play=function(){
        HTMLMediaElement.prototype.play=original
        return Promise.reject(new DOMException('Simulated autoplay denial','NotAllowedError'))
      }
    })
    await page.setViewportSize({width:320,height:640})
    await button('Play Daybreak').click()
    await expect(page.getByRole('alert')).toContainText('Retry')
    await expect(button('Retry')).toBeInViewport({ratio:1})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320)
    await expect(button('Play')).toBeVisible()
    await button('Minimize player').click()
    await button('Retry').click()
    await expect.poll(time).toBeGreaterThan(0.1)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await button('Open player for Daybreak').click()
    await button('Pause').click()
    await seek.evaluate(el=>{
      const input=el as HTMLInputElement
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!
      set.call(input,'3.1')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    await expect.poll(time).toBeCloseTo(3.1,1)
    await button('Previous track').click()
    await expect.poll(time).toBe(0)
    await expect(page.getByRole('heading',{name:'Daybreak'})).toBeVisible()
    await button('Previous track').click()
    await expect(page.getByRole('heading',{name:'Still Water'})).toBeVisible()
    await expect.poll(time).toBeGreaterThan(0)
    expect(await audio.evaluate((el,other)=>el===other,original)).toBe(true)
    await seek.press('End')
    await expect(button('Play')).toBeVisible()
    await expect(button('Next track')).toBeDisabled()
    await button('Play').click()
    await expect.poll(time).toBeLessThan(3)
    await button('Add music').click()
    await button('Import audio').click()
    await page.getByLabel('Audio file').setInputFiles({name:'preview.mp3',mimeType:'audio/mpeg',buffer:samples.chunk('mp3',0)!})
    await page.getByLabel('Local preview').evaluate(a=>(a as HTMLAudioElement).play())
    await expect(page.getByLabel('Music playback')).toHaveJSProperty('paused',true)
    await button('Close').click()
    await expect(audio).toHaveCount(1)
    await button('Play').click()
    await button('Artist account').click()
    await button('Sign out').click()
    await button('Sign out').click()
    await expect(audio).toHaveCount(0)
    expect(await original!.evaluate(el=>(el as HTMLAudioElement).paused && !el.hasAttribute('src'))).toBe(true)
    db.prepare("UPDATE track_versions SET visibility='public' WHERE id=?").run(first)
    db.prepare("INSERT INTO version_access SELECT userId,? FROM library_role WHERE role='listener'").run(first)
    await login(listener)
    await button('Play Still Water').click()
    await expect.poll(time).toBeGreaterThan(0)
    await expect(button('Track details')).toHaveCount(0)
    await expect(page.getByText('Private arrangement')).toHaveCount(0)
    await expect(page.getByText('Version 1')).toHaveCount(0)
    db.prepare('DELETE FROM version_access WHERE versionId=?').run(first)
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await expect(page.getByText('Nothing playing')).toBeVisible({timeout:8000})
    await expect(audio).not.toHaveAttribute('src',/.+/)
    expect(errors).toEqual([])
  } finally {
    await host.close()
    db.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:4})
  }
})
