import {test,expect,type Page} from '@playwright/test'
import {createHash,randomUUID} from 'node:crypto'
import {writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import sharp from 'sharp'
import {session} from './session'
import {fixtures} from '../../trial/samples.ts'

async function trust(page:Page) {
  await page.evaluate(async()=>{await navigator.serviceWorker.ready})
  await page.getByRole('button',{name:'Artist account'}).click()
  await page.getByText('Trust this device for offline music').click()
  await page.getByRole('button',{name:'Trust device',exact:true}).click()
  await expect(page.locator('.offline-status')).toBeVisible()
  await page.locator('.offline-status summary').click()
}

async function listen(page:Page,seconds:number) {
  const audio=page.locator('audio')
  await expect.poll(()=>audio.evaluate((a:HTMLAudioElement)=>a.currentTime)).toBeGreaterThan(0)
  await audio.evaluate((a:HTMLAudioElement)=>a.pause())
  for (const time of [0,seconds/2,seconds-1]) {
    await audio.evaluate((a:HTMLAudioElement,time)=>{a.currentTime=time},time)
    await expect.poll(()=>audio.evaluate((a:HTMLAudioElement,time)=>a.seeking?999:Math.abs(a.currentTime-time),time)).toBeLessThan(1)
  }
}

test('E06 · quota, interrupted WAV, resume after reload, metadata only and missing storage',async({page,context},info)=>{
  test.setTimeout(90000)
  const {db,login,close,add,button,database}=await session(page)
  try {
    const first=add('Harbor')
    const track=db.prepare('SELECT trackId FROM track_versions WHERE id=?').get(first)!.trackId
    const cover=await sharp({create:{width:60,height:60,channels:3,background:'green'}}).webp().toBuffer()
    db.prepare('INSERT INTO track_covers(versionId,id,webp) VALUES(?,?,?)').run(first,randomUUID(),cover)
    const version=randomUUID()
    const samples=fixtures()
    const wav=Buffer.concat([samples.chunk('wav1',0)!,samples.chunk('wav1',1)!])
    wav.writeUInt32LE(wav.length-8,4)
    wav.writeUInt32LE(wav.length-44,40)
    const seconds=(wav.length-44)/176400
    writeFileSync(join(database+'.media',version+'.audio'),wav)
    db.prepare("INSERT INTO track_versions(id,trackId,ordinal,name,originalName,format,codec,bytes,seconds,sha256) VALUES(?,?,2,'Version 2','test.wav','wav','pcm_s16le',?,?,?)")
      .run(version,track,wav.length,seconds,createHash('sha256').update(wav).digest('hex'))
    await page.setViewportSize({width:375,height:812})
    await page.addInitScript(()=>{
      navigator.storage.estimate=async()=>({usage:0,quota:localStorage.room?50_000_000:2_000_000})
      navigator.storage.persist=async()=>false
      navigator.storage.persisted=async()=>false
      const fetch=window.fetch
      window.fetch=(input,init)=>{
        const range=new Headers(init?.headers).get('Range')
        if (range==='bytes=4000000-7999999' && !localStorage.cut) {
          localStorage.cut='yes'
          return Promise.reject(Error('simulated interruption'))
        }
        return fetch(input,init)
      }
    })
    const transfers:string[]=[]
    page.on('request',r=>{if(r.url().endsWith('/audio')) transfers.push(r.headers().range)})
    await login()
    await trust(page)
    const status=page.locator('.offline-status')
    await expect(status).toContainText('1 of 2 ready offline')
    await expect(status).toContainText('Free about')
    await expect(status).toContainText('Storage isn’t guaranteed')
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(375)
    await page.screenshot({path:info.outputPath('storage.png')})
    await page.evaluate(()=>{localStorage.room='yes'})
    await button('Retry').click()
    await expect(status).toContainText('Transfer interrupted')
    expect(transfers).toHaveLength(2)
    await page.reload()
    await expect(page.getByRole('heading',{name:'Your library'})).toBeVisible()
    await expect(status).toContainText('2 of 2 ready offline')
    expect(transfers.slice(1)).toEqual(['bytes=0-3999999','bytes=4000000-7999999'])
    db.prepare("UPDATE tracks SET title='Sea',revision=revision+1 WHERE id=?").run(track)
    await status.locator('summary').click()
    await button('Check again').click()
    await expect.poll(()=>page.evaluate(async()=>{
      const req=indexedDB.open('leerycs-private')
      const db=await new Promise<IDBDatabase>(resolve=>{req.onsuccess=()=>resolve(req.result)})
      const read=db.transaction('tracks').objectStore('tracks').getAll()
      const files=await new Promise<{title:string}[]>(resolve=>{read.onsuccess=()=>resolve(read.result)})
      db.close()
      return files.map(f=>f.title)
    })).toEqual(['Sea','Sea'])
    expect(transfers).toHaveLength(3)
    await page.evaluate(async id=>{
      const req=indexedDB.open('leerycs-private')
      const db=await new Promise<IDBDatabase>(resolve=>{req.onsuccess=()=>resolve(req.result)})
      const tx=db.transaction('tracks','readwrite')
      tx.objectStore('tracks').delete(id)
      await new Promise<void>(resolve=>{tx.oncomplete=()=>resolve()})
      db.close()
    },first)
    await button('Check again').click()
    await expect.poll(()=>transfers.length).toBe(4)
    await expect(status).toContainText('2 of 2 ready offline')
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByLabel('Saved track')).toHaveCount(0)
    await expect(page.locator('.recording strong')).toHaveText(['Sea · Version 1','Sea · Version 2'])
    await page.screenshot({path:info.outputPath('offline.png')})
    await button('Play all saved').click()
    await expect.poll(()=>page.locator('img.sleeve').evaluate((i:HTMLImageElement)=>i.naturalWidth)).toBe(60)
    await listen(page,8)
    await button('Next track').click()
    await listen(page,seconds)
  } finally {await close()}
})

