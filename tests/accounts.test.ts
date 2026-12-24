import {afterEach,beforeEach,expect,it} from 'vitest'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {newPassword,openLibrary,provision,recover,reserveAttempt} from '../server/accounts.ts'
import {startService} from '../server/service.ts'

let folder:string
let db:Awaited<ReturnType<typeof openLibrary>>
let host:Awaited<ReturnType<typeof startService>>
const artist={email:'artist@example.com',password:newPassword()}
const listener={email:'listener@example.com',password:newPassword()}
const pair={artist,listener}
beforeEach(async()=>{
  folder=mkdtempSync(join(tmpdir(),'s03-access-'))
  writeFileSync(join(folder,'index.html'),'test')
  const database=join(folder,'test.sqlite')
  db=await openLibrary(database)
  await provision(db,pair)
  host=await startService({database,bundle:folder,port:0})
})
afterEach(async()=>{
  await host.close()
  db.close()
  rmSync(folder,{recursive:true,force:true})
})
function call(path:string,cookie='',body?:object,origin=host.origin) {
  return fetch(host.origin+'/api/'+path,{
    headers:{origin,cookie,'Content-Type':'application/json'},method:body?'POST':'GET',
    body:body?JSON.stringify(body):undefined,
  })
}
async function login(account:typeof artist) {
  const res=await call('login','',account)
  expect(res.status).toBe(200)
  const token=res.headers.get('Set-Cookie')!
  expect(token).toContain('HttpOnly')
  expect(token).toContain('Secure')
  expect(token).toContain('SameSite=Strict')
  expect(await res.json()).toEqual({user:{id:expect.any(String),email:account.email,role:account.email.split('@')[0]}})
  return token.split(';')[0]
}
it('I03 provisions exactly once, rejects registration and enforces both role boundaries',async()=>{
  await expect(provision(db,pair)).rejects.toThrow(/already/)
  expect(db.prepare('SELECT COUNT(*) n FROM user').get()!.n).toBe(2)
  expect(db.prepare('SELECT password FROM account').all().map(a=>a.password)).not.toContain(artist.password)
  for (const path of ['auth/sign-up/email','auth/sign-in/email','auth/reset-password','register','reset']) {
    expect((await call(path,'',artist)).status).toBe(404)
  }
  expect((await call('login','',artist,'https://other.invalid')).status).toBe(403)
  expect((await call('artist/sync')).status).toBe(401)
  const a=await login(artist)
  const l=await login({...listener,...{role:'artist'}})
  expect((await call('artist/sync',a)).status).toBe(200)
  expect((await call('artist/sync',l)).status).toBe(403)
  expect((await call('listener/shared',a)).status).toBe(403)
  expect((await call('listener/shared',l)).status).toBe(200)
  expect((await call('logout',a,{},'https://other.invalid')).status).toBe(403)
  expect((await call('logout',a,{})).status).toBe(200)
  expect((await call('artist/sync',a)).status).toBe(401)
  expect((await call('listener/shared',l)).status).toBe(200)
  db.prepare('UPDATE session SET expiresAt=?').run(new Date(0).toISOString())
  expect((await call('listener/shared',l)).status).toBe(401)
})
it('I03 owner recovery invalidates all sessions and only replaces the requested password',async()=>{
  const a=await login(artist)
  const b=await login(artist)
  const l=await login(listener)
  const password=newPassword()
  await recover(db,'artist',password)
  for (const cookie of [a,b]) expect((await call('artist/sync',cookie)).status).toBe(401)
  expect((await call('login','',artist)).status).toBe(401)
  await login({...artist,password})
  expect((await call('listener/shared',l)).status).toBe(200)
})
it('I03 returns the same failure for unknown and wrong credentials and limits retries',async()=>{
  for (const email of ['unknown@example.com',artist.email]) {
    const response=await call('login','',{email,password:'wrong'})
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({})
  }
  for (let i=0;i<4;i++) await call('login','',{email:artist.email.toUpperCase(),password:'wrong'})
  const blocked=await call('login','',artist)
  expect(blocked.status).toBe(429)
  expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0)
  expect(reserveAttempt(db,artist.email,'other device',Date.now()+61000)).toBe(0)
})
