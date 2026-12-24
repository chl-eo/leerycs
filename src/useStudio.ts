import {useEffect,useMemo,useState} from 'react'
import type {Note} from '../shared/writing'
import {drafts,editKey,lastCatalog,pendingEdits,writeEdit,type Catalog,type PendingEdit,type Trust,type Work} from './device'

type Snapshot={list?:Catalog,work:Work[],edits:PendingEdit[]}
const initial:Snapshot={work:[],edits:[]}
const key=(text:string)=>text.trim().normalize('NFC').toLowerCase()

export function studioView({list,work,edits}:Snapshot) {
  const workspace=list?.workspace
  const stars=new Set(workspace?.favorites)
  const notes=new Map(workspace?.notes.map(note=>[note.id,note]))
  const pending:Note[]=[]
  const tracks=list?.tracks??[]
  const titles=new Map(tracks.map(t=>[t.id,t.title]))
  const lyrics={...list?.lyrics}
  for(const item of work) {
    if(!item.base) continue
    lyrics[item.id]=item.lyrics
    const track=tracks.find(t=>t.versionId===item.id)
    if(track && item.title!==item.base.title) titles.set(track.id,item.title)
  }
  for(const item of edits) {
    if(item.kind!=='draft') continue
    // A separately changed star must survive editing a note.
    pending.push({...item.note,starred:notes.get(item.id)?.starred??0})
    notes.delete(item.id)
  }
  const all=[...pending,...notes.values()]
  for(const item of edits) {
    if(item.kind==='tracks') {
      if(item.starred) stars.add(item.id)
      else stars.delete(item.id)
    }
    if(item.kind==='notes') {
      const i=all.findIndex(note=>note.id===item.id)
      if(i>=0) all[i]={...all[i],starred:Number(item.starred)}
    }
  }
  function unique(input:string,id?:string) {
    const taken=new Set([...titles.values(),...work.map(w=>w.title),...all.filter(n=>n.id!==id).map(n=>n.title)].map(key))
    const title=input.trim()
    if(title && !taken.has(key(title))) return title
    const stem=title||'Untitled'
    let n=1
    while(taken.has(key(stem+' '+n))) n++
    return stem+' '+n
  }
  return {notes:all.map(note=>({...note,excerpt:note.body.slice(0,120)})),stars,titles,lyrics,unique}
}

export function useStudio(grant?:Trust) {
  const [snapshot,setSnapshot]=useState<Snapshot>(initial)
  const [problems,explain]=useState<Record<string,string>>({})
  const [failed,fail]=useState(false)
  const [revision,check]=useState(0)
  const reload=()=>check(n=>n+1)
  useEffect(()=>{
    if(!grant?.studio) return
    let active=true
    void Promise.all([lastCatalog(grant),drafts(grant),pendingEdits(grant)]).then(([list,work,edits])=>{
      if(active) {setSnapshot({list,work,edits});fail(false)}
    }).catch(()=>{if(active) fail(true)})
    const read=(event:Event)=>{explain((event as CustomEvent).detail);reload()}
    window.addEventListener('studio-checked',read)
    return ()=>{active=false;window.removeEventListener('studio-checked',read)}
  },[grant?.owner,grant?.studio,grant?.checked,revision])
  const view=useMemo(()=>studioView(snapshot),[snapshot])
  const {edits}=snapshot
  async function store(item:PendingEdit,previous?:string,remove=false) {
    if (!grant?.studio) throw Error()
    await writeEdit(grant,item,previous,remove)
    setSnapshot(before=>{
      const rest=before.edits.filter(e=>editKey(e)!==editKey(item))
      return {...before,edits:remove?rest:[item,...rest]}
    })
  }
  function fields(id:string) {
    if(!grant?.studio) throw Error()
    return {owner:grant.owner,id,changed:Date.now(),token:crypto.randomUUID()}
  }
  async function save(draft:Note) {
    const note={...draft,title:view.unique(draft.title,draft.id),reference:draft.reference.trim()}
    const {title,body,reference,revision}=note
    if(new Blob([JSON.stringify({title,body,reference,revision})]).size>1048576)
      throw Error('Notes must fit within 1 MB.')
    const previous=edits.find(e=>e.kind==='draft' && e.id===note.id)
    await store({...fields(note.id),kind:'draft',note},previous?.token)
    return note
  }
  async function toggle(kind:'tracks'|'notes',id:string,starred:boolean) {
    const title=kind==='tracks'?view.titles.get(id):view.notes.find(n=>n.id===id)?.title
    if(!title) throw Error()
    const previous=edits.find(e=>e.kind===kind && e.id===id)
    await store({...fields(id),kind,title,starred},previous?.token)
  }
  return {...snapshot,...view,problems,reload,failed,save,toggle,store,fields}
}
export type StudioState=ReturnType<typeof useStudio>
