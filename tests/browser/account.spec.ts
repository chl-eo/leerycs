import {test,expect,type Page} from '@playwright/test'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {newPassword,openLibrary,provision,recover} from '../../server/accounts.ts'
import {startService} from '../../server/service.ts'
import {createHash,randomUUID} from 'node:crypto'
import {fixtures} from '../../trial/samples.ts'

const artist={email:'artist@example.com',password:newPassword()}
const listener={email:'listener@example.com',password:newPassword()}
async function login(page:Page,account:typeof artist) {
  await page.getByLabel('Email address').fill(account.email)
  await page.getByLabel('Password',{exact:true}).fill(account.password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await expect(page.getByRole('navigation')).toBeVisible()
}
async function signOut(page:Page) {
  await page.getByRole('button',{name:/^(Artist|Listener) account$/}).click()
  await page.getByRole('button',{name:'Sign out'}).click()
  await expect(page.getByRole('heading',{name:'Sign out?'})).toBeVisible()
  await page.getByRole('button',{name:'Sign out'}).click()
  await expect(page.getByRole('navigation')).toHaveCount(0)
}

test('A03 · login, recovery, role navigation, trusted offline playback and cleanup',async({page,context},info)=>{
  test.setTimeout(90000)
  const dir=mkdtempSync(join(tmpdir(),'s03-browser-'))
  const database=join(dir,'browser.sqlite')
  const db=await openLibrary(database)
  await provision(db,{artist,listener})
  // An opt-in smoke run uses the same local HTTPS configuration as the phone.
  const tls=process.env.S03_WIFI==='1'?(await import('../../server/phone.ts')).phoneTLS():undefined
  const host=await startService({database,bundle:resolve('dist'),port:0,tls})
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  try {
    await page.goto(host.origin)
    const email=page.getByLabel('Email address')
    const pass=page.getByLabel('Password',{exact:true})
    await expect(email).toBeVisible()
    for (const [width,height] of [[1366,820],[390,844],[320,680]]) {
      await page.setViewportSize({width,height})
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
      await page.screenshot({path:info.outputPath('sign-in-'+width+'.png'),fullPage:true})
    }
    await page.setViewportSize({width:390,height:844})
    await email.fill(artist.email)
    await page.keyboard.press('Tab')
    await expect(pass).toBeFocused()
    await pass.fill('wrong')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Space')
    await expect(pass).toHaveAttribute('type','text')
    await pass.press('Enter')
    await expect(page.getByRole('alert')).toHaveText(/email and password/)
    await expect(email).toHaveValue(artist.email)
    await page.getByRole('button',{name:'Use Evergreen dark mode'}).click()
    await page.screenshot({path:info.outputPath('error.png'),fullPage:true})
    await page.getByText('Forgot your password?').click()
    await expect(page.getByText(/accounts:reset -- artist/)).toBeVisible()
    await page.getByText('Back to sign in').click()
    await expect(email).toHaveValue(artist.email)
    await login(page,listener)
    await expect(page.locator('nav a')).toHaveText(['Shared','Queue','Thread'])
    await expect(page.getByRole('button',{name:'Add music'})).toHaveCount(0)
    await page.goto(host.origin+'/#notebook')
    await expect(page.getByText('Shared with you')).toBeVisible()
    await page.screenshot({path:info.outputPath('listener.png'),fullPage:true})
    await page.evaluate(async()=>{await navigator.serviceWorker.ready})
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText('Library unavailable')).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await context.setOffline(false)
    await page.reload()
    await expect(page.locator('nav a')).toHaveCount(3)
    const sibling=await context.newPage()
    await sibling.goto(host.origin)
    await expect(sibling.locator('nav a')).toHaveCount(3)
    await signOut(page)
    await expect(sibling.getByLabel('Email address')).toBeVisible()
    await sibling.close()
    await page.reload()
    await expect(email).toBeVisible()
    await login(page,artist)
    await expect(page.locator('nav a')).toHaveText(['Library','Notebook','Favorites','Queue','Feedback'])
    const changed={...artist,password:newPassword()}
    await recover(db,'artist',changed.password)
    await page.reload()
    await login(page,changed)
    await page.getByRole('button',{name:'Artist account'}).click()
    const version=randomUUID(),track=randomUUID()
    const data=fixtures().chunk('mp3',0)!
    writeFileSync(join(database+'.media',version+'.audio'),data)
    db.prepare("INSERT INTO tracks(id,owner,title,createdAt) SELECT ?,userId,'Offline sample',1 FROM library_role WHERE role='artist'").run(track)
    db.prepare("INSERT INTO track_versions(id,trackId,ordinal,name,originalName,format,codec,bytes,seconds,sha256) VALUES(?,?,1,'Version 1','test.mp3','mp3','mp3',?,8,?)")
      .run(version,track,data.byteLength,createHash('sha256').update(data).digest('hex'))
    await page.getByText('Trust this device for offline music').click()
    await page.getByRole('button',{name:'Trust device'}).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('1 of 1 ready offline')).toBeVisible()
    await page.evaluate(async version=>{
      const open=indexedDB.open('leerycs-private')
      const db=await new Promise<IDBDatabase>(resolve=>{open.onsuccess=()=>resolve(open.result)})
      const tx=db.transaction(['tracks','device','queue'],'readwrite')
      const read=tx.objectStore('device').get('artist')
      read.onsuccess=()=>{
        tx.objectStore('tracks').put({owner:read.result.owner,title:'Unfinished',complete:false},'two')
        localStorage.setItem('leerycs.queue.artist.'+read.result.owner,JSON.stringify({
          upcoming:[{id:'a',key:'two'},{id:'b',key:version},{id:'c',key:'two'}],history:[],elapsed:0,heard:false,
        }))
        tx.objectStore('queue').put(['one'],'songs')
        localStorage.setItem('leerycs.queue','one')
      }
      await new Promise<void>(resolve=>{tx.oncomplete=()=>resolve()})
      db.close()
    },version)
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading',{name:'Saved music',exact:true})).toBeVisible()
    await page.getByRole('navigation').getByText('Queue').click()
    await expect(page.getByText('Unavailable offline',{exact:true})).toHaveCount(2)
    await expect(page.getByText('Unfinished')).toHaveCount(0)
    await page.getByRole('button',{name:'Play queue'}).click()
    await expect.poll(()=>page.locator('audio').evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
    await expect(page.locator('[data-entry]')).toHaveCount(2)
    await expect(page.getByRole('button',{name:'Next track'})).toBeDisabled()
    await page.getByRole('navigation').getByText('Saved').click()
    await page.getByRole('button',{name:'Offline sample · Version 1',exact:true}).click()
    await page.getByRole('button',{name:'Minimize player'}).click()
    await page.locator('audio').evaluate(a=>(a as HTMLAudioElement).play())
    await expect.poll(()=>page.locator('audio').evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
    await context.setOffline(false)
    await page.getByRole('button',{name:/Reconnect|Sign in/}).click()
    await expect.poll(()=>page.evaluate(async()=> (await fetch('/api/artist/sync')).status)).toBe(401)
    if (await email.isVisible()) await page.getByText('Back to saved music').click()
    await context.setOffline(true)
    await signOut(page)
    await expect(page.getByText('Library unavailable')).toBeVisible()
    await expect(page.locator('audio')).toHaveCount(0)
    await context.setOffline(false)
    await page.reload()
    await expect(email).toBeVisible()
    expect(await page.evaluate(async()=>{
      const open=indexedDB.open('leerycs-private')
      const db=await new Promise<IDBDatabase>(resolve=>{open.onsuccess=()=>resolve(open.result)})
      const counts=await Promise.all(['device','queue','tracks'].map(key=>new Promise<number>(resolve=>{
        const req=db.transaction(key).objectStore(key).count()
        req.onsuccess=()=>resolve(req.result)
      })))
      db.close()
      return [...counts,localStorage.getItem('leerycs.queue'),localStorage.getItem('leerycs.theme')]
    })).toEqual([0,0,0,null,'dark'])
    expect(errors).toEqual([])
  } finally {
    db.close()
    await host.close()
    rmSync(dir,{recursive:true,force:true})
  }
})
