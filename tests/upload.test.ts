import {afterAll,beforeAll,expect,it,vi} from 'vitest'
import {mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {open} from 'node:fs/promises'
import {request} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import {newPassword,openLibrary,provision} from '../server/accounts.ts'
import {startService} from '../server/service.ts'
import {byteRange} from '../server/media.ts'
import {formats,invalidFile,type Format} from '../shared/audio.ts'
import {fixtures} from '../trial/samples.ts'
import sharp from 'sharp'
import {prepareCover} from '../server/cover.ts'
import {maxPhotoBytes} from '../shared/cover.ts'

vi.mock('node:fs/promises',async original=>{
  const fs=await original<typeof import('node:fs/promises')>()
  return {...fs,open:vi.fn(fs.open)}
})

const folder=mkdtempSync(join(tmpdir(),'s04-import-'))
const database=join(folder,'test.sqlite')
const store=database+'.media'
const options={database,bundle:folder,port:0}
const pair={
  artist:{email:'artist@example.com',password:newPassword()},
  listener:{email:'listener@example.com',password:newPassword()},
}
const samples=fixtures()
let host:Awaited<ReturnType<typeof startService>>
let db:Awaited<ReturnType<typeof openLibrary>>
let artist:string
let listener:string
const list=(cookie=artist)=>fetch(host.origin+'/api/artist/tracks',{headers:{cookie}})
const count=()=>Number(db.prepare('SELECT count(*) AS n FROM track_versions').get()!.n)
const files=()=>readdirSync(store)
const path=(key:string)=>host.origin+'/api/artist/uploads/'+key
const audio=(key:string)=>host.origin+'/api/artist/tracks/'+key+'/audio'
const headers=(cookie:string)=>({cookie,origin:host.origin})

async function login(role:keyof typeof pair) {
  const response=await fetch(host.origin+'/api/login',{method:'POST',body:JSON.stringify(pair[role]),
    headers:{origin:host.origin,'Content-Type':'application/json'}})
  return response.headers.get('set-cookie')!.split(';')[0]
}
function put(key:string,name:string,body:Buffer,who=artist,type='application/octet-stream') {
  return fetch(path(key),{method:'POST',headers:{...headers(who),'Content-Type':type,
    'X-Audio-Name':encodeURIComponent(name)},body:new Uint8Array(body)})
}
function finish(key:string,who=artist) {
  return fetch(path(key)+'/finish',{method:'POST',headers:headers(who)})
}

beforeAll(async()=>{
  writeFileSync(join(folder,'index.html'),'test')
  db=await openLibrary(database)
  await provision(db,pair)
  host=await startService(options)
  artist=await login('artist')
  listener=await login('listener')
},20000)
afterAll(async()=>{
  await host?.close()
  db?.close()
  rmSync(folder,{recursive:true,force:true})
})

function boundary(format:Format) {
  const output=Buffer.alloc(formats[format].limit)
  if (format==='wav') {
    for (let i=0;i<25;i++) samples.chunk('wav1',i)!.copy(output,i*4_000_000)
  } else if (format==='m4a') {
    const recording=samples.chunk('m4a',0)!
    recording.copy(output)
    output.writeUInt32BE(output.length-recording.length,recording.length)
    output.write('free',recording.length+4)
  } else {
    // Whole constant-bitrate frames, with the exact remaining bytes in an ID3 padding block.
    const frames=execFileSync(ffmpeg.path,['-v','error','-f','lavfi','-i','sine=sample_rate=48000:duration=1',
      '-c:a','libmp3lame','-b:a','320k','-reservoir','0','-write_xing','0','-id3v2_version','0','-f','mp3','pipe:1'],{windowsHide:true})
    const padding=output.length%frames.length
    output.write('ID3')
    output[3]=4
    for(let i=0;i<4;i++) output[9-i]=((padding-10)>>(7*i))&127
    output.fill(frames,padding)
  }
  return output
}

for (const ext of ['m4a','wav','mp3'] as const) {
  it('U06 / I02 accepts the exact '+ext+' limit, preserves bytes and handles range requests',async()=>{
    const input=boundary(ext)
    expect(invalidFile('test.'+ext,input.length,formats[ext].mime)).toBeNull()
    expect(invalidFile('test.'+ext,input.length+1,'')).toContain('MB')
    const id=randomUUID()
    const before=count()
    const response=await put(id,'Phone.'+ext,input,artist,formats[ext].mime)
    expect(await response.json()).toMatchObject({ready:true,nextTitle:'Untitled 1'})
    expect(count()).toBe(before)
    const {track}=await (await finish(id)).json()
    expect(track).toMatchObject({id,format:ext,bytes:input.length,versionName:'Version 1',visibility:'private'})
    expect(readFileSync(join(store,track.versionId+'.audio')).equals(input)).toBe(true)
    expect((await fetch(audio(id))).status).toBe(401)
    expect((await fetch(audio(id),{headers:{cookie:listener,Range:'bytes=0-9'}})).status).toBe(403)
    const partial=await fetch(audio(id),{headers:{cookie:artist,Range:'bytes=2-11'}})
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe('bytes 2-11/'+input.length)
    expect(partial.headers.get('cache-control')).toBe('no-store')
    expect(Buffer.from(await partial.arrayBuffer()).equals(input.subarray(2,12))).toBe(true)
    const over=await fetch(audio(id),{headers:{cookie:artist,Range:'bytes='+input.length+'-'}})
    expect(over.status).toBe(416)
  },60000)
}

it('U06 rejects one byte over for each type before consuming the body',async()=>{
  for (const ext of ['m4a','mp3','wav'] as const) {
    const status=await new Promise<number|undefined>((resolve,reject)=>{
      const req=request(path(randomUUID()),{method:'POST',headers:{...headers(artist),
        'X-Audio-Name':'large.'+ext,'Content-Length':formats[ext].limit+1}},res=>{
        resolve(res.statusCode)
        res.resume()
        req.destroy()
      })
      req.on('error',reject)
      req.flushHeaders()
    })
    expect(status).toBe(413)
  }
  expect(byteRange('bytes=-5',11)).toEqual({start:6,end:10})
  expect(byteRange('bytes=6-4',11)).toBeNull()
})

it('I02 rejects empty, forged, damaged and unauthorized uploads without publishing',async()=>{
  const before=files()
  const data=samples.chunk('m4a',0)!
  const id=randomUUID()
  expect((await put(id,'empty.mp3',Buffer.alloc(0))).status).toBe(415)
  expect((await put(id,'fake.mp3',data)).status).toBe(422)
  expect((await put(id,'fake.m4a',data,artist,'audio/wav')).status).toBe(415)
  expect((await put(id,'broken.wav',samples.chunk('wav1',0)!)).status).toBe(422)
  const broken=Buffer.from(data)
  broken.fill(0,1024,40000)
  expect((await put(id,'invalid.m4a',broken)).status).toBe(422)
  expect((await put(id,'track.m4a',data,listener)).status).toBe(403)
  expect((await list(listener)).status).toBe(403)
  expect((await finish(id)).status).toBe(409)
  expect(files()).toEqual(before)
},20000)

it('I02 cleans interrupted WAV transfers and discards a canceled stage',async()=>{
  const before=files()
  const key=randomUUID()
  const req=request(path(key),{method:'POST',headers:{...headers(artist),'X-Audio-Name':'full.wav','Content-Length':100_000_000}})
  req.on('error',()=>{})
  req.write(samples.chunk('wav1',0))
  try {await vi.waitFor(()=>expect(files().some(f=>f.endsWith('.part'))).toBe(true))}
  finally {req.destroy()}
  await vi.waitFor(()=>expect(files()).toEqual(before))
  expect((await put(key,'voice.m4a',samples.chunk('m4a',0)!)).ok).toBe(true)
  expect((await fetch(path(key),{method:'DELETE',headers:headers(artist)})).status).toBe(200)
  expect((await finish(key)).status).toBe(409)
  expect(files()).toEqual(before)
},15000)

it('I02 handles disk full and lost completion replies without duplicates',async()=>{
  const before=count()
  const key=randomUUID()
  const upload=()=>put(key,'Tést.m4a',samples.chunk('m4a',0)!)
  vi.mocked(open).mockRejectedValueOnce(Object.assign(Error(),{code:'ENOSPC'}))
  expect((await upload()).status).toBe(507)
  expect(count()).toBe(before)
  expect((await upload()).ok).toBe(true)
  expect((await finish(key,listener)).status).toBe(403)
  await finish(key) // reply deliberately discarded
  const first=await (await upload()).json()
  expect(first.track.title).toBe('Tést')
  expect((await (await finish(key)).json()).track.id).toBe(first.track.id)
  expect(count()).toBe(before+1)
  expect((await (await list()).json()).tracks).toHaveLength(before+1)
  expect(files().some(f=>f.endsWith('.part'))).toBe(false)
},15000)

it('I02 rolls back a failed publish, clears a signed-out stage and recovers after restart',async()=>{
  const before=count()
  const key=randomUUID()
  const data=samples.chunk('m4a',0)!
  expect((await put(key,'Phone.m4a',data)).ok).toBe(true)
  db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON track_versions BEGIN SELECT RAISE(ABORT,'stop'); END;")
  try {
    expect((await finish(key)).status).toBe(503)
    expect(count()).toBe(before)
    expect(db.prepare('SELECT id FROM tracks WHERE id=?').get(key)).toBeUndefined()
    expect(files().some(f=>f.endsWith('.part'))).toBe(false)
  } finally {db.exec('DROP TRIGGER interrupt')}
  const other=await login('artist')
  await put(key,'Phone.m4a',data,other)
  expect((await finish(key)).status).toBe(409)
  await fetch(host.origin+'/api/logout',{method:'POST',headers:headers(other)})
  expect((await finish(key,other)).status).toBe(401)
  expect(files().some(f=>f.endsWith('.part'))).toBe(false)
  await put(key,'Phone.m4a',data)
  const {track}=await (await finish(key)).json()
  await host.close()
  const interrupted=randomUUID()
  writeFileSync(join(store,interrupted+'.publishing'),'')
  writeFileSync(join(store,interrupted+'.audio'),data)
  writeFileSync(join(store,track.versionId+'.publishing'),'')
  host=await startService(options)
  artist=await login('artist')
  listener=await login('listener')
  expect(files().some(f=>f.includes(interrupted)||f.endsWith('.publishing'))).toBe(false)
  const response=await fetch(audio(key),{headers:headers(artist)})
  expect(response.status).toBe(200)
  expect(Buffer.from(await response.arrayBuffer()).equals(data)).toBe(true)
},25000)

it('A04 keeps private artist descriptions out of listener details, search and shared results',async()=>{
  const id=randomUUID()
  const title='Last train'
  const description='First verse\n\n  Secret arrangement  \n'
  const endpoint=host.origin+'/api/artist/tracks/'+id
  const body=(details:object,who=artist)=>({
    headers:{...headers(who),'Content-Type':'application/json'},body:JSON.stringify(details),
  })
  const patch=(changes:object,who=artist)=>fetch(endpoint,{method:'PATCH',...body(changes,who)})
  const getDetails=async()=> (await (await fetch(endpoint,{headers:headers(artist)})).json()).details
  const query=async(text='')=>{
    const response=await fetch(host.origin+'/api/listener/shared?q='+encodeURIComponent(text),{headers:headers(listener)})
    expect(response.status).toBe(200)
    return (await response.json()).tracks
  }
  const before=count()
  const original=samples.chunk('m4a',0)!
  expect((await put(id,'original.m4a',original)).ok).toBe(true)
  const publish=()=>fetch(path(id)+'/finish',{method:'POST',...body({title:'  '+title+' ',description})})
  const {track}=await (await publish()).json()
  expect(track.title).toBe(title)
  expect(await getDetails()).toEqual({title,description})
  expect((await patch({title:'  LAST TRAIN '})).status).toBe(200)
  expect((await patch({description:123})).status).toBe(400)
  expect((await patch({title:'Hidden\ntitle'})).status).toBe(400)
  expect((await patch({description:'overwrite'},listener)).status).toBe(403)
  expect((await fetch(endpoint,{headers:headers(listener)})).status).toBe(403)
  expect((await fetch(endpoint)).status).toBe(401)
  expect((await publish()).status).toBe(200)
  expect(await getDetails()).toEqual({title:'LAST TRAIN',description})
  expect(count()).toBe(before+1)
  expect(await query()).toEqual([])
  // Only this test grants access. S05 exposes no sharing controls or write API.
  db.prepare("INSERT INTO version_access SELECT userId,? FROM library_role WHERE role='listener'").run(track.versionId)
  expect(await query()).toEqual([])
  db.prepare("UPDATE track_versions SET visibility='public' WHERE id=?").run(track.versionId)
  const permitted={title:'LAST TRAIN',audio:'/api/listener/shared/'+track.versionId+'/audio'}
  expect(await query()).toEqual([permitted])
  expect(await query(' LAST ')).toEqual([permitted])
  expect(await query('secret arrangement')).toEqual([])
  expect(await query('original.m4a')).toEqual([])
  const read=()=>fetch(host.origin+permitted.audio,{headers:{...headers(listener),Range:'bytes=0-19'}})
  const response=await read()
  expect(response.status).toBe(206)
  expect(Buffer.from(await response.arrayBuffer()).equals(original.subarray(0,20))).toBe(true)
  db.prepare('DELETE FROM version_access WHERE versionId=?').run(track.versionId)
  expect((await read()).status).toBe(404)
  expect(await query()).toEqual([])
},15000)

it('A05 rejects malformed, oversized and extreme images and strips GPS before storage',async()=>{
  const fixture=(width:number,height:number)=>sharp({create:{width,height,channels:3,background:'#558878'}})
  const photo=await fixture(1600,1200).withExif({IFD3:{
    GPSLatitudeRef:'N',GPSLatitude:'10/1 25/1 30/1',GPSLongitudeRef:'W',GPSLongitude:'1/1 30/1 2/1',
  }}).jpeg().toBuffer()
  expect((await sharp(photo).metadata()).exif?.includes(Buffer.from('2588','hex'))).toBe(true)
  const saved=await prepareCover(photo)
  const info=await sharp(saved).metadata()
  expect(info).toMatchObject({width:1024,height:1024,format:'webp'})
  expect(info.exif).toBeUndefined()
  expect(info.xmp).toBeUndefined()
  await expect(prepareCover(photo.subarray(0,photo.length-500))).rejects.toThrow(/readable/)
  await expect(prepareCover(Buffer.alloc(maxPhotoBytes+1))).rejects.toThrow(/20 MB/)
  await expect(prepareCover(await fixture(10001,1).png().toBuffer())).rejects.toThrow(/megapixels/)
  await expect(prepareCover(Buffer.from('<svg></svg>'))).rejects.toThrow(/readable/)
})

it('A05 protects each cover as audio, rolls back failures and cleans up on replace or removal',async()=>{
  const id=randomUUID()
  const title='By the lake'
  const endpoint=host.origin+'/api/artist/tracks/'+id
  const red=await sharp({create:{width:120,height:72,channels:3,background:'red'}}).png().toBuffer()
  const blue=await sharp({create:{width:160,height:90,channels:3,background:'blue'}}).webp().toBuffer()
  const sendPhoto=(data:Buffer,importing=false,who=artist,name=title)=>{
    const body=new FormData()
    body.set('details',JSON.stringify({title:name,description:'hidden\n\nnotes'}))
    body.set('cover',new Blob([new Uint8Array(data)],{type:'image/jpeg'}),'test.jpg')
    return fetch(importing?path(id)+'/finish':endpoint,{method:importing?'POST':'PATCH',headers:headers(who),body})
  }
  const edit=(changes:object)=>fetch(endpoint,{method:'PATCH',headers:{...headers(artist),'Content-Type':'application/json'},
    body:JSON.stringify(changes)})
  const read=(url:string,cookie=artist,method='GET')=>fetch(url,{headers:headers(cookie),method})
  expect((await put(id,'Lake.m4a',samples.chunk('m4a',0)!)).ok).toBe(true)
  expect((await sendPhoto(Buffer.from('broken'),true)).status).toBe(422)
  expect(db.prepare('SELECT id FROM tracks WHERE id=?').get(id)).toBeUndefined()
  const response=await sendPhoto(red,true)
  expect(response.status).toBe(201)
  const {track}=await response.json()
  const stored=()=>db.prepare('SELECT id FROM track_covers WHERE versionId=?').all(track.versionId).map(row=>row.id)
  const url=endpoint+'/cover/'+track.coverId
  const shared='/api/listener/shared/'+track.versionId
  const sharedUrl=host.origin+shared+'/cover/'+track.coverId
  expect(stored()).toEqual([track.coverId])
  expect((await fetch(url)).status).toBe(401)
  expect((await read(url,listener)).status).toBe(403)
  expect((await sendPhoto(blue,false,listener)).status).toBe(403)
  const first=await read(url)
  expect(first.headers.get('cache-control')).toBe('no-store')
  expect(first.headers.get('content-type')).toBe('image/webp')
  const pixels=Buffer.from(await first.arrayBuffer())
  expect(await sharp(pixels).metadata()).toMatchObject({width:72,height:72})
  expect((await read(sharedUrl,listener)).status).toBe(404)
  db.prepare("INSERT INTO version_access SELECT userId,? FROM library_role WHERE role='listener'").run(track.versionId)
  expect((await read(sharedUrl,listener)).status).toBe(404)
  db.prepare("UPDATE track_versions SET visibility='public' WHERE id=?").run(track.versionId)
  const permitted=await (await read(host.origin+'/api/listener/shared',listener)).json()
  expect(permitted.tracks).toEqual([{title,cover:shared+'/cover/'+track.coverId,audio:shared+'/audio'}])
  expect(Buffer.from(await (await read(sharedUrl,listener)).arrayBuffer()).equals(pixels)).toBe(true)
  db.prepare('DELETE FROM version_access WHERE versionId=?').run(track.versionId)
  expect((await read(sharedUrl,listener,'HEAD')).status).toBe(404)
  expect((await read(sharedUrl,listener)).status).toBe(404)
  expect((await read(url,artist,'HEAD')).status).toBe(200)
  expect((await edit({title})).status).toBe(200)
  expect((await sendPhoto(Buffer.from('bad'),false,artist,'Wrong')).status).toBe(422)
  expect(stored()).toEqual([track.coverId])
  expect((await (await read(endpoint)).json()).details).toEqual({title,description:'hidden\n\nnotes'})
  const replacement=await (await sendPhoto(blue)).json()
  expect(replacement.coverId).not.toBe(track.coverId)
  expect(stored()).toEqual([replacement.coverId])
  expect((await read(url)).status).toBe(404)
  const fresh=endpoint+'/cover/'+replacement.coverId
  expect((await read(fresh)).status).toBe(200)
  expect((await edit({cover:null})).ok).toBe(true)
  expect((await read(fresh)).status).toBe(404)
  expect(stored()).toEqual([])
  expect((await read(audio(id))).status).toBe(200)
},20000)

it('U11 adds private versions, isolates grants, tracks and covers, and never reuses ordinals',async()=>{
  const id=randomUUID()
  const original=samples.chunk('m4a',0)!
  const extra=samples.chunk('mp3',0)!
  const base=host.origin+'/api/artist/tracks/'+id
  const versions=base+'/versions'
  const read=(url:string,cookie=artist)=>fetch(url,{headers:headers(cookie)})
  const change=(version:string,data:object,cookie=artist)=>fetch(versions+'/'+version,{
    method:'PATCH',headers:{...headers(cookie),'Content-Type':'application/json'},body:JSON.stringify(data)})
  const stage=(key:string,cookie=artist)=>fetch(base+'/uploads/'+key,{method:'POST',
    headers:{...headers(cookie),'X-Audio-Name':'secret-demo.mp3','Content-Type':'audio/mpeg'},body:new Uint8Array(extra)})
  const save=(key:string)=>fetch(base+'/uploads/'+key+'/finish',{method:'POST',headers:headers(artist)})
  const grant=db.prepare("INSERT INTO version_access SELECT userId,? FROM library_role WHERE role='listener'")
  const shared=host.origin+'/api/listener/shared'
  const tracksBefore=(await (await list()).json()).tracks.length
  expect((await put(id,'Aster.m4a',original)).ok).toBe(true)
  const {track:first}=await (await finish(id)).json()
  const v1=first.versionId
  const art=randomUUID()
  db.prepare('INSERT INTO track_covers VALUES(?,?,?)').run(v1,art,Buffer.from('first cover'))
  db.prepare("UPDATE track_versions SET visibility='public' WHERE id=?").run(v1)
  grant.run(v1)
  const publicList=await (await read(shared,listener)).json()
  expect(publicList.tracks).toHaveLength(1)
  const key=randomUUID()
  expect((await stage(key,listener)).status).toBe(403)
  expect((await stage(key)).ok).toBe(true)
  expect((await fetch(base+'/uploads/'+key+'/finish',{method:'POST',headers:headers(artist),
    body:JSON.stringify({title:'Wrong track'})})).status).toBe(400)
  expect((await finish(key)).status).toBe(409)
  const {track:second}=await (await save(key)).json()
  const v2=second.versionId
  expect(second).toMatchObject({id,title:first.title,versionName:'Version 2',ordinal:2,defaultOrdinal:1,
    visibility:'private',coverId:null,shared:0})
  expect((await (await save(key)).json()).track.versionId).toBe(v2)
  expect((await (await stage(key)).json()).track.versionId).toBe(v2)
  expect((await read(versions,listener)).status).toBe(403)
  expect((await change(v2,{makeDefault:true},listener)).status).toBe(403)
  expect((await change(v2,{name:'   '})).status).toBe(400)
  expect((await change(v2,{visibility:'invalid'})).status).toBe(400)
  expect((await change(v2,{name:'  Midnight demo  '})).status).toBe(200)
  expect(await (await read(shared,listener)).json()).toEqual(publicList)
  expect((await read(shared+'/'+v2+'/audio',listener)).status).toBe(404)
  expect((await read(versions+'/'+v2+'/cover/'+art)).status).toBe(404)
  expect((await read(versions+'/'+v2+'/audio',listener)).status).toBe(403)
  expect((await read(versions.replace(id,randomUUID())+'/'+v2+'/audio')).status).toBe(404)
  // Simulate a stale grant. Eligibility alone cannot share a nondefault version.
  db.prepare("UPDATE track_versions SET visibility='public' WHERE id=?").run(v2)
  grant.run(v2)
  expect((await read(shared+'/'+v2+'/audio',listener)).status).toBe(404)
  expect(await (await read(shared,listener)).json()).toEqual(publicList)
  expect((await change(v2,{makeDefault:true})).ok).toBe(true)
  expect(await (await read(shared,listener)).json()).toEqual({tracks:[]})
  expect((await read(shared+'/'+v1+'/audio',listener)).status).toBe(404)
  expect((await read(shared+'/'+v1+'/cover/'+art,listener)).status).toBe(404)
  expect((await read(shared+'/'+v2+'/audio',listener)).status).toBe(404)
  const tracks=(await (await list()).json()).tracks
  expect(tracks).toHaveLength(tracksBefore+1)
  expect(tracks.find((item:{id:string})=>item.id===id)).toMatchObject({versionName:'Midnight demo',versionId:v2})
  expect((await (await finish(id)).json()).track.versionId).toBe(v1)
  expect(Buffer.from(await (await read(audio(id))).arrayBuffer()).equals(extra)).toBe(true)
  expect(Buffer.from(await (await read(versions+'/'+v1+'/audio')).arrayBuffer()).equals(original)).toBe(true)
  expect(await (await read(versions+'/'+v1+'/cover/'+art)).text()).toBe('first cover')
  const range=await fetch(versions+'/'+v2+'/audio',{headers:{...headers(artist),Range:'bytes=20-29'}})
  expect(range.status).toBe(206)
  expect(Buffer.from(await range.arrayBuffer()).equals(extra.subarray(20,30))).toBe(true)
  expect((await change(v1,{makeDefault:true})).ok).toBe(true)
  expect((await read(shared+'/'+v1+'/audio',listener)).status).toBe(404)
  const add=async()=>{
    const key=randomUUID()
    expect((await stage(key)).ok).toBe(true)
    return (await (await save(key)).json()).track
  }
  const third=await add()
  expect(third.versionName).toBe('Version 3')
  // Simulate the later deletion step in the disposable library.
  db.prepare('DELETE FROM track_versions WHERE id=?').run(third.versionId)
  const fourth=await add()
  expect(fourth.versionName).toBe('Version 4')
  expect((await (await read(versions)).json()).versions.map((v:{ordinal:number})=>v.ordinal)).toEqual([1,2,4])
},30000)

it('E04 repairs only a missing artist original from an exact copy, preserving its version',async()=>{
  const id=randomUUID()
  const data=samples.chunk('mp3',0)!
  expect((await put(id,'original.mp3',data)).ok).toBe(true)
  const {track}=await (await finish(id)).json()
  const version=track.versionId
  const endpoint=host.origin+'/api/artist/tracks/'+id+'/versions/'+version
  const source=join(store,version+'.audio')
  const status=()=>fetch(endpoint+'/audio',{method:'HEAD',headers:headers(artist)})
  const fix=(bytes:Buffer,cookie=artist)=>fetch(endpoint+'/repair',{method:'PUT',
    body:new Uint8Array(bytes),headers:headers(cookie)})
  const before=files()
  const rows=count()
  expect((await fix(data)).status).toBe(409)
  rmSync(source)
  expect((await status()).headers.get('X-Original-Status')).toBe('missing')
  expect((await fix(data,listener)).status).toBe(403)
  expect((await fix(data,'')).status).toBe(401)
  expect((await fix(data.subarray(1))).status).toBe(422)
  const wrong=Buffer.from(data)
  wrong[42]^=1
  expect((await fix(wrong)).status).toBe(422)
  expect(files()).toEqual(before.filter(name=>name!==version+'.audio'))
  writeFileSync(source,'damaged')
  expect((await status()).headers.get('X-Original-Status')).toBe('incomplete')
  expect((await fix(data)).status).toBe(409)
  expect(readFileSync(source,'utf8')).toBe('damaged')
  rmSync(source)
  expect((await fix(data)).status).toBe(200)
  expect((await status()).status).toBe(200)
  expect((await fix(data)).status).toBe(409)
  expect(readFileSync(source).equals(data)).toBe(true)
  expect(files()).toEqual(before)
  expect(count()).toBe(rows)
},15000)

it('S21–24 · private discussion, exact times, access checks and confirmed removal',async()=>{
  const id=randomUUID(),payload=samples.chunk('mp3',0)!
  expect((await put(id,'Shared.mp3',payload)).ok).toBe(true)
  const {track}=await (await finish(id)).json()
  const v1=track.versionId
  const base=host.origin+'/api/artist/tracks/'+id
  const versions=base+'/versions/'
  const listenerBase=host.origin+'/api/listener/shared/'
  const request=(path:string,method:string,body:object,cookie=artist)=>fetch(path,{
    method,headers:{...headers(cookie),'Content-Type':'application/json'},body:JSON.stringify(body),
  })
  const read=(path:string,cookie=listener)=>fetch(path,{headers:{...headers(cookie),Range:'bytes=0-15'}})
  const change=(v:string,data:object)=>request(versions+v,'PATCH',data)
  const thread=listenerBase+v1+'/feedback'
  const post=(position:number|null,message:string)=>request(thread,'POST',{position,message},listener)
  const artistThread=versions+v1+'/feedback'
  const art=randomUUID()
  db.prepare('INSERT INTO track_covers VALUES(?,?,?)').run(v1,art,Buffer.from('protected art'))
  expect((await change(v1,{share:true})).status).toBe(409)
  expect((await change(v1,{visibility:'public'})).status).toBe(200)
  expect((await read(thread)).status).toBe(404)
  expect((await change(v1,{share:true})).status).toBe(200)
  expect((await read(listenerBase+v1+'/audio')).status).toBe(206)
  expect((await read(listenerBase+v1+'/cover/'+art)).status).toBe(200)
  expect((await read(thread,'')).status).toBe(401)
  expect((await read(artistThread)).status).toBe(403)
  expect((await post(null,'  ')).status).toBe(400)
  const duration=(await (await read(thread)).json()).duration
  for (const position of [-1,0.25,duration+1]) expect((await post(position,'Out of range')).status).toBe(400)
  for (const position of [null,0,2500,duration]) expect((await post(position,'A thought')).status).toBe(200)
  for (const message of ['First reply','Second reply']) expect((await request(artistThread,'POST',{message,position:2500})).status).toBe(200)
  const earlier=(await (await read(thread)).json()).messages
  expect(earlier.map((m:{position:number|null})=>m.position)).toEqual([null,0,2500,duration,2500,2500])
  expect((await change(v1,{visibility:'private'})).status).toBe(200)
  for (const path of [thread,listenerBase+v1+'/audio',listenerBase+v1+'/cover/'+art])
    expect((await read(path)).status).toBe(404)
  expect((await post(null,'No access')).status).toBe(404)
  expect((await change(v1,{visibility:'public'})).status).toBe(200)
  expect((await read(thread)).status).toBe(404)
  const requestId=randomUUID()
  const add=base+'/uploads/'+requestId
  expect((await fetch(add,{method:'POST',headers:{...headers(artist),'X-Audio-Name':'second.mp3'},body:new Uint8Array(payload)})).ok).toBe(true)
  const {track:second}=await (await fetch(add+'/finish',{method:'POST',headers:headers(artist)})).json()
  const v2=second.versionId
  await change(v2,{visibility:'public'})
  expect((await change(v2,{share:true})).status).toBe(409)
  await change(v1,{share:true})
  expect((await (await read(thread)).json()).messages).toEqual(earlier)
  await change(v2,{makeDefault:true})
  expect((await change(v1,{share:true})).status).toBe(409)
  expect((await read(thread)).status).toBe(404)
  expect((await (await read(artistThread,artist)).json()).messages).toEqual(earlier)
  expect((await read(listenerBase+v2+'/feedback')).status).toBe(404)
  await change(v2,{share:true})
  const remove=(version:string,wholeTrack:boolean,defaultId:string|null,wasDefault:boolean,cookie=artist)=>
    request(versions+version,'DELETE',{versionId:version,wholeTrack,defaultId,wasDefault},cookie)
  expect((await remove(v1,true,null,true)).status).toBe(409)
  expect((await remove(v1,false,v2,false,listener)).status).toBe(403)
  expect((await remove(v1,false,v2,false)).status).toBe(200)
  expect(files()).not.toContain(v1+'.audio')
  expect((await read(artistThread,artist)).status).toBe(404)
  expect(db.prepare('SELECT id FROM track_covers WHERE versionId=?').get(v1)).toBeUndefined()
  expect((await read(listenerBase+v2+'/audio')).status).toBe(206)
  expect((await remove(v2,false,null,true)).status).toBe(409)
  expect((await remove(v2,true,null,true)).status).toBe(200)
  expect((await read(listenerBase+v2+'/audio')).status).toBe(404)
  expect((await read(base,artist)).status).toBe(404)
  expect(files()).not.toContain(v2+'.audio')
  expect((await put(id,'Shared.mp3',payload)).status).toBe(410)
},30000)

