import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {afterEach,beforeEach,expect,it} from 'vitest'
import {libraryTarget,newPassword,openLibrary,provision} from '../server/accounts.ts'
import {setup,resetSavedLogins} from '../server/owner.ts'
import {startService} from '../server/service.ts'

const filename='leerycs.credentials.json'
let root:string
const hosts:Awaited<ReturnType<typeof startService>>[]=[]
beforeEach(()=>{
  root=mkdtempSync(join(tmpdir(),'leerycs-shared-'))
  writeFileSync(join(root,'index.html'),'<main>Library</main>')
})
afterEach(async()=>{
  for(const host of hosts.splice(0)) await host.close()
  rmSync(root,{recursive:true,force:true})
})

async function launch(local:string) {
  const host=await startService({database:libraryTarget(false,local).database,
    bundle:root,port:0,starter:resolve('starter')})
  hosts.push(host)
  const origin=host.origin
  return {
    async login(account:{email:string,password:string},status=200) {
      const res=await fetch(origin+'/api/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},
        body:JSON.stringify(account)})
      expect(res.status).toBe(status)
      return res.headers.get('set-cookie')?.split(';')[0]??''
    },
    get:(path:string,cookie='')=>fetch(origin+path,{headers:{cookie}})
  }
}

it('uses the same private logins on two PCs, with fresh sessions, private tracks and no feedback',async()=>{
  const owner=join(root,'owner'),clone=join(root,'clone')
  const old=await openLibrary(join(owner,'s03','test.sqlite'))
  const original={artist:{email:'artist@example.com',password:newPassword()},
    listener:{email:'listener@example.com',password:newPassword()}}
  try {await provision(old,original)} finally {old.close()}
  const pc=await launch(owner)
  const artistSession=await pc.login(original.artist)
  const listenerSession=await pc.login(original.listener)
  await resetSavedLogins('both',owner)
  expect((await pc.get('/api/artist/tracks',artistSession)).status).toBe(401)
  expect((await pc.get('/api/listener/shared',listenerSession)).status).toBe(401)
  await pc.login(original.artist,401)
  await pc.login(original.listener,401)
  mkdirSync(clone)
  copyFileSync(join(owner,filename),join(clone,filename))
  const pair=JSON.parse(readFileSync(join(clone,filename),'utf8'))
  const local=await pc.login(pair.artist)
  await pc.login(pair.listener)
  await setup(false,true,clone)
  const second=await launch(clone)
  expect((await second.get('/api/artist/tracks',local)).status).toBe(401)
  expect((await second.get('/.local/'+filename)).status).toBe(404)
  const a=await second.login(pair.artist)
  const l=await second.login(pair.listener)
  const catalog=await (await second.get('/api/artist/tracks',a)).json()
  expect(catalog.tracks).toHaveLength(17)
  expect(catalog.versions).toHaveLength(19)
  expect(catalog.versions.every((v:{feedbackCount:number})=>v.feedbackCount===0)).toBe(true)
  expect((await second.get('/api/artist/tracks',l)).status).toBe(403)
  expect((await (await second.get('/api/listener/shared',l)).json()).tracks).toEqual([])
  await resetSavedLogins('artist',owner)
  const replacement=JSON.parse(readFileSync(join(owner,filename),'utf8'))
  await pc.login(replacement.artist)
  await pc.login(pair.listener)
  copyFileSync(join(owner,filename),join(clone,filename))
  await setup(false,true,clone)
  await second.login(pair.artist)
  await second.login(replacement.artist,401)
  expect(existsSync(join(owner,filename+'.pending'))).toBe(false)
},30000)

it('fails closed when the shared file is missing or malformed, without logging its contents',async()=>{
  const local=join(root,'missing')
  await expect(setup(false,true,local)).rejects.toThrow(/Ask the owner/)
  writeFileSync(join(local,filename),'broken private data')
  await expect(setup(false,true,local)).rejects.toThrow(/^Invalid private account file\. Ask the owner for a fresh copy\.$/)
  const db=await openLibrary(libraryTarget(false,local).database)
  try {expect(db.prepare('SELECT count(*) n FROM user').get()?.n).toBe(0)}
  finally {db.close()}
})
