import {expect,type Page} from '@playwright/test'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {openLibrary,provision,newPassword} from '../../server/accounts.ts'
import {startService} from '../../server/service.ts'
import {fixtures} from '../../trial/samples.ts'

export async function session(page:Page) {
  const tls=process.env.S04_WIFI==='1'?(await import('../../server/phone.ts')).phoneTLS():undefined
  const dir=mkdtempSync(join(tmpdir(),'leerycs-test-'))
  const database=join(dir,'test.sqlite')
  const db=await openLibrary(database)
  const artist={email:'artist@example.com',password:newPassword()}
  const listener={email:'listener@example.com',password:newPassword()}
  await provision(db,{artist,listener})
  const host=await startService({database,bundle:resolve('dist'),port:0,tls})
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const nav=(name:string)=>page.getByRole('navigation').getByText(name).click()
  async function login(account=artist) {
    await page.goto(host.origin)
    await page.getByLabel('Email address').fill(account.email)
    await page.getByLabel('Password',{exact:true}).fill(account.password)
    await button('Sign in').click()
    await expect(page.getByRole('navigation')).toBeVisible()
  }
  function add(title:string,missing=false) {
    const id=randomUUID(),version=randomUUID()
    const data=fixtures().chunk('mp3',0)!
    if (!missing) writeFileSync(join(database+'.media',version+'.audio'),data)
    db.prepare("INSERT INTO tracks(id,owner,title,createdAt,description) SELECT ?,userId,?,1,'' FROM library_role WHERE role='artist'").run(id,title)
    db.prepare("INSERT INTO track_versions(id,trackId,ordinal,name,originalName,format,codec,bytes,seconds,sha256) VALUES(?,?,1,'Version 1','test.mp3','mp3','mp3',?,8,?)")
      .run(version,id,data.byteLength,createHash('sha256').update(data).digest('hex'))
    return version
  }
  async function close(){
    await host.close()
    db.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:4})
    expect(errors).toEqual([])
  }
  return {button,nav,db,artist,listener,login,add,close,database,origin:host.origin,stopTrial:host.close}
}
