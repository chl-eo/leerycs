import { randomUUID } from 'node:crypto'
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect,it } from 'vitest'
import { newPassword,openLibrary,provision } from '../server/accounts.ts'
import { startService } from '../server/service.ts'
import { fixtures } from '../trial/samples.ts'
import { referenceURL,searchKey } from '../shared/writing.ts'

it('U05 / U09 normalizes search text and only accepts explicit HTTPS addresses',()=>{
  expect(searchKey('  SUN    cafe\u0301 \n')).toBe('sun café')
  expect(referenceURL(' HTTPS://demo.example.com/path?q=x#part ')?.host).toBe('demo.example.com')
  for (const url of ['','http://example.org','https:example.org','https:///example.org','//demo','javascript:alert(1)',
    'data:text/plain,test','https://user:secret@example.org','https://a.example\\@b.example','https://x y.org'])
    expect(referenceURL(url)).toBeNull()
})

it('U05 / U09 / U15 saves, applies, searches and stars only authorized records without overwriting newer text',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'s20-writing-'))
  const database=join(dir,'test.sqlite')
  writeFileSync(join(dir,'index.html'),'<!doctype html><title>Writing test</title>')
  const db=await openLibrary(database)
  const accounts={artist:{email:'artist@example.com',password:newPassword()},listener:{email:'listener@example.com',password:newPassword()}}
  await provision(db,accounts)
  const host=await startService({database,bundle:dir,port:0})
  const origin=host.origin
  const json={'Content-Type':'application/json',origin}
  async function login(role:keyof typeof accounts) {
    const result=await fetch(origin+'/api/login',{method:'POST',headers:json,body:JSON.stringify(accounts[role])})
    return result.headers.get('set-cookie')!.split(';')[0]
  }
  try {
    const artist=await login('artist'),listener=await login('listener')
    const call=(path:string,body?:object,cookie=artist,method=body?'PUT':'GET')=>fetch(origin+'/api/artist/'+path,{
      method,headers:{...json,cookie},body:body?JSON.stringify(body):undefined,
    })
    const get=async(path:string)=> (await call(path)).json()
    const one='notes/'+randomUUID(),two='notes/'+randomUUID()
    const draft={title:'',reference:'https://example.org/private',revision:0,body:'First verse\n\n  Hidden line\n'}
    expect((await call(one,{...draft,reference:'javascript:alert(1)'})).status).toBe(400)
    expect((await (await call(one,draft)).json()).note.title).toBe('Untitled 1')
    expect((await (await call(two,draft)).json()).note.title).toBe('Untitled 2')
    const upload=async(title:string)=>{
      const id=randomUUID()
      const path='uploads/'+id
      const response=await fetch(origin+'/api/artist/'+path,{method:'POST',headers:{origin,cookie:artist,
        'X-Audio-Name':'demo.mp3','Content-Type':'audio/mpeg'},body:new Uint8Array(fixtures().chunk('mp3',0)!)})
      expect(response.ok).toBe(true)
      const saved=await call(path+'/finish',{title,lyrics:'Sun\n\nMoon\n',description:'Private notes'},artist,'POST')
      return (await saved.json()).track
    }
    const song=await upload(''),demo=await upload('Demo session')
    expect(song.title).toBe('Untitled 3')
    const a='tracks/'+song.id,b='tracks/'+demo.id
    expect((await get(a)).lyrics).toBe('Sun\n\nMoon\n')
    for (const path of [one,two,b]) expect((await call(path+'/favorite',{starred:true})).status).toBe(200)
    const apply={id:demo.id,revision:1,versions:[demo.versionId]}
    expect((await call(one,{...draft,title:'  Demo SESSION  ',revision:1,apply})).status).toBe(200)
    expect((await get(one)).note).toMatchObject({body:draft.body,title:'Demo SESSION 1',trackId:demo.id,starred:1})
    expect(await get(b)).toMatchObject({details:{title:'Demo session'},lyrics:draft.body,revision:2})
    expect((await get(a)).lyrics).toBe('Sun\n\nMoon\n')
    expect((await call(one,{...draft,revision:1,body:'too late'})).status).toBe(409)
    expect((await call(one,{...draft,revision:2,body:'stale track',apply})).status).toBe(409)
    expect((await get(one)).note.body).toBe(draft.body)
    expect((await call(one,{...draft,revision:2,title:'Revised',body:'later changes'})).status).toBe(200)
    expect((await get(b)).lyrics).toBe(draft.body)
    expect((await call(b,{revision:1,lyrics:'stale'},artist,'PATCH')).status).toBe(409)
    expect((await call(b,{revision:2,lyrics:'Another chorus',title:'DEMO    Session'},artist,'PATCH')).status).toBe(200)
    expect((await get('search?q=%20demo%20session%20')).tracks).toEqual([demo.id])
    expect((await get('search?q=hidden')).notes).toEqual([two.slice(6)])
    expect(await get('search?q=chorus')).toEqual({tracks:[],notes:[]})
    expect((await get('tracks')).tracks.find((t:{id:string})=>t.id===demo.id).starred).toBe(1)
    db.prepare("UPDATE track_versions SET visibility='public' WHERE id=?").run(demo.versionId)
    db.prepare("INSERT INTO version_access SELECT userId,? FROM library_role WHERE role='listener'").run(demo.versionId)
    const shared=async(q:string)=>(await fetch(origin+'/api/listener/shared?q='+q,{headers:{cookie:listener}})).json()
    expect(await shared('demo%20session')).toEqual({tracks:[{title:'DEMO    Session',audio:'/api/listener/shared/'+demo.versionId+'/audio'}]})
    for(const word of ['hidden','private','chorus','revised','example.org']) expect(await shared(word)).toEqual({tracks:[]})
    for (const path of ['notes',one,'search?q=demo',a,b]) {
      expect((await call(path,undefined,listener)).status).toBe(403)
      expect((await call(path,undefined,'')).status).toBe(401)
    }
    for (const path of [one,one+'/favorite',b+'/favorite']) expect((await call(path,draft,listener)).status).toBe(403)
    db.prepare('DELETE FROM version_access').run()
    expect(await shared('demo')).toEqual({tracks:[]})
    db.prepare('DELETE FROM track_versions WHERE trackId=?').run(demo.id)
    expect(db.prepare('SELECT starred FROM tracks WHERE id=?').get(demo.id)?.starred).toBe(1)
    db.prepare('DELETE FROM tracks WHERE id=?').run(demo.id)
    expect((await get(one)).note.trackId).toBeNull()
    expect((await call(b+'/favorite',{starred:true})).status).toBe(404)
    expect((await get('tracks')).tracks.some((t:{starred:number})=>t.starred)).toBe(false)
  } finally {
    await host.close()
    db.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:4})
  }
},30000)
