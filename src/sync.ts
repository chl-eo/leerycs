import { syncStudio } from './studioSync'
import {displaySize,formats} from '../shared/audio'
import {checkpoint,checkpoints,clearParts,lastCatalog,publish,rememberCatalog,savedTracks,
  type Catalog,type Take,type LocalTake,type Trust} from './device'

export type Report={
  checked?:number,total:number,ready:number,free?:number,persistent?:boolean,
  pending:{track:Take,reason?:string}[],copies:Take[],shortfall:number,
  active?:string,error?:string
}
export const empty:Report={total:0,ready:0,pending:[],copies:[],shortfall:0}
const chunkSize=4_000_000
const reserve=1_000_000
const sameAudio=(t:Take,f?:LocalTake)=>f?.sha256===t.sha256 && f.bytes===t.bytes && f.id===t.id
const sameCover=(t:Take,f?:LocalTake)=>t.coverId===f?.coverId && t.coverBytes===f.coverBytes
const label=(t:Take)=>t.title+' · '+t.versionName

// A previous host build returned an empty placeholder. Never prune a device
// based on that response or an incomplete catalog.
export function validCatalog(value:{schema?:number,tracks?:Take[]}) {
  const ids=new Set<string>()
  if (value?.schema!==1 || !Array.isArray(value.tracks)) return false
  for (const t of value.tracks) {
    if (!t || !/^[a-f0-9-]{36}$/.test(t.versionId) || !/^[a-f0-9-]{36}$/.test(t.id) ||
        ids.has(t.versionId) || !Object.hasOwn(formats,t.format) || !Number.isSafeInteger(t.bytes) ||
        t.bytes<=0 || t.bytes>formats[t.format].limit || !/^[a-f0-9]{64}$/.test(t.sha256) ||
        !Number.isFinite(t.seconds) || t.seconds<=0 || typeof t.title!=='string' || typeof t.versionName!=='string' ||
        !Number.isSafeInteger(t.coverBytes) || (t.coverId===null?t.coverBytes!==0:
          !/^[a-f0-9-]{36}$/.test(t.coverId) || t.coverBytes<=0)) return false
    ids.add(t.versionId)
  }
  return true
}

export function readiness(list:Catalog,files:LocalTake[],free?:number):Report {
  const existing=new Map(files.map(f=>[f.versionId,f]))
  const pending:Report['pending']=[]
  const copies:Take[]=[]
  const unique=new Map(list.tracks.map(t=>[t.versionId,t]))
  let bytes=0,working=0
  for (const track of unique.values()) {
    const file=existing.get(track.versionId)
    const audio=sameAudio(track,file),cover=sameCover(track,file)
    if (!audio || !cover) {
      pending.push({track})
      const transfer=(audio?0:track.bytes)+(cover?0:track.coverBytes)
      bytes+=transfer+4096
      working=Math.max(working,transfer+reserve)
    } else if (file?.copy) copies.push(track)
  }
  return {checked:list.checked,total:unique.size,ready:unique.size-pending.length,pending,copies,free,
    shortfall:free===undefined?0:Math.max(0,bytes+working-free)}
}

