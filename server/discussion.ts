import type { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage } from 'node:http'
import { selection,versionList } from './versions.ts'

export const permitted=` FROM version_access a JOIN track_versions v ON v.id=a.versionId
  JOIN tracks t ON t.id=v.trackId LEFT JOIN track_covers c ON c.versionId=v.id
  WHERE a.listenerId=? AND v.visibility='public' AND v.ordinal=t.defaultOrdinal`

type Send=(status:number,data?:object)=>void

export function migrateDiscussion(db:DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY, versionId TEXT NOT NULL REFERENCES track_versions(id) ON DELETE CASCADE,
      author TEXT NOT NULL, message TEXT NOT NULL, created INTEGER NOT NULL, position INTEGER
    );
    CREATE INDEX IF NOT EXISTS feedback_time ON feedback(versionId,id);
    CREATE TABLE IF NOT EXISTS pending_removal (versionId TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS retired_upload (requestId TEXT PRIMARY KEY);
  `)
}

async function read(req:IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0]!=='application/json') return
  const parts:Buffer[]=[]
  let size=0
  for await (const part of req.iterator({destroyOnReturn:false})) {
    size+=part.length
    if (size>65536) return
    parts.push(part)
  }
  try {return JSON.parse(Buffer.concat(parts).toString('utf8'))} catch {return}
}

export async function discussion(db:DatabaseSync,req:IncomingMessage,user:string,version:string,send:Send,track?:string) {
  if (req.method!=='GET' && req.method!=='POST') return send(405)
  const post=req.method==='POST'
  const data=post?await read(req):undefined
  // Recheck after reading the request, with the same grant as audio and covers.
  db.exec(post?'BEGIN IMMEDIATE':'BEGIN')
  try {
    const allowed=track?db.prepare(selection+' AND t.id=? AND v.id=?').get(user,track,version):
      db.prepare('SELECT v.seconds'+permitted+' AND v.id=?').get(user,version)
    if (!allowed) return send(404)
    const duration=Math.floor(Number(allowed.seconds)*1000)
    if (post) {
      const time=data?.position
      if (typeof data?.message!=='string' || !data.message.trim() || data.message.length>4000 || data.message.includes('\0') ||
          (time!==null && (!Number.isSafeInteger(time) || time<0 || time>duration))) {
        return send(400,{message:'Enter feedback and choose a time within this recording.'})
      }
      if (track && !db.prepare('SELECT 1 FROM feedback WHERE versionId=? AND position IS ?').get(version,time))
        return send(409,{message:'Choose an existing conversation to reply.'})
      db.prepare('INSERT INTO feedback(versionId,author,message,created,position) VALUES(?,?,?,?,?)')
        .run(version,track?'Artist':'Listener',data.message.trim(),Date.now(),time)
    }
    const messages=db.prepare('SELECT id,author,message,created,position FROM feedback WHERE versionId=? ORDER BY id').all(version)
    db.exec('COMMIT')
    send(200,{messages,duration})
  } finally {if (db.isTransaction) db.exec('ROLLBACK')}
}

export async function removeVersion(db:DatabaseSync,req:IncomingMessage,owner:string,id:string,version:string,
  send:Send,cleanup:()=>void) {
  const confirm=await read(req)
  db.exec('BEGIN IMMEDIATE')
  try {
    const list=versionList(db,owner,id)
    const item=list?.versions.find(row=>row.versionId===version)
    if (!item || !list) return send(404)
    const remaining=list.versions.filter(row=>row.versionId!==version)
    const replacement=remaining.find(row=>row.ordinal===item.defaultOrdinal)??remaining[0]
    if (confirm?.versionId!==version || confirm?.wholeTrack!==!remaining.length ||
        confirm?.defaultId!==(replacement?.versionId??null) || confirm?.wasDefault!==(item.ordinal===item.defaultOrdinal))
      return send(409,{message:'The versions changed. Reload before confirming removal.'})
    const request=db.prepare('SELECT uploadId FROM track_versions WHERE id=?').get(version)
    db.prepare('INSERT OR IGNORE INTO retired_upload VALUES(?)').run(String(request?.uploadId??id))
    db.prepare('INSERT INTO pending_removal VALUES(?)').run(version)
    db.prepare('DELETE FROM track_versions WHERE id=?').run(version)
    if (replacement) {
      if (item.ordinal===item.defaultOrdinal) {
        db.prepare('DELETE FROM version_access WHERE versionId IN (SELECT id FROM track_versions WHERE trackId=?)').run(id)
      }
      db.prepare('UPDATE tracks SET defaultOrdinal=?,revision=revision+1 WHERE id=?').run(replacement.ordinal,id)
    } else {
      db.prepare('DELETE FROM tracks WHERE id=? AND owner=?').run(id,owner)
    }
    db.exec('COMMIT')
    cleanup()
    const pending=!!db.prepare('SELECT 1 FROM pending_removal WHERE versionId=?').get(version)
    return send(200,{versions:versionList(db,owner,id)?.versions??[],pending})
  } finally {if (db.isTransaction) db.exec('ROLLBACK')}
}
