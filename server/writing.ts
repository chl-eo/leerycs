import type { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage } from 'node:http'
import { referenceURL, searchKey, type Note, type Target } from '../shared/writing.ts'
import { StaleEdit, uniqueTitle } from './details.ts'

type Send=(status:number,data?:object)=>void
type Draft=Pick<Note,'title'|'body'|'reference'|'revision'> & {apply?:Target}

async function readObject(req:IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0]!=='application/json') return
  const parts:Buffer[]=[]
  let size=0
  for await (const part of req.iterator({destroyOnReturn:false})) {
    size+=part.length
    if (size>1_048_576) return
    parts.push(part)
  }
  try {
    const value=JSON.parse(Buffer.concat(parts).toString('utf8'))
    if (value && typeof value==='object' && !Array.isArray(value)) return value
  } catch {return}
}

function validDraft(data:Draft) {
  return data && typeof data.title==='string' && !/[\0\r\n]/.test(data.title) &&
    typeof data.body==='string' && !data.body.includes('\0') &&
    typeof data.reference==='string' && (!data.reference.trim() || referenceURL(data.reference)) &&
    Number.isSafeInteger(data.revision) && data.revision>=0 &&
    (data.apply===undefined || (typeof data.apply?.id==='string' && Number.isSafeInteger(data.apply.revision)
      && Array.isArray(data.apply.versions) && data.apply.versions.length>0
      && data.apply.versions.every(id=>typeof id==='string') && new Set(data.apply.versions).size===data.apply.versions.length))
}

const noteFields='SELECT id,title,body,reference,revision,trackId,starred FROM notes WHERE owner=? AND id=?'

// Saving and applying share one transaction. A conflict on either document
// leaves both documents unchanged and the client keeps the editable draft.
export function saveNote(db:DatabaseSync,owner:string,id:string,draft:Draft) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const prior=db.prepare(noteFields).get(owner,id)
    if ((prior?.revision??0)!==draft.revision) throw new StaleEdit('note')
    const title=uniqueTitle(db,owner,draft.title,{kind:'note',id})
    const {body,reference,apply}=draft
    if (apply) {
      const result=db.prepare(`UPDATE tracks SET revision=revision+1
        WHERE id=? AND owner=? AND revision=?`).run(apply.id,owner,apply.revision)
      if (!result.changes) throw new StaleEdit('track')
    }
    if (prior) {
      db.prepare(`UPDATE notes SET title=?,body=?,reference=?,revision=revision+1,
        trackId=COALESCE(?,trackId),changed=? WHERE owner=? AND id=?`)
        .run(title,body,reference.trim(),apply?.id??null,Date.now(),owner,id)
    } else {
      db.prepare('INSERT INTO notes(id,owner,title,body,reference,trackId,changed) VALUES(?,?,?,?,?,?,?)')
        .run(id,owner,title,body,reference.trim(),apply?.id??null,Date.now())
    }
    if (apply) {
      const save=db.prepare(`INSERT INTO version_lyrics(versionId,lyrics,noteId)
        SELECT id,?,? FROM track_versions WHERE trackId=? AND id=?
        ON CONFLICT(versionId) DO UPDATE SET lyrics=excluded.lyrics,noteId=excluded.noteId`)
      for (const version of apply.versions) {
        if (!save.run(body,id,apply.id,version).changes) throw new StaleEdit('track')
      }
    }
    const saved=db.prepare(noteFields).get(owner,id)
    db.exec('COMMIT')
    return saved
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export async function writingRoute(db:DatabaseSync,owner:string,req:IncomingMessage,send:Send) {
  const {pathname,searchParams}=new URL(req.url!,'http://localhost')
  const choices=/^\/api\/artist\/notes\/([0-9a-f-]{36})\/choices\/([0-9a-f-]{36})$/.exec(pathname)
  if (choices && req.method==='GET') {
    const track=db.prepare('SELECT title,revision FROM tracks WHERE id=? AND owner=?').get(choices[2],owner)
    if (!track) return send(404)
    const versions=db.prepare(`SELECT v.id,v.name,COALESCE(l.lyrics,'') AS lyrics,
      v.ordinal=t.defaultOrdinal AS isDefault,l.noteId=? AS linked
      FROM tracks t JOIN track_versions v ON v.trackId=t.id LEFT JOIN version_lyrics l ON l.versionId=v.id
      WHERE t.id=? AND t.owner=? ORDER BY v.ordinal`).all(choices[1],choices[2],owner)
    return send(200,{...track,versions})
  }
  if (pathname==='/api/artist/search') {
    if (req.method!=='GET') return send(405)
    const query=searchKey(searchParams.get('q')??'')
    const matches=(text:unknown)=>searchKey(String(text)).includes(query)
    const tracks=db.prepare('SELECT id,title FROM tracks WHERE owner=?').all(owner)
      .filter(row=>matches(row.title)).map(row=>row.id)
    const notes=db.prepare('SELECT id,title,body FROM notes WHERE owner=?').all(owner)
      .filter(row=>matches(row.title)||matches(row.body)).map(row=>row.id)
    return send(200,{tracks,notes})
  }
  const favorite=/^\/api\/artist\/(tracks|notes)\/([0-9a-f-]{36})\/favorite$/.exec(pathname)
  if (favorite) {
    if (req.method!=='PUT') return send(405)
    const data=await readObject(req)
    if (typeof data?.starred!=='boolean') return send(400)
    const sql=favorite[1]==='tracks'?'UPDATE tracks SET starred=? WHERE owner=? AND id=?':
      'UPDATE notes SET starred=? WHERE owner=? AND id=?'
    const result=db.prepare(sql).run(Number(data.starred),owner,favorite[2])
    return result.changes?send(200,{starred:data.starred}):send(404)
  }
  if (pathname==='/api/artist/notes') {
    if (req.method!=='GET') return send(405)
    const notes=db.prepare(`SELECT id,title,substr(body,1,120) AS excerpt,trackId,starred
      FROM notes WHERE owner=? ORDER BY changed DESC,rowid DESC`).all(owner)
    return send(200,{notes,nextTitle:uniqueTitle(db,owner,'')})
  }
  const match=/^\/api\/artist\/notes\/([0-9a-f-]{36})$/.exec(pathname)
  if (!match) return send(404)
  const id=match[1]
  if (req.method==='GET') {
    const note=db.prepare(noteFields).get(owner,id)
    return note?send(200,{note}):send(404)
  }
  if (req.method!=='PUT') return send(405)
  const data=await readObject(req)
  if (!validDraft(data)) return send(400,{message:'Check the title, draft and HTTPS reference. Notes must fit within 1 MB.'})
  try {return send(200,{note:saveNote(db,owner,id,data)})}
  catch(error) {
    if (error instanceof StaleEdit) return send(409,{conflict:error.message})
    throw error
  }
}