async function space() {
  const estimate=await navigator.storage?.estimate?.().catch(()=>undefined)
  return estimate?.quota===undefined || estimate.usage===undefined?undefined:Math.max(0,estimate.quota-estimate.usage)
}
class Problem extends Error {}
function explanation(error:unknown) {
  if (error instanceof Problem) return error.message
  if (error instanceof DOMException && error.name==='QuotaExceededError') return 'Storage is full. Free space on this device and retry.'
  return 'Transfer interrupted. Check home Wi-Fi and the computer, then retry.'
}
async function request(path:string,signal:AbortSignal,range?:string,studio=false) {
  const response=await fetch(path,{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(130000)]),
    headers:range?{Range:range}:studio?{'X-Offline-Studio':'1'}:undefined})
  if (response.status===401 || response.status===403) throw new Problem('Sign in as the artist to sync again.')
  if (response.status===404) throw new Problem('File unavailable. Check the original on the computer.')
  if (!response.ok) throw new Problem(path.endsWith('listening-copy')?'Listening copy failed. Retry on home Wi-Fi.':'The computer could not send this file. Retry.')
  return response
}
async function digest(blob:Blob) {
  const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

export function durationMatches(actual:number,expected:number) {
  return Number.isFinite(actual) && actual>0 && Math.abs(actual-expected)<=Math.min(1,expected*0.1)
}

// Probe the actual bytes without interrupting the visible player or starting sound.
function playable(blob:Blob,t:Take,signal:AbortSignal) {
  signal.throwIfAborted()
  return new Promise<boolean>((resolve,reject)=>{
    const audio=new Audio()
    const url=URL.createObjectURL(blob)
    const abort=()=>finish(false,signal.reason)
    const timer=setTimeout(()=>finish(false,new Problem('Playback check timed out. Keep the app open and retry.')),20000)
    function finish(ok:boolean,error?:unknown) {
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      audio.oncanplay=audio.onerror=null
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
      if (error) reject(error)
      else resolve(ok)
    }
    signal.addEventListener('abort',abort,{once:true})
    audio.preload='auto'
    audio.muted=true
    audio.oncanplay=()=>finish(durationMatches(audio.duration,t.seconds))
    audio.onerror=()=>finish(false)
    audio.src=url
    audio.load()
  })
}

async function original(grant:Trust,t:Take,path:string,signal:AbortSignal,progress:(s:string)=>void) {
  const parts=await checkpoints(t)
  let offset=0
  for (const part of parts) {
    if (part.size!==Math.min(chunkSize,t.bytes-offset)) {
      await clearParts(grant,t)
      throw new Problem('Incomplete checkpoint. Retry to start this version again.')
    }
    offset+=part.size
  }
  const available=await space()
  const needed=2*t.bytes-offset+t.coverBytes+reserve
  if (available!==undefined && available<needed)
    throw new Problem('Free about '+displaySize(needed-available)+' more for this version.')
  while (offset<t.bytes) {
    signal.throwIfAborted()
    const end=Math.min(offset+chunkSize,t.bytes)-1
    progress(label(t)+' · '+Math.floor(offset*100/t.bytes)+'%')
    const response=await request(path+'audio',signal,`bytes=${offset}-${end}`)
    if (response.status!==206 || response.headers.get('Content-Range')!==`bytes ${offset}-${end}/${t.bytes}`)
      throw new Problem('Unexpected audio range. Retry this version.')
    const part=await response.blob()
    if (part.size!==end-offset+1) throw new Problem('Incomplete audio. Retry to resume.')
    signal.throwIfAborted()
    await checkpoint(grant,t,offset,part)
    parts.push(part)
    offset+=part.size
  }
  const audio=new Blob(parts,{type:formats[t.format].mime})
  progress('Checking '+label(t))
  if (audio.size!==t.bytes || await digest(audio)!==t.sha256) {
    await clearParts(grant,t)
    throw new Problem('Audio verification failed. Check the original and retry.')
  }
  if (await playable(audio,t,signal)) return {audio,digest:t.sha256,copy:false}
  progress('Making a listening copy · '+label(t))
  const response=await request(path+'listening-copy',signal)
  const copy=await response.blob()
  const hash=await digest(copy)
  if (!copy.size || copy.size!==Number(response.headers.get('Content-Length')) ||
      response.headers.get('X-Source-Hash')!==t.sha256 || response.headers.get('X-Audio-Hash')!==hash ||
      !await playable(copy,t,signal)) throw new Problem('Listening copy could not be verified. Retry this version.')
  return {audio:copy,digest:hash,copy:true}
}

async function save(grant:Trust,t:Take,prior:LocalTake|undefined,signal:AbortSignal,progress:(s:string)=>void) {
  const path=`/api/artist/tracks/${t.id}/versions/${t.versionId}/`
  const media=prior && sameAudio(t,prior)?prior:await original(grant,t,path,signal,progress)
  let cover:Blob|undefined
  if (t.coverId) {
    cover=sameCover(t,prior)?prior?.cover:await (await request(path+'cover/'+t.coverId,signal)).blob()
    if (!cover || cover.type!=='image/webp' || cover.size!==t.coverBytes) throw new Problem('Cover incomplete. Retry this version.')
  }
  signal.throwIfAborted()
  const file:LocalTake={...t,owner:grant.owner,complete:true,cover,audio:media.audio,digest:media.digest,
    storedBytes:media.audio.size,copy:media.copy}
  await publish(grant,file)
  return file
}

export async function sync(grant:Trust,online:boolean,signal:AbortSignal,show:(r:Report)=>void,only?:string) {
  const errors=new Map<string,string>()
  let report=empty
  const update=(extra:Partial<Report>={})=>{
    if (!signal.aborted) show({...report,...extra,pending:report.pending.map(({track})=>({track,reason:errors.get(track.versionId)}))})
  }
  try {
    const persistent=await navigator.storage?.persisted?.().catch(()=>false)
    let list=await lastCatalog(grant)
    let files=await savedTracks(grant)
    if (list) report={...readiness(list,files,await space()),persistent}
    if (!online) return update(list?{}:{error:'Sign in on home Wi-Fi to rebuild your offline library.'})
    update({active:'Checking library…'})
    async function catalog():Promise<Catalog> {
      const result=await (await request('/api/artist/sync',signal,undefined,grant.studio)).json()
      if (result?.owner!==grant.owner) throw new Problem('Sign in again to check this library.')
      if (!validCatalog(result) || (grant.studio && (!result.lyrics ||
          !Array.isArray(result.workspace?.notes) || !Array.isArray(result.workspace.favorites) ||
          !Array.isArray(result.workspace.feedback)))) throw new Problem('Check that the latest computer service is running. Saved files are unchanged.')
      return {owner:grant.owner,checked:Date.now(),tracks:result.tracks,
        workspace:grant.studio?result.workspace:undefined,lyrics:grant.studio?result.lyrics:undefined}
    }
    list=await catalog()
    signal.throwIfAborted()
    const studio=grant.studio?await syncStudio(grant,list,signal):undefined
    if (studio?.published) list=await catalog()
    signal.throwIfAborted()
    await rememberCatalog(grant,list,studio?.confirmed)
    if (studio) {
      window.dispatchEvent(new CustomEvent('studio-checked',{detail:studio.problems}))
      if (studio.published) window.dispatchEvent(new Event('studio-published'))
    }
    const index=new Map(files.map(file=>[file.versionId,file]))
    const refresh=async()=>{
      report={...readiness(list!,files,await space()),persistent}
    }
    await refresh()
    for (const track of list.tracks) {
      signal.throwIfAborted()
      const id=track.versionId,prior=index.get(id)
      if (only && only!==id) continue
      if (prior && sameAudio(track,prior) && sameCover(track,prior) && prior.revision===track.revision &&
          prior.title===track.title && prior.versionName===track.versionName && prior.defaultOrdinal===track.defaultOrdinal) continue
      update({active:label(track)})
      try {
        const file=await save(grant,track,prior,signal,active=>update({active}))
        index.set(id,file)
        files=Array.from(index.values())
        await refresh()
      } catch(error) {
        signal.throwIfAborted()
        errors.set(id,explanation(error))
      }
    }
    // Re-read committed records even on a zero-transfer visit.
    files=await savedTracks(grant)
    await refresh()
    update(errors.size?{error:'Some updates need attention.'}:{})
  } catch(error) {update({error:explanation(error)})}
}
