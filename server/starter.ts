import {createHash,randomUUID} from 'node:crypto'
import {lstatSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import type {DatabaseSync} from 'node:sqlite'
import {formats,type Format} from '../shared/audio.ts'
import {saveCover} from './cover.ts'

type Version = {
  ordinal:number, name:string, format:Format, codec:string, seconds:number,
  sha256:string, cover?:string, lyrics?:string
}
type Song = {title:string, defaultOrdinal:number, lastOrdinal:number, versions:Version[]}

function asset(folder:string,hash:string,extension:Format|'webp') {
  if (typeof hash!=='string' || !/^[0-9a-f]{64}$/.test(hash)) throw Error('Invalid starter file name.')
  const file=join(folder,extension==='webp'?'covers':'audio',hash+'.'+extension)
  if (!lstatSync(file).isFile()) throw Error('Invalid starter file.')
  const data=readFileSync(file)
  if (createHash('sha256').update(data).digest('hex')!==hash)
    throw Error('Starter file failed verification. Restore '+hash+'.'+extension+' from Git and retry.')
  return data
}

// Run inside the transaction that creates the media tables. Local IDs and
// account ownership are always new. No sharing grants or conversations migrate.
export function installStarter(db:DatabaseSync,root:string,folder:string,created:string[]) {
  const catalog=JSON.parse(readFileSync(join(folder,'library.json'),'utf8'))
  if (catalog.schema!==1 || !Array.isArray(catalog.tracks) || !catalog.tracks.length)
    throw Error('Invalid starter library.')
  const owner=db.prepare("SELECT userId FROM library_role WHERE role='artist'").get()?.userId
  if (!owner) throw Error('Create the artist account before loading starter music.')
  const addTrack=db.prepare(`INSERT INTO tracks(id,owner,title,createdAt,defaultOrdinal,lastOrdinal)
    VALUES(?,?,?,?,?,?)`)
  const addVersion=db.prepare(`INSERT INTO track_versions
    (id,trackId,ordinal,name,originalName,format,codec,bytes,seconds,sha256)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
  const addLyrics=db.prepare('INSERT INTO version_lyrics(versionId,lyrics) VALUES(?,?)')
  let time=Date.now()-catalog.tracks.length
  for (const song of catalog.tracks as Song[]) {
    if (!song.title.trim() || !Number.isSafeInteger(song.lastOrdinal) ||
        !song.versions.some(v=>v.ordinal===song.defaultOrdinal)) throw Error('Invalid starter track.')
    const track=randomUUID()
    addTrack.run(track,owner,song.title,++time,song.defaultOrdinal,song.lastOrdinal)
    for (const v of song.versions) {
      if (!Object.hasOwn(formats,v.format) || !Number.isSafeInteger(v.ordinal) || v.ordinal<1 ||
          v.ordinal>song.lastOrdinal || !Number.isFinite(v.seconds) || v.seconds<=0) throw Error('Invalid starter version.')
      const audio=asset(folder,v.sha256,v.format)
      if (!audio.length || audio.length>formats[v.format].limit) throw Error('Invalid starter audio size.')
      const id=randomUUID()
      const name='Version '+v.ordinal+'.'+v.format
      addVersion.run(id,track,v.ordinal,v.name,name,v.format,v.codec,audio.length,v.seconds,v.sha256)
      if (v.cover) saveCover(db,id,asset(folder,v.cover,'webp'))
      if (v.lyrics!==undefined) addLyrics.run(id,v.lyrics)
      // Use the regular upload recovery markers so a power cut also cleans up safely.
      writeFileSync(join(root,id+'.publishing'),'',{flag:'wx',mode:0o600})
      created.push(id)
      writeFileSync(join(root,id+'.audio'),audio,{flag:'wx',mode:0o600})
    }
  }
}
