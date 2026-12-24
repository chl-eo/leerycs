import { chunkSize, revision, type Sample } from '../shared.ts'

const store = 'chunks'
const database = new Promise<IDBDatabase>((resolve,reject) => {
  const req = indexedDB.open('s02-'+revision,1)
  req.onupgradeneeded = () => req.result.createObjectStore(store)
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})

async function transact<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await database
  return new Promise<T>((resolve,reject) => {
    const tx = db.transaction(store,mode)
    const req = op(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error ?? req.error)
  })
}

export const clearSamples = () => transact('readwrite', s => s.clear())
export const savedKeys = async () => new Set((await transact('readonly', s => s.getAllKeys())).map(String))
const parts = (s:Sample) => Math.ceil(s.size / chunkSize)
const key = (s:Sample, part:number) => s.id+'/'+part
export function bytes(s:Sample, keys:Set<string>) {
  let size = 0
  for (let i=0; i<parts(s); i++) {
    if (keys.has(key(s,i))) size += Math.min(chunkSize,s.size-i*chunkSize)
  }
  return size
}

export async function space() {
  const {quota,usage} = await navigator.storage?.estimate?.().catch(() => ({})) as StorageEstimate ?? {}
  const persisted = await navigator.storage?.persisted?.().catch(() => undefined)
  return { quota, usage, persisted }
}

export function checkSpace(needed:number, {quota,usage}:StorageEstimate) {
  if (needed && quota !== undefined && usage !== undefined && needed > quota - usage) {
    throw new DOMException('Insufficient estimated space. Free storage and retry.','QuotaExceededError')
  }
}

export async function download(s:Sample, keys:Set<string>, signal:AbortSignal, update:()=>void) {
  for (let i=0; i<parts(s); i++) {
    const k = key(s,i)
    if (keys.has(k)) continue
    signal.throwIfAborted()
    const res = await fetch('/chunk/'+k, { cache:'no-store', signal:AbortSignal.any([signal,AbortSignal.timeout(45000)]) })
    if (!res.ok) throw Error('Server returned '+res.status)
    const data = await res.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',data))
    const hex = Array.from(digest, b=>b.toString(16).padStart(2,'0')).join('')
    if (hex !== res.headers.get('X-Digest') || data.byteLength !== Math.min(chunkSize,s.size-i*chunkSize)) {
      throw Error('Incomplete or damaged transfer')
    }
    signal.throwIfAborted()
    await transact('readwrite', store => store.put(data,k))
    keys.add(k)
    update()
  }
}

export async function localAudio(s:Sample) {
  const blobs: Blob[] = []
  for (let i=0; i<parts(s); i++) {
    const buf = await transact<ArrayBuffer>('readonly', store => store.get(key(s,i)))
    if (buf?.byteLength !== Math.min(chunkSize,s.size-i*chunkSize)) throw Error('Missing data. Retry sync.')
    blobs.push(new Blob([buf]))
  }
  return URL.createObjectURL(new Blob(blobs,{ type:s.mime }))
}

export class CodecError extends Error {}
export async function checkDecode(s:Sample) {
  const url = await localAudio(s)
  const audio = new Audio()
  try {
    return await new Promise<number>((resolve,reject) => {
      const timer = setTimeout(() => reject(Error('Decoder timed out for '+s.label)),15000)
      audio.onloadedmetadata = () => {
        clearTimeout(timer)
        if (Math.abs(audio.duration-s.seconds) < 0.25) resolve(audio.duration)
        else reject(new CodecError('Unexpected duration '+audio.duration))
      }
      audio.onerror = () => {
        clearTimeout(timer)
        reject(new CodecError(audio.error?.message || 'Format unsupported'))
      }
      audio.preload = 'metadata'
      audio.src = url
    })
  } finally {
    audio.removeAttribute('src')
    audio.load()
    URL.revokeObjectURL(url)
  }
}
