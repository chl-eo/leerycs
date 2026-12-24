import {deviceDatabaseName} from './storageUpgrade'
import type {Note} from '../shared/writing'
export type Trust = {owner:string, checked:number,studio?:boolean}
let activeName: string | undefined
const pending = 'leerycs.signout'
export const needsLogout=()=>localStorage.getItem(pending)!==null
export const pendingPurge=()=>localStorage.getItem(pending)==='purge'
export const lockSession=(purge=false)=>localStorage.setItem(pending,purge?'purge':'reauth')
export const unlocked=()=>localStorage.removeItem(pending)

async function database() {
  const name = activeName ??= await deviceDatabaseName()
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open(name,1)
    request.onupgradeneeded=()=>{
      for(const store of ['device','tracks','queue']) request.result.createObjectStore(store)
    }
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}

async function transaction<T>(stores:string[],mode:IDBTransactionMode,operation:(tx:IDBTransaction)=>IDBRequest<T>) {
  const db=await database()
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(stores,mode)
      const result=operation(tx)
      tx.oncomplete=()=>resolve(result.result)
      tx.onabort=()=>reject(tx.error)
    })
  } finally {db.close()}
}

export function trustDevice(grant:Trust) {
  return transaction(['device'],'readwrite',tx=>tx.objectStore('device').put(grant,'artist'))
}
export async function trustedArtist():Promise<Trust|null> {
  if (!('indexedDB' in window)) return null
  const grant=await transaction<Trust|undefined>(['device'],'readonly',tx=>tx.objectStore('device').get('artist'))
  return grant??null
}
export type SavedMessage={versionId:string,id:number,author:string,created:number,position:number|null,message:string}
export type Workspace={notes:Note[],favorites:string[],feedback:SavedMessage[]}
export type Catalog={workspace?:Workspace,owner:string,checked:number,tracks:Take[],lyrics?:Record<string,string>}
export type Take=Pick<import('../shared/audio').Track,'id'|'title'|'versionId'|'versionName'|'format'|'bytes'|'seconds'|'coverId'|'ordinal'|'defaultOrdinal'> &
  {sha256:string,coverBytes:number,revision:number}
export type LocalTake=Take & {owner:string,complete:true,audio:Blob,cover?:Blob,copy:boolean,storedBytes:number,digest:string}

export function verified(file:LocalTake,owner:string) {
  return file?.owner===owner && file.complete===true && file.audio instanceof Blob &&
    file.audio.size>0 && file.audio.size===file.storedBytes &&
    (file.copy || (file.bytes===file.storedBytes && file.sha256===file.digest)) &&
    (!file.coverId || (file.cover instanceof Blob && file.cover.size===file.coverBytes))
}
export async function savedTracks(grant:Trust) {
  const files=await transaction<LocalTake[]>(['tracks'],'readonly',tx=>tx.objectStore('tracks').getAll())
  return files.filter(f=>verified(f,grant.owner))
}
export async function lastCatalog(grant:Trust) {
  const list=await transaction<Catalog|undefined>(['device'],'readonly',tx=>tx.objectStore('device').get('catalog'))
  return list?.owner===grant.owner?list:undefined
}

// Read the grant in the same transaction as each write. Logout can win before
// or after this transaction, but a late transfer cannot recreate cleared data.
async function change(grant:Trust,write:(device:IDBObjectStore,tracks:IDBObjectStore)=>void,studio=false) {
  const db=await database()
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(['device','tracks'],'readwrite')
      const device=tx.objectStore('device')
      const request=device.get('artist')
      request.onsuccess=()=>{
        const current=request.result as Trust|undefined
        if (current?.owner!==grant.owner || current.checked!==grant.checked ||
            (studio?(!current.studio || pendingPurge()):needsLogout())) return tx.abort()
        try {write(device,tx.objectStore('tracks'))}
        catch(error) {reject(error);tx.abort()}
      }
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(tx.error??Error('Device access changed.'))
    })
  } finally {db.close()}
}

