import type { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage } from 'node:http'
import type { Track } from '../shared/audio.ts'

// Ordinals are immutable. The high-water mark survives removal of the newest take.
export function migrateVersions(db:DatabaseSync) {
  const columns=db.prepare('PRAGMA table_info(tracks)').all().map(row=>row.name)
  if (!columns.includes('defaultOrdinal')) {
    db.exec('ALTER TABLE tracks ADD COLUMN defaultOrdinal INTEGER NOT NULL DEFAULT 1')
  }
  if (!columns.includes('lastOrdinal')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN lastOrdinal INTEGER NOT NULL DEFAULT 1;
      UPDATE tracks SET lastOrdinal=COALESCE((SELECT MAX(ordinal) FROM track_versions WHERE trackId=tracks.id),1)`)
  }
  if (!db.prepare('PRAGMA table_info(track_versions)').all().some(row=>row.name==='uploadId')) {
    db.exec('ALTER TABLE track_versions ADD COLUMN uploadId TEXT')
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS version_upload ON track_versions(trackId,uploadId)')
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='version_lyrics'").get()) {
    db.exec(`
      CREATE TABLE version_lyrics (
        versionId TEXT PRIMARY KEY REFERENCES track_versions(id) ON DELETE CASCADE,
        lyrics TEXT NOT NULL, noteId TEXT REFERENCES notes(id) ON DELETE SET NULL
      );
      INSERT INTO version_lyrics(versionId,lyrics,noteId)
        SELECT v.id,t.lyrics,(SELECT n.id FROM notes n WHERE n.trackId=t.id AND n.owner=t.owner AND n.body=t.lyrics ORDER BY n.changed DESC LIMIT 1)
        FROM tracks t JOIN track_versions v ON v.trackId=t.id AND t.defaultOrdinal=v.ordinal WHERE t.lyrics<>'';
      UPDATE tracks SET lyrics='';
    `)
  }
}

export const selection=`SELECT t.id,t.title,t.starred,v.originalName,v.bytes,v.seconds,v.format,
  v.id AS versionId,v.name AS versionName,v.visibility,c.id AS coverId,v.ordinal,t.defaultOrdinal,
  EXISTS(SELECT 1 FROM version_access WHERE versionId=v.id) AS shared
  FROM tracks t JOIN track_versions v ON v.trackId=t.id
  LEFT JOIN track_covers c ON c.versionId=v.id WHERE t.owner=?`

export const defaults=selection+' AND v.ordinal=t.defaultOrdinal'

export function versionList(db:DatabaseSync,owner:string,id:string) {
  const track=db.prepare('SELECT lastOrdinal+1 AS nextOrdinal FROM tracks WHERE owner=? AND id=?').get(owner,id)
  if (!track) return
  const versions=db.prepare(selection+' AND t.id=? ORDER BY v.ordinal').all(owner,id) as Track[]
  return {versions,nextOrdinal:Number(track.nextOrdinal)}
}

export type Action={name:string}|{makeDefault:true}|{visibility:'private'|'public'}|{share:boolean}
export class ShareConflict extends Error {}
export async function readAction(req:IncomingMessage):Promise<Action|null> {
  if (req.headers['content-type']?.split(';')[0]!=='application/json') return null
  const chunks:Buffer[]=[]
  let bytes=0
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    bytes+=chunk.length
    if (bytes>2048) return null
    chunks.push(chunk)
  }
  try {
    const value=JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!value || Object.keys(value).length!==1) return null
    if (value.makeDefault===true) return {makeDefault:true}
    if (value.visibility==='private'||value.visibility==='public') return {visibility:value.visibility}
    if (typeof value.share==='boolean') return {share:value.share}
    if (typeof value.name!=='string' || /[\x00-\x1f\x7f]/.test(value.name)) return null
    const name=value.name.trim()
    return name && name.length<=100?{name}:null
  } catch {return null}
}

export function updateVersion(db:DatabaseSync,owner:string,id:string,version:string,action:Action) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const item=db.prepare(selection+' AND t.id=? AND v.id=?').get(owner,id,version) as Track|undefined
    if (!item) {
      db.exec('ROLLBACK')
      return
    }
    if ('visibility' in action) {
      db.prepare('UPDATE track_versions SET visibility=? WHERE id=?').run(action.visibility,version)
      if (action.visibility==='private') db.prepare('DELETE FROM version_access WHERE versionId=?').run(version)
    } else if ('share' in action) {
      if (action.share) {
        if (item.visibility!=='public' || item.ordinal!==item.defaultOrdinal) throw new ShareConflict()
        const listener=db.prepare("SELECT userId FROM library_role WHERE role='listener'").get()
        if (!listener) throw new ShareConflict()
        db.prepare('INSERT OR IGNORE INTO version_access(listenerId,versionId) VALUES(?,?)').run(listener.userId,version)
      } else db.prepare('DELETE FROM version_access WHERE versionId=?').run(version)
    } else if ('name' in action) {
      db.prepare('UPDATE track_versions SET name=? WHERE id=?').run(action.name,version)
    } else if (item.ordinal!==item.defaultOrdinal) {
      // A new default always requires a fresh grant, even after switching back.
      // No recording, playback history or discussion is reassigned.
      db.prepare('DELETE FROM version_access WHERE versionId IN (SELECT id FROM track_versions WHERE trackId=?)').run(id)
      db.prepare('UPDATE tracks SET defaultOrdinal=?,revision=revision+1 WHERE id=?').run(item.ordinal,id)
    }
    const result=versionList(db,owner,id)
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
