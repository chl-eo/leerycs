import type { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage } from 'node:http'
import type { TrackDetails } from '../shared/audio.ts'
import { maxPhotoBytes, oversizedPhoto } from '../shared/cover.ts'
import { CoverError, prepareCover, saveCover } from './cover.ts'

export type DetailChanges=Partial<TrackDetails> & {cover?:Buffer|null,lyrics?:string,revision?:number}
export class StaleEdit extends Error {}

// Called under the store's startup write lock. Keep existing recordings intact.
export function migrateDetails(db: DatabaseSync) {
  if (!db.prepare('PRAGMA table_info(tracks)').all().some(column => column.name === 'description')) {
    db.exec("ALTER TABLE tracks ADD COLUMN description TEXT NOT NULL DEFAULT ''")
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS track_covers (
      versionId TEXT PRIMARY KEY NOT NULL REFERENCES track_versions(id) ON DELETE CASCADE,
      id TEXT NOT NULL UNIQUE, webp BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL REFERENCES user(id),
      title TEXT NOT NULL COLLATE NOCASE, UNIQUE(owner,title)
    );
    CREATE TABLE IF NOT EXISTS version_access (
      listenerId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      versionId TEXT NOT NULL REFERENCES track_versions(id) ON DELETE CASCADE,
      PRIMARY KEY(listenerId,versionId)
    );
  `)
  for (const table of ['tracks','notes']) {
    const existing=db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name)
    const fields=table==='tracks'?["lyrics TEXT NOT NULL DEFAULT ''"]:[
      "body TEXT NOT NULL DEFAULT ''","reference TEXT NOT NULL DEFAULT ''",
      'trackId TEXT REFERENCES tracks(id) ON DELETE SET NULL','changed INTEGER NOT NULL DEFAULT 0',
    ]
    for(const field of [...fields,'revision INTEGER NOT NULL DEFAULT 1','starred INTEGER NOT NULL DEFAULT 0']) {
      if (!existing.includes(field.split(' ')[0])) db.exec('ALTER TABLE '+table+' ADD COLUMN '+field)
    }
  }
}

export const titleKey = (text: string) => text.trim().normalize('NFC').toLowerCase()

// Resolve names inside the same write transaction as the insert or edit.
// Only the item being edited is excluded, even if both tables contain its ID.
export function uniqueTitle(db: DatabaseSync, owner: string, input: string,
  except?: { kind: 'track'|'note', id: string }) {
  const taken = new Set<string>()
  for (const row of db.prepare(`
    SELECT 'track' AS kind, id, title FROM tracks WHERE owner=?
    UNION ALL
    SELECT 'note' AS kind, id, title FROM notes WHERE owner=?
  `).iterate(owner,owner)) {
    if (except && except.kind===row.kind && except.id===row.id) continue
    taken.add(titleKey(String(row.title)))
  }
  const title=input.trim()
  if (title && !taken.has(titleKey(title))) return title
  const stem=title || 'Untitled'
  let n=1
  while (taken.has(titleKey(stem+' '+n))) n++
  return stem+' '+n
}

export async function readDetails(req: IncomingMessage): Promise<DetailChanges | null> {
  const type=req.headers['content-type']??''
  const multipart=type.split(';')[0]==='multipart/form-data'
  if (!multipart && type.split(';')[0]!=='application/json') return null
  const maxText=1_048_576
  const limit=maxText+(multipart?maxPhotoBytes+4096:0)
  if (Number(req.headers['content-length'])>limit) throw new CoverError(multipart?oversizedPhoto:'Shorten the track details.')
  const chunks: Buffer[]=[]
  let length=0
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    length+=chunk.length
    if (length>limit) throw new CoverError(multipart?oversizedPhoto:'Shorten the track details.')
    chunks.push(chunk)
  }
  try {
    const bytes=Buffer.concat(chunks)
    let photo:File|undefined
    let json:string
    if (multipart) {
      const form=await new Response(bytes,{headers:{'Content-Type':type}}).formData()
      const details=form.get('details')
      const file=form.get('cover')
      if (typeof details!=='string' || !(file instanceof File) || form.getAll('cover').length!==1 ||
          Buffer.byteLength(details)>maxText) return null
      json=details
      photo=file
    } else json=bytes.toString('utf8')
    const value=JSON.parse(json)
    if (!value || typeof value!=='object' || Array.isArray(value)) return null
    const {title,description,lyrics,revision}=value
    if (lyrics!==undefined && (typeof lyrics!=='string' || lyrics.includes('\0'))) return null
    if (revision!==undefined && (!Number.isSafeInteger(revision) || revision<1)) return null
    if (title!==undefined && (typeof title!=='string' || /[\r\n\0]/.test(title))) return null
    if (description!==undefined && (typeof description!=='string' || description.includes('\0'))) return null
    if (value.cover!==undefined && (value.cover!==null || photo)) return null
    const cover=photo?await prepareCover(new Uint8Array(await photo.arrayBuffer())):value.cover
    return {title,description,cover,lyrics,revision}
  } catch(error) {
    if (error instanceof CoverError) throw error
    return null
  }
}

export function privateDetails(db:DatabaseSync, owner:string, id:string) {
  return db.prepare('SELECT title,description FROM tracks WHERE owner=? AND id=?')
    .get(owner,id) as TrackDetails|undefined
}

export function editDetails(db:DatabaseSync, owner:string, id:string, changes:DetailChanges, versionId?:string) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const prior=privateDetails(db,owner,id)
    if (!prior) {
      db.exec('ROLLBACK')
      return
    }
    const current=db.prepare('SELECT revision FROM tracks WHERE id=? AND owner=?').get(id,owner)!
    if (changes.revision!==undefined && current.revision!==changes.revision) throw new StaleEdit()
    const title=changes.title===undefined?prior.title:uniqueTitle(db,owner,changes.title,{kind:'track',id})
    const description=changes.description??prior.description
    db.prepare('UPDATE tracks SET title=?,description=?,revision=revision+1 WHERE id=? AND owner=?')
      .run(title,description,id,owner)
    if (changes.cover!==undefined || changes.lyrics!==undefined) {
      const version=versionId
        ? db.prepare('SELECT id FROM track_versions WHERE trackId=? AND id=?').get(id,versionId)
        : db.prepare('SELECT v.id FROM track_versions v JOIN tracks t ON t.id=v.trackId WHERE t.id=? AND v.ordinal=t.defaultOrdinal').get(id)
      if (!version) {db.exec('ROLLBACK');return}
      if (changes.lyrics!==undefined) db.prepare(`INSERT INTO version_lyrics(versionId,lyrics) VALUES(?,?)
        ON CONFLICT(versionId) DO UPDATE SET lyrics=excluded.lyrics,noteId=NULL WHERE lyrics<>excluded.lyrics`)
        .run(version.id,changes.lyrics)
      saveCover(db,String(version.id),changes.cover)
    }
    db.exec('COMMIT')
    return {title,description}
  } catch(error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