export function rememberCatalog(grant:Trust,list:Catalog,confirmed:PendingEdit[]=[]) {
  const current=new Map(list.tracks.map(t=>[t.versionId,t.sha256]))
  return change(grant,(device,tracks)=>{
    device.put(list,'catalog')
    // Acknowledge writes only when the refreshed snapshot commits. A newer edit wins.
    for (const item of confirmed) {
      const key=editKey(item)
      const read=device.get(key)
      read.onsuccess=()=>{if(read.result?.token===item.token) device.delete(key)}
    }
    const keys=tracks.getAllKeys()
    keys.onsuccess=()=>{
      for (const id of keys.result) if (!current.has(String(id))) tracks.delete(id)
    }
    const parts=device.getAllKeys()
    parts.onsuccess=()=>{
      for (const key of parts.result) {
        if (Array.isArray(key) && current.get(String(key[0]))!==key[1]) device.delete(key)
      }
    }
  })
}

const range=(t:Take)=>IDBKeyRange.bound([t.versionId,t.sha256,0],[t.versionId,t.sha256,Number.MAX_SAFE_INTEGER])
export function checkpoints(t:Take) {
  return transaction<Blob[]>(['device'],'readonly',tx=>tx.objectStore('device').getAll(range(t)))
}
export function checkpoint(grant:Trust,t:Take,offset:number,part:Blob) {
  return change(grant,device=>device.put(part,[t.versionId,t.sha256,offset]))
}
export function clearParts(grant:Trust,t:Take) {
  return change(grant,device=>device.delete(range(t)))
}
export function publish(grant:Trust,file:LocalTake) {
  return change(grant,(device,tracks)=>{
    tracks.put(file,file.versionId)
    device.delete(range(file))
  })
}
export function stopPlayback() {
  for(const media of document.querySelectorAll('audio,video')) {
    if (!(media instanceof HTMLMediaElement)) continue
    media.pause()
    media.removeAttribute('src')
    media.load()
  }
}
export async function forgetDevice() {
  stopPlayback()
  for(const storage of [localStorage, sessionStorage]) {
    for(const key of Object.keys(storage)) {
      if (key.startsWith('leerycs.') && key!=='leerycs.theme' && key!==pending) storage.removeItem(key)
    }
  }
  if (!('indexedDB' in window)) return
  await transaction(['device','tracks','queue'],'readwrite',tx=>{
    tx.objectStore('queue').clear()
    tx.objectStore('tracks').clear()
    return tx.objectStore('device').clear()
  })
}

export type Work={
  id:string,owner:string,token:string,title:string,lyrics:string,
  file?:File,submitted?:boolean,base?:{versionId:string,title:string,lyrics:string}
}
export async function drafts(grant:Trust) {
  if (!grant.studio) return []
  const rows=await transaction<Work[]>(['device'],'readonly',tx=>
    tx.objectStore('device').getAll(IDBKeyRange.bound('work:','work;')))
  return rows.filter(d=>d.owner===grant.owner)
}

// A stale tab or late upload confirmation must never remove a newer draft.
export function writeDraft(grant:Trust,draft:Work,previous?:string,remove=false) {
  return change(grant,store=>{
    const key='work:'+draft.id
    const read=store.get(key)
    read.onsuccess=()=>{
      if (draft.owner!==grant.owner || read.result?.token!==previous) return store.transaction.abort()
      if (remove) store.delete(key)
      else store.put(draft,key)
    }
  },true)
}

export type PendingEdit={owner:string,token:string,id:string,changed:number} & (
  {kind:'draft',note:Note} | {kind:'tracks'|'notes',starred:boolean,title:string}
)
export const editKey=(e:Pick<PendingEdit,'kind'|'id'>)=>'edit:'+e.kind+':'+e.id
export async function pendingEdits(grant:Trust) {
  if (!grant.studio) return []
  const items=await transaction<PendingEdit[]>(['device'],'readonly',tx=>
    tx.objectStore('device').getAll(IDBKeyRange.bound('edit:','edit;')))
  return items.filter(item=>item.owner===grant.owner).sort((a,b)=>b.changed-a.changed)
}

export function writeEdit(grant:Trust,item:PendingEdit,previous?:string,remove=false) {
  return change(grant,store=>{
    const key=editKey(item)
    const request=store.get(key)
    request.onsuccess=()=>{
      if (item.owner!==grant.owner || request.result?.token!==previous) return store.transaction.abort()
      if (remove) store.delete(key)
      else store.put(item,key)
    }
  },true)
}
