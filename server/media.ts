import { createReadStream, linkSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { fileFormat, formats, invalidFile, type Format, type Track } from '../shared/audio.ts'
import { writingRoute } from './writing.ts'
import { searchKey } from '../shared/writing.ts'
import { StaleEdit, editDetails, migrateDetails, privateDetails, readDetails, uniqueTitle, type DetailChanges } from './details.ts'
import { CoverError, saveCover } from './cover.ts'
import { defaults, migrateVersions, readAction, selection, ShareConflict, updateVersion, versionList } from './versions.ts'
import { installStarter } from './starter.ts'
import { discussion, migrateDiscussion, permitted, removeVersion } from './discussion.ts'

class UploadError extends Error {
  status:number
  constructor(status:number,message:string) { super(message); this.status=status }
}

type AudioInfo = {codec:string,seconds:number}
type Pending = {
  owner:string, session:string, file:string, controller:AbortController,
  ready?:AudioInfo & {name:string,format:Format,bytes:number,hash:string},
  expires?:NodeJS.Timeout
}
type Identity={id:string,session:string}
type Target={trackId:string,uploadId?:string}
type Send=(status:number,data?:object)=>void

function decode(file:string,format:Format,signal:AbortSignal):Promise<AudioInfo>
function decode(file:string,format:Format,signal:AbortSignal,sourceHash:string):Promise<Uint8Array>
function decode(file:string,format:Format,signal:AbortSignal,sourceHash?:string):Promise<AudioInfo|Uint8Array> {
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const worker=new Worker(fileURLToPath(new URL('./decode.cjs',import.meta.url)),{
      workerData:{path:file,format,sourceHash},
    })
    const stop=()=>{void worker.terminate()}
    const timer=setTimeout(stop,120000)
    signal.addEventListener('abort',stop,{once:true})
    worker.once('message',(info:AudioInfo|Uint8Array|null)=>{
      if (info) resolve(info)
      else reject(new UploadError(422,'This recording is damaged, mislabeled or unsupported. Choose the original audio file.'))
    })
    worker.once('error',()=>reject(new UploadError(503,'Audio validation could not start. Retry the upload.')))
    worker.once('exit',()=>{
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      reject(new UploadError(422,'Audio validation stopped. Try another recording.'))
    })
  })
}

export function byteRange(header:string|undefined,bytes:number) {
  if (!header) return {start:0,end:bytes-1}
  const match=/^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  const start=match[1]?Number(match[1]):Math.max(0,bytes-Number(match[2]))
  const end=match[1] && match[2]?Math.min(bytes-1,Number(match[2])):bytes-1
  if (start>end || start>=bytes) return null
  return {start,end}
}

