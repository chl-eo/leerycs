import {studioView} from '../src/useStudio'
import {compareDraft} from '../src/studioSync'
import {it,expect} from 'vitest'
import {durationMatches,readiness,validCatalog} from '../src/sync'
import {verified,type LocalTake,type Take} from '../src/device'

const owner='artist'
const tracks:Take[]=Array.from({length:40},(_,index)=>({
  id:'one',title:'Tide',versionId:String(index),versionName:'Version '+(index+1),
  format:'wav',bytes:10,seconds:8,coverId:null,ordinal:index+1,defaultOrdinal:1,
  sha256:String(index),revision:1,coverBytes:0
}))
const list={owner,checked:1,tracks}
it('U13 rejects placeholder and malformed manifests before pruning saved music',()=>{
  expect(validCatalog({tracks:[]})).toBe(false)
  expect(validCatalog({schema:1,tracks:[]})).toBe(true)
  const take={...tracks[0],id:crypto.randomUUID(),versionId:crypto.randomUUID(),sha256:'a'.repeat(64)}
  expect(validCatalog({schema:1,tracks:[take]})).toBe(true)
  expect(validCatalog({schema:1,tracks:[take,take]})).toBe(false)
  expect(validCatalog({schema:1,tracks:[{...take,bytes:0}]})).toBe(false)
})
const files:LocalTake[]=tracks.map(t=>({...t,owner,complete:true,audio:new Blob(['abcdefghij']),
  storedBytes:10,digest:t.sha256,copy:false}))

it('U13 counts verified versions once, keeps earlier versions and rechecks missing files',()=>{
  const partial=files.slice(0,39)
  const result=readiness(list,[...partial,files[0]],30)
  expect(result.ready).toBe(39)
  expect(result.shortfall).toBeGreaterThan(0)
  expect(result.pending.map(p=>p.track.versionName)).toEqual(['Version 40'])
  expect(readiness(list,files,0)).toMatchObject({ready:40,shortfall:0,pending:[]})
  expect(readiness(list,partial).ready).toBe(39)
  expect(readiness({...list,tracks:[...tracks,tracks[0]]},files).ready).toBe(40)
  expect(readiness(list,[{...files[0],sha256:'changed'}]).ready).toBe(0)
  expect(readiness(list,[{...files[0],coverId:'changed'}]).ready).toBe(0)
})
it('U13 rejects invalid, incomplete, truncated or foreign saves',()=>{
  const file=files[0]
  expect(verified(file,owner)).toBe(true)
  expect(verified({...file,complete:false} as unknown as LocalTake,owner)).toBe(false)
  expect(verified({...file,storedBytes:15},owner)).toBe(false)
  expect(verified({...file,digest:'bad'},owner)).toBe(false)
  expect(verified({...file,coverId:'missing'},owner)).toBe(false)
  expect(verified(file,'listener')).toBe(false)
})
it('U14 accepts small codec padding, rejects truncated and mismatched listening copies',()=>{
  expect(durationMatches(8.04,8)).toBe(true)
  for (const value of [NaN,Infinity,0,2,7,9.1]) expect(durationMatches(value,8)).toBe(false)
  expect(durationMatches(118.9,120)).toBe(false)
  expect(readiness(list,[{...files[0],copy:true,digest:'copy'}]).copies).toEqual([tracks[0]])
})
it('Studio protects version-specific lyrics and only sends changed fields',()=>{
  const draft={id:'0',owner,token:'local',title:'Tide',lyrics:'Phone words',
    base:{title:'Tide',lyrics:'Original',versionId:'0'}}
  const current={...list,tracks:[{...tracks[0],title:'New title'},tracks[1]],lyrics:{'0':'Original','1':'New words'}}
  expect(compareDraft(draft,current)).toMatchObject({conflict:false,changes:{lyrics:'Phone words',title:undefined}})
  expect(compareDraft(draft,{...current,lyrics:{'0':'Both changed'}})?.conflict).toBe(true)
  expect(compareDraft(draft,{...current,tracks:[tracks[1]]})).toBeUndefined()
  expect(compareDraft({...draft,title:'Phone title'},current)?.conflict).toBe(true)
  expect(compareDraft(draft,{...current,lyrics:{'0':'Phone words'}})?.changes).toEqual({lyrics:undefined,title:undefined})
})
it('Offline Studio merges stars and drafts without changing a linked version or losing its reference',()=>{
  const note={id:'n',body:'Old',title:'Untitled 1',revision:2,trackId:'one',starred:1,reference:'https://example.org'}
  const snapshot={...list,workspace:{notes:[note],favorites:['one'],feedback:[]},lyrics:{'0':'Lyric A','1':'Lyric B'}}
  const item={owner,changed:1,token:'local'}
  const view=studioView({list:snapshot,work:[],edits:[
    {...item,id:'n',kind:'notes',title:note.title,starred:false},
    {...item,id:'n',kind:'draft',note:{...note,body:'Edited'}},
    {...item,id:'one',kind:'tracks',title:'Tide',starred:false}
  ]})
  expect(view.stars.size).toBe(0)
  expect(view.notes).toEqual([{...note,starred:0,body:'Edited',excerpt:'Edited'}])
  expect(view.lyrics).toEqual(snapshot.lyrics)
  expect(view.unique('')).toBe('Untitled 2')
  expect(view.unique(' tide ')).toBe('tide 1')
  expect(view.unique(note.title,note.id)).toBe(note.title)
  expect(note.starred).toBe(1)
})
