import {afterEach,beforeEach,expect,it} from 'vitest'
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {libraryTarget,newPassword,openLibrary,provision} from '../server/accounts.ts'
import {createMediaStore} from '../server/media.ts'

let folder:string,root:string,db:Awaited<ReturnType<typeof openLibrary>>
const starter=resolve('starter')
const accounts={
  artist:{email:'artist@example.com',password:newPassword()},
  listener:{email:'listener@example.com',password:newPassword()}
}

beforeEach(async()=>{
  folder=mkdtempSync(join(tmpdir(),'leerycs-starter-'))
  const {database}=libraryTarget(false,folder)
  root=database+'.media'
  db=await openLibrary(database)
  await provision(db,accounts)
})
afterEach(()=>{
  db.close()
  rmSync(folder,{recursive:true,force:true})
})

it('installs the reviewed recordings once, under the local artist, with no feedback or grants',()=>{
  createMediaStore(db,root,starter)
  const count=(table:string)=>db.prepare('SELECT count(*) AS n FROM '+table).get()?.n
  expect(count('tracks')).toBe(17)
  expect(count('track_versions')).toBe(19)
  expect(count('track_covers')).toBe(13)
  expect(count('version_lyrics')).toBe(6)
  expect(count('notes')).toBe(0)
  expect(count('feedback')).toBe(0)
  expect(count('version_access')).toBe(0)
  expect(db.prepare("SELECT 1 FROM track_versions WHERE visibility!='private'").get()).toBeUndefined()
  expect(db.prepare("SELECT 1 FROM tracks WHERE owner<>(SELECT userId FROM library_role WHERE role='artist')").get()).toBeUndefined()
  const files=db.prepare('SELECT id,bytes,sha256 FROM track_versions').all()
  for(const file of files) {
    const bytes=readFileSync(join(root,file.id+'.audio'))
    expect(bytes.length).toBe(file.bytes)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(file.sha256)
  }
  expect(readdirSync(root)).toHaveLength(19)
  db.exec("UPDATE tracks SET title='Changed' WHERE rowid=1")
  createMediaStore(db,root,starter)
  expect(count('tracks')).toBe(17)
  expect(db.prepare("SELECT 1 FROM tracks WHERE title='Changed'").get()).toBeDefined()
  db.exec('DELETE FROM track_versions; DELETE FROM tracks')
  createMediaStore(db,root,starter)
  expect(count('tracks')).toBe(0)
})

it('rejects a damaged import, cleans the first recording and retries on the next start',()=>{
  const damaged=join(folder,'damaged')
  mkdirSync(damaged)
  const catalog=JSON.parse(readFileSync(join(starter,'library.json'),'utf8'))
  const first=catalog.tracks[0].versions[0]
  delete first.cover
  mkdirSync(join(damaged,'audio'))
  const name=first.sha256+'.'+first.format
  writeFileSync(join(damaged,'audio',name),readFileSync(join(starter,'audio',name)))
  const second=catalog.tracks[1].versions[0]
  writeFileSync(join(damaged,'audio',second.sha256+'.'+second.format),'incomplete')
  writeFileSync(join(damaged,'library.json'),JSON.stringify(catalog))
  expect(()=>createMediaStore(db,root,damaged)).toThrow(/verification/)
  expect(readdirSync(root)).toEqual([])
  createMediaStore(db,root,starter)
  expect(readdirSync(root)).toHaveLength(19)
})

it('keeps old phone accounts accessible and separates new trial data',async()=>{
  const legacy=join(folder,'existing')
  const original=join(legacy,'s03','test.sqlite')
  const old=await openLibrary(original)
  try {await provision(old,accounts)} finally {old.close()}
  expect(libraryTarget(false,legacy)).toEqual({database:original,previous:true})
  expect(libraryTarget(true,legacy).database).not.toBe(original)
  const regular=await openLibrary(join(legacy,'library.sqlite'))
  try {await provision(regular,accounts)} finally {regular.close()}
  expect(libraryTarget(false,legacy).previous).toBe(false)
})