test('I04 I05 · same original and device-specific copy, failed conversion, retry and listener isolation',async({page,browser,context})=>{
  test.setTimeout(90000)
  const {db,database,login,close,button,add,listener}=await session(page)
  const guest=await browser.newContext()
  try {
    const version=add('Evening')
    const source=fixtures().chunk('m4a',0)!
    const path=join(database+'.media',version+'.audio')
    writeFileSync(path,source)
    const hash=createHash('sha256').update(source).digest('hex')
    db.prepare("UPDATE track_versions SET format='m4a',codec='aac',bytes=?,sha256=? WHERE id=?").run(source.length,hash,version)
    const track=db.prepare('SELECT trackId FROM track_versions WHERE id=?').get(version)!.trackId
    const endpoint='/api/artist/tracks/'+track+'/versions/'+version+'/listening-copy'
    await login()
    const listenerPage=await guest.newPage()
    await listenerPage.goto(page.url())
    await listenerPage.getByLabel('Email address').fill(listener.email)
    await listenerPage.getByLabel('Password',{exact:true}).fill(listener.password)
    await listenerPage.getByRole('button',{name:'Sign in'}).click()
    await expect(listenerPage.getByRole('navigation')).toBeVisible()
    for (const url of [endpoint,'/api/artist/sync']) {
      expect(await listenerPage.evaluate(async u=>(await fetch(u)).status,url)).toBe(403)
    }
    const copies:string[]=[]
    page.on('request',r=>{if(r.url().endsWith(endpoint)) copies.push(r.url())})
    await page.evaluate(()=>{
      const load=HTMLMediaElement.prototype.load
      HTMLMediaElement.prototype.load=function(){
        if (!this.isConnected && this.src && !sessionStorage.rejectNext) {
          sessionStorage.rejectNext='done'
          this.dispatchEvent(new Event('error'))
          return
        }
        load.call(this)
      }
    })
    await page.route('**/listening-copy',route=>route.fulfill({status:503}),{times:1})
    await trust(page)
    const status=page.locator('.offline-status')
    await expect(status).toContainText('Listening copy failed')
    await expect(status).toContainText('0 of 1 ready offline')
    await page.evaluate(()=>sessionStorage.removeItem('rejectNext'))
    await button('Retry').click()
    await expect(status).toContainText('1 of 1 ready offline',{timeout:20000})
    await expect(status).toContainText('Listening copy')
    expect(copies.length).toBeGreaterThan(0)
    expect(readFileSync(path).equals(source)).toBe(true)
    await context.setOffline(true)
    await page.reload()
    await button('Play all saved').click()
    await listen(page,8)
    await context.setOffline(false)
    await page.getByRole('button',{name:'Artist account'}).click()
    await button('Sign out').click()
    await button('Sign out').click()
    await expect(page.getByLabel('Email address')).toBeVisible()
    await login()
    const before=copies.length
    await trust(page)
    await expect(status).toContainText('1 of 1 ready offline')
    expect(copies.length).toBe(before)
    await context.setOffline(true)
    await page.reload()
    await button('Play all saved').click()
    await listen(page,8)
    expect(await page.evaluate(async version=>{
      const req=indexedDB.open('leerycs-private')
      const db=await new Promise<IDBDatabase>(resolve=>{req.onsuccess=()=>resolve(req.result)})
      const read=db.transaction('tracks').objectStore('tracks').get(version)
      const blob=await new Promise<Blob>(resolve=>{read.onsuccess=()=>resolve(read.result.audio)})
      db.close()
      const buf=await blob.arrayBuffer()
      const digest=await crypto.subtle.digest('SHA-256',buf)
      return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
    },version)).toBe(hash)
  } finally {await guest.close();await close()}
})

