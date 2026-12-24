import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,mkdirSync,rmSync,rmdirSync,existsSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createMediaStore} from '../server/media.ts'
import {expect,it} from 'vitest'
import {migrateDetails} from '../server/details.ts'
import {migrateVersions} from '../server/versions.ts'
import {saveNote} from '../server/writing.ts'
import {groupMessages,stamp} from '../src/Feedback'

it('U10 remembers the exact attached time and keeps General separate from zero',()=>{
  const attached=stamp(72,120000)
  const later=stamp(80,120000)
  expect(attached).toBe(72000)
  expect(later).toBe(80000)
  expect(stamp(72.0998,120000)).toBe(72100)
  expect(stamp(120.1,120000)).toBe(120000)
  const groups=groupMessages([attached,0,null,attached,later].map((position,id)=>({id,position,message:'Reply',created:1,author:'Artist'})))
  expect(groups.map(([time,rows])=>[time,rows.length])).toEqual([[null,1],[0,1],[72000,2],[80000,1]])
})

it('S20 upgrades lyrics onto the current default just once and rolls back invalid multi-version selections',()=>{
  const db=new DatabaseSync(':memory:')
  try {
    db.exec("CREATE TABLE user(id TEXT PRIMARY KEY); INSERT INTO user VALUES('artist');"+
      "CREATE TABLE tracks(id TEXT PRIMARY KEY,owner TEXT,title TEXT,createdAt INTEGER,defaultOrdinal INTEGER);"+
      "INSERT INTO tracks VALUES('song','artist','Old title',1,2);"+
      "CREATE TABLE track_versions(id TEXT PRIMARY KEY,trackId TEXT,ordinal INTEGER);"+
      "INSERT INTO track_versions VALUES('a','song',1),('b','song',2)")
    migrateDetails(db)
    db.exec("UPDATE tracks SET lyrics='Old chorus'; INSERT INTO notes(id,owner,title,body,trackId) VALUES('note','artist','My note','Old chorus','song')")
    migrateVersions(db)
    const lyrics=()=>db.prepare('SELECT versionId,lyrics,noteId FROM version_lyrics ORDER BY versionId').all()
    expect(lyrics()).toEqual([{versionId:'b',lyrics:'Old chorus',noteId:'note'}])
    const draft={title:'My note',revision:1,reference:'',body:'New draft'}
    const apply=(versions:string[])=>saveNote(db,'artist','note',{...draft,apply:{id:'song',revision:1,versions}})
    expect(()=>apply(['a','wrong'])).toThrow()
    expect(lyrics()).toHaveLength(1)
    apply(['a','b'])
    migrateVersions(db)
    expect(lyrics().map(r=>r.lyrics)).toEqual(['New draft','New draft'])
    expect(db.prepare('SELECT title FROM tracks').get()?.title).toBe('Old title')
  } finally {db.close()}
})

it('S24 retries a blocked file on restart without disturbing unrelated originals',()=>{
  const db=new DatabaseSync(':memory:')
  const root=mkdtempSync(join(tmpdir(),'s24-cleanup-'))
  try {
    db.exec('CREATE TABLE user(id TEXT PRIMARY KEY)')
    createMediaStore(db,root).cancel()
    const retired=randomUUID()
    const path=join(root,retired+'.audio')
    const unrelated=join(root,randomUUID()+'.audio')
    writeFileSync(unrelated,'untouched')
    db.prepare('INSERT INTO pending_removal VALUES(?)').run(retired)
    mkdirSync(path)
    createMediaStore(db,root).cancel()
    expect(db.prepare('SELECT versionId FROM pending_removal').get()?.versionId).toBe(retired)
    rmdirSync(path)
    writeFileSync(path,'retired')
    createMediaStore(db,root).cancel()
    expect(existsSync(path)).toBe(false)
    expect(existsSync(unrelated)).toBe(true)
    expect(db.prepare('SELECT versionId FROM pending_removal').get()).toBeUndefined()
  } finally {db.close();rmSync(root,{recursive:true,force:true})}
})