function createTrackTables(db:DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL REFERENCES user(id),
      title TEXT NOT NULL COLLATE NOCASE, createdAt INTEGER NOT NULL,
      UNIQUE(owner,title)
    );
    CREATE TABLE IF NOT EXISTS track_versions (
      id TEXT PRIMARY KEY NOT NULL, trackId TEXT NOT NULL REFERENCES tracks(id),
      ordinal INTEGER NOT NULL, name TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'private',
      originalName TEXT NOT NULL, format TEXT NOT NULL, codec TEXT NOT NULL,
      bytes INTEGER NOT NULL CHECK(bytes>0), seconds REAL NOT NULL CHECK(seconds>0),
      sha256 TEXT NOT NULL, UNIQUE(trackId,ordinal)
    );
  `)
}

export function createMediaStore(db:DatabaseSync,root:string,starter?:string) {
  mkdirSync(root,{recursive:true,mode:0o700})
  const pending=new Map<string,Pending>()
  const original=(version:string)=>join(root,version+'.audio')
  function find(user:string,key:string,versionId?:string) {
    return (versionId
      ? db.prepare(selection+' AND t.id=? AND v.id=?').get(user,key,versionId)
      : db.prepare(defaults+' AND t.id=?').get(user,key)) as Track|undefined
  }
  // Resolve retries against the exact upload, even if the default has since changed.
  function published(owner:string,target:Target) {
    return (target.uploadId
      ? db.prepare(selection+' AND t.id=? AND v.uploadId=?').get(owner,target.trackId,target.uploadId)
      : db.prepare(selection+' AND t.id=? AND v.ordinal=1').get(owner,target.trackId)) as Track|undefined
  }

  // Only recover interrupted writes. Never treat an original missing from a
  // restored or replaced database as permission to erase it.
  const created:string[]=[]
  db.exec('BEGIN IMMEDIATE')
  try {
    // Check table existence, not row count. Deleting every song must stay permanent.
    const fresh=starter && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tracks'").get()
    createTrackTables(db)
    migrateDetails(db)
    migrateVersions(db)
    migrateDiscussion(db)
    const known=db.prepare('SELECT 1 FROM track_versions WHERE id=?')
    for (const name of readdirSync(root)) {
      const part=/^(\d+)-[a-f0-9-]{36}\.part$/.exec(name)
      if (part) {
        try {process.kill(Number(part[1]),0)}
        catch (error) {
          if ((error as NodeJS.ErrnoException).code==='ESRCH') rmSync(join(root,name),{force:true})
        }
      }
      const marker=/^([a-f0-9-]{36})\.publishing$/.exec(name)
      if (marker) {
        if (!known.get(marker[1])) rmSync(original(marker[1]),{force:true})
        rmSync(join(root,name),{force:true})
      }
    }
    if (fresh) installStarter(db,root,starter,created)
    db.exec('COMMIT')
  } catch(error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    for (const id of created) rmSync(original(id),{force:true})
    throw error
  } finally {
    for (const id of created) rmSync(join(root,id+'.publishing'),{force:true})
  }

  let retry:NodeJS.Timeout|undefined
  function cleanup() {
    clearTimeout(retry)
    for (const row of db.prepare('SELECT versionId FROM pending_removal').all()) {
      const version=String(row.versionId)
      if (!/^[a-f0-9-]{36}$/.test(version)) continue
      try {
        rmSync(original(version),{force:true})
        db.prepare('DELETE FROM pending_removal WHERE versionId=?').run(version)
      } catch {
        clearTimeout(retry)
        retry=setTimeout(cleanup,15000)
        retry.unref()
      }
    }
  }
  cleanup()

  function discard(key:string,job:Pending) {
    if (pending.get(key)!==job) return
    clearTimeout(job.expires)
    pending.delete(key)
    job.controller.abort()
    rmSync(job.file,{force:true})
  }

  function publish(target:Target,job:Pending,details:DetailChanges) {
    const {trackId,uploadId}=target
    const info=job.ready!
    const version=randomUUID()
    const path=original(version)
    const marker=join(root,version+'.publishing')
    let moved=false
    db.exec('BEGIN IMMEDIATE')
    try {
      if (!published(job.owner,target)) {
        let ordinal=1
        if (uploadId) {
          const row=db.prepare('UPDATE tracks SET lastOrdinal=lastOrdinal+1 WHERE id=? AND owner=? RETURNING lastOrdinal')
            .get(trackId,job.owner)
          if (!row) throw new UploadError(404,'This track is no longer available.')
          ordinal=Number(row.lastOrdinal)
        } else {
          const title=uniqueTitle(db,job.owner,details.title??'')
          db.prepare('INSERT INTO tracks(id,owner,title,description,createdAt) VALUES(?,?,?,?,?)')
            .run(trackId,job.owner,title,details.description??'',Date.now())
        }
        db.prepare(`INSERT INTO track_versions(id,trackId,ordinal,name,originalName,format,codec,bytes,seconds,sha256,uploadId,visibility)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,'private')`)
          .run(version,trackId,ordinal,'Version '+ordinal,info.name,info.format,info.codec,info.bytes,info.seconds,info.hash,uploadId??null)
        if (!uploadId) saveCover(db,version,details.cover)
        if (details.lyrics) db.prepare('INSERT INTO version_lyrics(versionId,lyrics) VALUES(?,?)').run(version,details.lyrics)
        if (uploadId) db.prepare('UPDATE tracks SET revision=revision+1 WHERE id=?').run(trackId)
        // The marker closes the crash window between rename and SQLite commit.
        writeFileSync(marker,'',{flag:'wx',mode:0o600})
        renameSync(job.file,path)
        moved=true
      }
      db.exec('COMMIT')
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      if (moved) rmSync(path,{force:true})
      throw error
    } finally {
      rmSync(marker,{force:true})
    }
    return published(job.owner,target)!
  }

  async function receive(req:IncomingMessage,res:ServerResponse,who:Identity,key:string,target:Target,send:Send) {
    const raw=req.headers['x-audio-name']
    let name=''
    try { if (typeof raw==='string') name=decodeURIComponent(raw) } catch { /* invalid name */ }
    const size=Number(req.headers['content-length']??req.headers['x-audio-size'])
    if (!Number.isSafeInteger(size) || size<0) throw new UploadError(411,'File size required.')
    const format=fileFormat(name)
    const message=invalidFile(name,size,req.headers['content-type']??'')
    if (!format || message) throw new UploadError(format && size>formats[format].limit?413:415,message??'Unsupported file.')
    const other=pending.get(key)
    if (other) {
      if (!other.ready || other.session!==who.session) throw new UploadError(409,'This upload is still being checked. Retry shortly.')
      discard(key,other)
    }
    if (pending.size>=2) throw new UploadError(429,'Two uploads are active. Try again shortly.')
    const file=join(root,process.pid+'-'+randomUUID()+'.part')
    const job:Pending={owner:who.id,session:who.session,controller:new AbortController(),file}
    pending.set(key,job)
    const signal=job.controller.signal
    const disconnect=()=>{if(!res.writableFinished) job.controller.abort()}
    signal.addEventListener('abort',()=>{if (!req.complete) req.destroy()},{once:true})
    res.once('close',disconnect)
    let staged=false
    try {
      const hash=createHash('sha256')
      let bytes=0
      const out=await open(file,'wx',0o600)
      try {
        for await(const chunk of req.iterator({destroyOnReturn:false})) {
          signal.throwIfAborted()
          bytes+=chunk.length
          if (bytes>size || bytes>formats[format].limit) throw new UploadError(413,'The recording is larger than expected.')
          hash.update(chunk)
          await out.writeFile(chunk)
        }
        if (!req.complete || bytes!==size) throw new UploadError(400,'The upload was interrupted. Retry the transfer.')
        await out.sync()
      } finally {await out.close()}
      signal.throwIfAborted()
      const digest=hash.digest('hex')
      const prior=published(who.id,target)
      if (prior) {
        const row=db.prepare('SELECT sha256 FROM track_versions WHERE id=?').get(prior.versionId)
        if (row?.sha256!==digest || prior.originalName!==name) throw new UploadError(409,'Choose this file again to start a new import.')
        return send(200,{track:prior})
      }
      const info=await decode(file,format,signal)
      signal.throwIfAborted()
      job.ready={...info,format,bytes,name,hash:digest}
      job.expires=setTimeout(()=>discard(key,job),15*60_000)
      job.expires.unref()
      staged=true
      send(200,target.uploadId?{ready:true}:{ready:true,nextTitle:uniqueTitle(db,who.id,'')})
    } finally {
      res.off('close',disconnect)
      if (!staged) discard(key,job)
    }
  }

  type AudioRef=Pick<Track,'bytes'|'format'|'versionId'>
  async function serve(req:IncomingMessage,res:ServerResponse,track:AudioRef|undefined,send:Send,artist=false) {
    if (!track) return send(404)
    const path=original(track.versionId)
    const file=statSync(path,{throwIfNoEntry:false})
    if (!file?.isFile() || file.size!==track.bytes) {
      if (artist) res.setHeader('X-Original-Status',file?'incomplete':'missing')
      return send(404)
    }
    res.setHeader('Accept-Ranges','bytes')
    const range=byteRange(req.headers.range,track.bytes)
    if (!range) {
      res.writeHead(416,{'Content-Range':'bytes */'+track.bytes}).end()
      return
    }
    const {start,end}=range
    if (req.headers.range) res.setHeader('Content-Range',`bytes ${start}-${end}/${track.bytes}`)
    res.writeHead(req.headers.range?206:200,{
      'Content-Type':formats[track.format].mime,'Content-Length':end-start+1,
      'Cross-Origin-Resource-Policy':'same-origin',
    })
    if (req.method==='HEAD') { res.end(); return }
    await pipeline(createReadStream(path,range),res)
  }

  async function repair(req:IncomingMessage,who:Identity,track:Track,send:Send) {
    const destination=original(track.versionId)
    const mismatch='This file doesn’t match the original. Choose an unchanged copy from your backup.'
    const occupied='A file already exists for this version. Retry playback or check your backup.'
    if (statSync(destination,{throwIfNoEntry:false})) return send(409,{message:occupied})
    if (Number(req.headers['content-length'])!==track.bytes || track.bytes>formats[track.format].limit) {
      return send(422,{message:mismatch})
    }
    const key='repair/'+track.versionId
    if (pending.has(key) || pending.size>=2) return send(409,{message:'A transfer is in progress. Retry shortly.'})
    const file=join(root,process.pid+'-'+randomUUID()+'.part')
    const job:Pending={owner:who.id,session:who.session,file,controller:new AbortController()}
    pending.set(key,job)
    try {
      const hash=createHash('sha256')
      let bytes=0
      const out=await open(file,'wx',0o600)
      try {
        for await (const chunk of req.iterator({destroyOnReturn:false})) {
          job.controller.signal.throwIfAborted()
          bytes+=chunk.length
          if (bytes>track.bytes) throw new UploadError(422,mismatch)
          hash.update(chunk)
          await out.writeFile(chunk)
        }
        await out.sync()
      } finally {await out.close()}
      job.controller.signal.throwIfAborted()
      const expected=db.prepare('SELECT v.sha256 FROM track_versions v JOIN tracks t ON t.id=v.trackId WHERE t.owner=? AND t.id=? AND v.id=?')
        .get(who.id,track.id,track.versionId)
      if (!expected) return send(404)
      if (!req.complete || bytes!==track.bytes || expected.sha256!==hash.digest('hex')) return send(422,{message:mismatch})
      // Publish the verified bytes only if the destination is still missing.
      // Linking in the same folder never replaces a file restored concurrently.
      try {linkSync(file,destination)}
      catch (error) {
        if ((error as NodeJS.ErrnoException).code==='EEXIST') return send(409,{message:occupied})
        throw error
      }
      send(200,{restored:true})
    } finally {discard(key,job)}
  }

  function serveCover(req:IncomingMessage,res:ServerResponse,track:AudioRef|undefined,coverId:string,send:Send) {
    if (!track) return send(404)
    const row=db.prepare('SELECT webp FROM track_covers WHERE versionId=? AND id=?').get(track.versionId,coverId)
    if (!row) return send(404)
    const bytes=row.webp as Uint8Array
    res.writeHead(200,{'Content-Type':'image/webp','Content-Length':bytes.byteLength,
      'Cross-Origin-Resource-Policy':'same-origin'})
    res.end(req.method==='HEAD'?undefined:bytes)
  }

  async function listener(req:IncomingMessage,res:ServerResponse,id:string,send:Send) {
    const feedback=/^\/api\/listener\/shared\/([a-f0-9-]{36})\/feedback$/.exec(req.url!)
    if (feedback) return discussion(db,req,id,feedback[1],send)
    if (req.method!=='GET' && req.method!=='HEAD') return send(405)
    const url=new URL(req.url!,'http://localhost')
    if (url.pathname==='/api/listener/shared') {
      const query=searchKey(url.searchParams.get('q')??'')
      const tracks=db.prepare('SELECT t.title,v.id,c.id AS coverId'+permitted+' ORDER BY t.createdAt DESC').all(id)
        .filter(row=>searchKey(String(row.title)).includes(query))
        .map(row=>({title:row.title,audio:'/api/listener/shared/'+row.id+'/audio',
          cover:row.coverId?'/api/listener/shared/'+row.id+'/cover/'+row.coverId:undefined}))
      return send(200,{tracks})
    }
    const match=/^\/api\/listener\/shared\/([0-9a-f-]{36})\/(?:audio|cover\/([0-9a-f-]{36}))$/.exec(url.pathname)
    if (!match) return send(404)
    const track=db.prepare('SELECT v.bytes,v.format,v.id AS versionId'+permitted+' AND v.id=?')
      .get(id,match[1]) as AudioRef|undefined
    if (match[2]) return serveCover(req,res,track,match[2],send)
    return serve(req,res,track,send)
  }

  // A listening copy exists only for the duration of the requesting artist's transfer.
  let converting:{session:string,controller:AbortController}|undefined
  async function listeningCopy(who:Identity,id:string,version:string,res:ServerResponse,send:Send) {
    const track=find(who.id,id,version)
    if (!track) return send(404)
    if (converting) return send(429)
    const source=db.prepare('SELECT sha256 FROM track_versions WHERE id=?').get(version)!
    const controller=new AbortController()
    converting={session:who.session,controller}
    const stop=()=>controller.abort()
    res.once('close',stop)
    try {
      const data=await decode(original(version),track.format,controller.signal,String(source.sha256))
      if (controller.signal.aborted || !find(who.id,id,version)) return send(404)
      if (!data.length || data.length>=100_000_000) return send(422)
      res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Length':data.length,
        'X-Source-Hash':String(source.sha256),'X-Audio-Hash':createHash('sha256').update(data).digest('hex')})
      res.end(data)
    } finally {
      res.off('close',stop)
      converting=undefined
    }
  }

  async function route(req:IncomingMessage,res:ServerResponse,who:Identity,send:Send) {
    try {
      const url=req.url!
      if (url==='/api/artist/sync' && req.method==='GET') {
        const tracks=db.prepare(`SELECT t.id,t.title,t.revision,t.defaultOrdinal,v.id AS versionId,
          v.name AS versionName,v.ordinal,v.format,v.seconds,v.bytes,v.sha256,c.id AS coverId,
          coalesce(length(c.webp),0) AS coverBytes FROM tracks t JOIN track_versions v ON v.trackId=t.id
          LEFT JOIN track_covers c ON c.versionId=v.id WHERE t.owner=?
          ORDER BY t.createdAt DESC,t.id,v.ordinal=t.defaultOrdinal DESC,v.ordinal`).all(who.id)
        let lyrics:Record<string,string>|undefined
        if (req.headers['x-offline-studio']==='1') {
          const rows=db.prepare(`SELECT v.id,l.lyrics FROM track_versions v JOIN tracks t ON t.id=v.trackId
            JOIN version_lyrics l ON l.versionId=v.id WHERE t.owner=?`).all(who.id)
          const notes=db.prepare(`SELECT id,title,body,reference,revision,trackId,starred FROM notes
            WHERE owner=? ORDER BY changed DESC,rowid DESC`).all(who.id)
          const favorites=db.prepare('SELECT id FROM tracks WHERE owner=? AND starred=1').all(who.id).map(t=>t.id)
          const feedback=db.prepare(`SELECT f.versionId,f.id,f.author,f.created,f.position,f.message FROM feedback f
            JOIN track_versions v ON v.id=f.versionId JOIN tracks t ON t.id=v.trackId
            WHERE t.owner=? ORDER BY f.id`).all(who.id)
          lyrics=Object.fromEntries(rows.map(row=>[String(row.id),String(row.lyrics)]))
          return send(200,{schema:1,owner:who.id,tracks,lyrics,workspace:{notes,favorites,feedback}})
        }
        return send(200,{schema:1,owner:who.id,tracks})
      }
      const copy=/^\/api\/artist\/tracks\/([0-9a-f-]{36})\/versions\/([0-9a-f-]{36})\/listening-copy$/.exec(url)
      if (copy && req.method==='GET') return await listeningCopy(who,copy[1],copy[2],res,send)
      const feedback=/^\/api\/artist\/tracks\/([a-f0-9-]{36})\/versions\/([a-f0-9-]{36})\/feedback$/.exec(url)
      if (feedback) return await discussion(db,req,who.id,feedback[2],send,feedback[1])
      if (url.startsWith('/api/artist/notes') || url.startsWith('/api/artist/search') || url.endsWith('/favorite'))
        return await writingRoute(db,who.id,req,send)
      if (url==='/api/artist/tracks' && req.method==='GET') {
        const versions=db.prepare(`SELECT recordings.*,
          (SELECT COUNT(*) FROM feedback WHERE versionId=recordings.versionId) AS feedbackCount
          FROM (${selection} ORDER BY t.createdAt DESC,v.ordinal) AS recordings`).all(who.id)
        return send(200,{tracks:versions.filter(item=>item.ordinal===item.defaultOrdinal),versions})
      }
      const item=/^\/api\/artist\/tracks\/([0-9a-f-]{36})$/.exec(url)
      if (item) {
        const id=item[1]
        if (req.method==='GET') {
          const details=privateDetails(db,who.id,id)
          if (!details) return send(404)
          const version=req.headers['x-version-id']
          if (version!==undefined && (typeof version!=='string'||!version)) return send(400)
          const target=find(who.id,id,version)
          if (!target) return send(404)
          const revision=db.prepare('SELECT revision FROM tracks WHERE owner=? AND id=?').get(who.id,id)!.revision
          const lyrics=db.prepare('SELECT lyrics FROM version_lyrics WHERE versionId=?').get(target.versionId)?.lyrics??''
          return send(200,{details,lyrics,revision,versionId:target.versionId,nextTitle:uniqueTitle(db,who.id,'',{kind:'track',id})})
        }
        if (req.method!=='PATCH') return send(405)
        const changes=await readDetails(req)
        if (!changes) return send(400,{message:'Check the title and description and try again.'})
        if (changes.lyrics!==undefined && changes.revision===undefined) return send(409,{message:'Reopen this track before saving lyrics.'})
        const version=req.headers['x-version-id']
        if (version!==undefined && (typeof version!=='string' || !version || !find(who.id,id,version))) return send(404)
        const details=editDetails(db,who.id,id,changes,version)
        return details?send(200,{details,coverId:find(who.id,id,version)?.coverId}):send(404)
      }
      const versions=/^\/api\/artist\/tracks\/([0-9a-f-]{36})\/versions(?:\/([0-9a-f-]{36}))?$/.exec(url)
      if (versions) {
        const [,id,version]=versions
        if (version && req.method==='DELETE') return await removeVersion(db,req,who.id,id,version,send,cleanup)
        if (!version && req.method==='GET') {
          const data=versionList(db,who.id,id)
          const listener=db.prepare("SELECT email FROM user JOIN library_role ON user.id=library_role.userId WHERE role='listener'").get()
          return data?send(200,{...data,listener:listener?.email}):send(404)
        }
        if (!version || req.method!=='PATCH') return send(405)
        const action=await readAction(req)
        if (!action) return send(400,{message:'Enter a version name of 1 to 100 characters.'})
        const data=updateVersion(db,who.id,id,version,action)
        return data?send(200,data):send(404)
      }
      const restore=/^\/api\/artist\/tracks\/([0-9a-f-]{36})\/versions\/([0-9a-f-]{36})\/repair$/.exec(url)
      if (restore) {
        if (req.method!=='PUT') return send(405)
        const track=find(who.id,restore[1],restore[2])
        if (!track) return send(404)
        return await repair(req,who,track,send)
      }
      const asset=/^\/api\/artist\/tracks\/([0-9a-f-]{36})(?:\/versions\/([0-9a-f-]{36}))?\/(?:audio|cover\/([0-9a-f-]{36}))$/.exec(url)
      if (asset && (req.method==='GET'|| req.method==='HEAD')) {
        const track=find(who.id,asset[1],asset[2])
        if (asset[3]) return serveCover(req,res,track,asset[3],send)
        return await serve(req,res,track,send,true)
      }
      const upload=/^\/api\/artist\/(?:tracks\/([0-9a-f-]{36})\/)?uploads\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/finish)?$/.exec(url)
      if (!upload) return send(404)
      const [,parent,requestId,finish]=upload
      if (db.prepare('SELECT 1 FROM retired_upload WHERE requestId=?').get(requestId))
        return send(410,{message:'That recording was deleted. Choose the file again to create a new upload.'})
      if (parent && !find(who.id,parent)) return send(404)
      const target:Target=parent?{trackId:parent,uploadId:requestId}:{trackId:requestId}
      const key=parent?parent+'/'+requestId:requestId
      const job=pending.get(key)
      if (req.method==='DELETE' && !finish) {
        if (job && job.session===who.session) {
          if (job.ready) discard(key,job)
          else job.controller.abort()
        }
        return send(200)
      }
      if (req.method!=='POST') return send(405)
      if (!finish) return await receive(req,res,who,key,target,send)
      if (parent && (Number(req.headers['content-length']) || req.headers['transfer-encoding'])) {
        return send(400,{message:'A new version accepts audio only.'})
      }
      // Support an S04 tab finishing a previously selected file without JSON.
      const legacy=!req.headers['content-type'] && !Number(req.headers['content-length']) && !req.headers['transfer-encoding']
      const details=legacy || parent ? {} : await readDetails(req)
      if (!details) return send(400,{message:'Check the title and description and try again.'})
      const existing=published(who.id,target)
      if (existing) return send(200,{track:existing})
      if (!job?.ready || job!==pending.get(key) || job.owner!==who.id || job.session!==who.session) {
        return send(409,{message:'This transfer expired. Retry the upload.'})
      }
      if (legacy && !parent) details.title=job.ready.name.slice(0,job.ready.name.lastIndexOf('.'))
      try {send(201,{track:publish(target,job,details)})}
      finally {discard(key,job)}
    } catch (error) {
      if (res.destroyed || res.headersSent) return
      if (error instanceof StaleEdit) return send(409,{message:'This track changed elsewhere. Review the latest version before saving.'})
      if (error instanceof ShareConflict) return send(409,{message:'Only the Public default version can be shared. Reopen sharing to check the current default.'})
      if (error instanceof UploadError) return send(error.status,{message:error.message})
      if (error instanceof CoverError) return send(422,{message:error.message})
      const e=error as NodeJS.ErrnoException & {errcode?:number}
      if (e.code==='ENOSPC' || e.code==='EDQUOT' || e.errcode===13) {
        return send(507,{message:'The computer is out of space. Free some space and retry.'})
      }
      send(503,{message:'The computer could not save this file. Check storage and retry.'})
    }
  }

  function cancel(session?:string) {
    if (converting && (!session || session===converting.session)) converting.controller.abort()
    if (!session) clearTimeout(retry)
    for(const [key,job] of pending) {
      if (session && session!==job.session) continue
      if (job.ready) discard(key,job)
      else job.controller.abort()
    }
  }
  return {route,listener,cancel}
}

export type MediaStore=ReturnType<typeof createMediaStore>