test('E05 · incremental 100 MB WAV, failed storage commit, new offline tab and late seek',async({page,context})=>{
  test.setTimeout(100000)
  const {db,database,login,add,close,button}=await session(page)
  try {
    const first=add('Harbor')
    await login()
    await trust(page)
    const status=page.locator('.offline-status')
    await expect(status).toContainText('1 of 1 ready offline')
    const version=add('Long session')
    const samples=fixtures()
    const hash=createHash('sha256')
    for (let i=0;i<25;i++) {
      const part=samples.chunk('wav1',i)!
      hash.update(part)
      writeFileSync(join(database+'.media',version+'.audio'),part,{flag:i?'a':'w'})
    }
    const seconds=(100_000_000-44)/176400
    db.prepare("UPDATE track_versions SET format='wav',codec='pcm_s16le',bytes=100000000,seconds=?,sha256=? WHERE id=?")
      .run(seconds,hash.digest('hex'),version)
    const requests:string[]=[]
    page.on('request',r=>{if (r.url().endsWith('/audio')) requests.push(r.url())})
    await page.evaluate(()=>{
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function(value,key) {
        if (this.name==='tracks') {
          IDBObjectStore.prototype.put=put
          throw new DOMException('Quota exceeded','QuotaExceededError')
        }
        return put.call(this,value,key)
      }
    })
    await button('Check again').click()
    await expect(status).toContainText('Storage is full',{timeout:45000})
    await expect(status).toContainText('1 of 2 ready offline')
    await button('Retry').click()
    await expect(status).toContainText('2 of 2 ready offline',{timeout:30000})
    expect(requests.filter(url=>url.includes(first))).toHaveLength(0)
    expect(requests.filter(url=>url.includes(version))).toHaveLength(25)
    const url=page.url()
    await page.close()
    await context.setOffline(true)
    const offline=await context.newPage()
    await offline.goto(url)
    await expect(offline.locator('.offline-status')).toContainText('2 of 2 ready offline')
    await offline.getByRole('button',{name:'Play Long session · Version 1',exact:true}).click()
    await listen(offline,seconds)
    await offline.close()
  } finally {await close()}
})

test('Trusted phone layout opens a fresh tab with the trial service stopped',async({page,context})=>{
  test.setTimeout(60000)
  const {add,login,button,stopTrial,close}=await session(page)
  try {
    add('Offline session')
    await login()
    await page.evaluate(async()=>{await navigator.serviceWorker.ready})
    await button('Artist account').click()
    await button('Trust this device for offline music').click()
    await page.getByRole('checkbox',{name:/Enable offline Studio/}).check()
    await button('Trust device').click()
    await expect(page.locator('.offline-status')).toContainText('1 of 1 ready offline')
    await expect(page.getByText('Studio ready offline')).toBeVisible()
    const url=new URL('/',page.url()).href
    await stopTrial()
    await page.close()
    const phone=await context.newPage()
    await phone.setViewportSize({width:390,height:844})
    await phone.goto(url)
    await phone.getByRole('button',{name:'Play all saved'}).click()
    await listen(phone,8)
    await phone.getByRole('button',{name:'Minimize player'}).click()
    await phone.getByRole('button',{name:'Lyrics for Offline session · Version 1'}).click()
    await phone.getByLabel('Lyrics',{exact:true}).fill('Away from home')
    await phone.getByRole('button',{name:'Save on device'}).click()
    await phone.getByRole('button',{name:'Offline Studio'}).click()
    await expect(phone.locator('.studio-pending .result-row')).toHaveCount(1)
    await phone.reload()
    await phone.getByRole('button',{name:'Offline Studio'}).click()
    await phone.locator('.studio-pending .result-row').click()
    await expect(phone.getByLabel('Lyrics',{exact:true})).toHaveValue('Away from home')
    await phone.close()
  } finally {await close()}
})
