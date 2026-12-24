import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, ExternalLink, Link2, Music2, Pencil, NotebookPen, Plus, Star } from 'lucide-react'
import type { Track } from '../shared/audio'
import { referenceURL, type Note, type NoteRow, type LyricChoice } from '../shared/writing'
import { artwork } from './CoverPhoto'
import { getPrivate, WritingDialog } from './WritingDialog'

export type ToggleFavorite=(kind:'tracks'|'notes',id:string,starred:boolean)=>Promise<void>

export function StarButton({item,kind,toggle}:{item:{id:string,title:string,starred?:number},kind:'tracks'|'notes',toggle:ToggleFavorite}) {
  const [busy,setBusy]=useState(false)
  return <button className="icon favorite" aria-label={'Favorite '+(kind==='notes'?'note ':'track ')+item.title}
    aria-pressed={!!item.starred} title={item.starred?'Remove from Favorites':'Add to Favorites'} disabled={busy}
    onClick={async()=>{
      setBusy(true)
      try {await toggle(kind,item.id,!item.starred)} finally {setBusy(false)}
    }}><Star/></button>
}

type ListProps={notes:NoteRow[],open:(id:string)=>void,toggle:ToggleFavorite}

export function NoteRows({notes,open,toggle}:ListProps) {
  return <section className="recordings note-rows" aria-label="Private notes">
    {notes.map(note=><article key={note.id}>
      <button className="note-summary" onClick={()=>open(note.id)}>
        <span className="note-symbol"><NotebookPen/></span>
        <span className="note-text"><strong>{note.title}</strong><small>{note.excerpt.trim()||'Empty draft'}</small></span>
      </button>
      <StarButton item={note} kind="notes" toggle={toggle}/>
      <button className="icon" aria-label={'Open note '+note.title} onClick={()=>open(note.id)}><ChevronRight/></button>
    </article>)}
  </section>
}

export function Notebook({notes,open,toggle}:ListProps) {
  return <>
    <div className="notebook-tools">
      <span>{notes.length===1?'1 private note':notes.length+' private notes'}</span>
      <button className="solid" onClick={()=>open('new')}><Plus/>New note</button>
    </div>
    {notes.length?<NoteRows notes={notes} open={open} toggle={toggle}/>:<section className="empty">
      <NotebookPen/><h2>A place for the first line.</h2>
      <p>Write a verse or save an idea for later.</p>
    </section>}
  </>
}

type Props={offline?:{note?:Note,linked?:string,save:(draft:Note)=>Promise<Note>},id:string,nextTitle:string,tracks:Track[],close:()=>void,complete:(note:Note,track?:Track)=>void}
type Comparison={track:Track,data:{title:string,revision:number,versions:LyricChoice[]}}

export function NoteEditor({offline,id,nextTitle,tracks,close,complete}:Props) {
  const [draft,setDraft]=useState<Note|undefined>(()=>id==='new'?
    {id:crypto.randomUUID(),title:'',body:'',reference:'',revision:0,trackId:null,starred:0}:offline?.note)
  const [latest,setLatest]=useState<Note>()
  const [error,report]=useState('')
  const [busy,setBusy]=useState(false)
  const [revision,retry]=useState(0)
  const [choosing,choose]=useState(false)
  const [comparison,compare]=useState<Comparison>()
  const [selected,select]=useState<string[]>([])
  const [stale,setStale]=useState(false)
  const pending=useRef(false)
  useEffect(()=>{
    if (offline || id==='new') return
    const request=new AbortController()
    report('')
    void getPrivate<{note:Note}>('notes/'+id,request.signal).then(({note})=>{
      if (!request.signal.aborted) setDraft(note)
    }).catch(()=>{if(!request.signal.aborted) report('Couldn’t open this note. Try again.')})
    return ()=>request.abort()
  },[id,revision])
  const url=referenceURL(draft?.reference??'')
  const invalid=!!draft?.reference.trim() && !url
  const linked=tracks.find(t=>t.id===draft?.trackId)
  const screen=comparison?'Review lyrics':choosing?'Choose a track':id==='new'?'New note':'Edit note'

  function back() {
    if (comparison) {compare(undefined);choose(true)}
    else if (choosing) choose(false)
    else {close();return}
    report('')
  }
  async function review(track:Track) {
    if (!draft) return
    setBusy(true)
    report('')
    try {
      const data=await getPrivate<Comparison['data']>('notes/'+draft.id+'/choices/'+track.id)
      const linked=data.versions.filter(v=>v.linked)
      select((linked.length?linked:data.versions.filter(v=>v.isDefault)).map(v=>v.id))
      compare({track,data})
      setStale(false)
      choose(false)
    } catch {report('Couldn’t load the current lyrics. Your draft is still here. Try again.')}
    finally {setBusy(false)}
  }

  async function save() {
    if (!draft || invalid || pending.current || latest || busy || (comparison && stale)) return
    pending.current=true
    setBusy(true)
    report('')
    const path='notes/'+draft.id
    try {
      if (offline) {
        try {complete(await offline.save(draft))}
        catch(error) {report(error instanceof Error && error.message.startsWith('Notes must')?error.message:'Couldn’t save on this device. Check storage and reopen the note before retrying.')}
        return
      }
      const {title,body,reference,revision}=draft
      const apply=comparison?{id:comparison.track.id,revision:comparison.data.revision,versions:selected}:undefined
      const response=await fetch('/api/artist/'+path,{
        method:'PUT',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(12000),
        body:JSON.stringify({title,body,reference,revision,apply}),
      })
      const result=await response.json()
      if (response.status===409) {
        if (result.conflict==='track') {
          setStale(true)
          report('This track changed. Review its current lyrics before applying your draft.')
        } else {
          compare(undefined)
          setLatest((await getPrivate<{note:Note}>(path)).note)
          report('This note changed elsewhere. Review the saved copy before replacing it.')
        }
        return
      }
      if (!response.ok) {report(result.message??'Couldn’t save. Try again.');return}
      complete(result.note,comparison?.track)
    } catch {report('Couldn’t confirm the save. Your draft is still here. Try again.')}
    finally {setBusy(false);pending.current=false}
  }

  return <WritingDialog title={screen} busy={busy} close={close} onBack={back}
    back={comparison?'Choose another track':choosing?'Back to note':'Back to notes'}>
    {draft && (comparison?<div className="comparison">
      <p className="source-name"><Music2/>{comparison.data.title}</p>
      <div className="version-choices">
        <div className="choice-title"><strong>Apply to versions</strong>
          <button type="button" onClick={()=>select(selected.length===comparison.data.versions.length?[]:comparison.data.versions.map(v=>v.id))} disabled={busy}>{selected.length===comparison.data.versions.length?'Clear all':'Select all'}</button>
        </div>
        {comparison.data.versions.map(v=><label key={v.id}>
          <input type="checkbox" checked={selected.includes(v.id)} disabled={busy}
            onChange={e=>select(e.target.checked?[...selected,v.id]:selected.filter(id=>id!==v.id))}/>
          {v.name}{!!v.isDefault && <small>Default</small>}
        </label>)}
      </div>
      <div className="review-grid">
        <section className="review-current"><h3>Current lyrics</h3>
          <div className="review-versions">{comparison.data.versions.filter(v=>selected.includes(v.id)).map(v=><div className="version-card" key={v.id}>
          <strong>{v.name}</strong><div className="verse">{v.lyrics||'No lyrics available yet'}</div></div>)}
          {!selected.length && <p>Choose at least one version.</p>}</div>
        </section>
        <section className="review-draft"><div className="draft-heading"><h3>Your draft</h3>
          <button disabled={busy} onClick={()=>{compare(undefined);report('')}}><Pencil/>Edit draft</button></div><div className="verse">{draft.body||'Empty draft'}</div></section>
      </div>
      <p className="preview-hint">Applying saves this note and {draft.body?'replaces':'clears'} lyrics on checked versions only. Other versions stay unchanged.</p>
      <div className="import-actions">
        <button className="neutral" disabled={busy} onClick={back}>Choose another track</button>
        {stale?<button className="neutral" disabled={busy} onClick={()=>review(comparison.track)}>Review latest lyrics</button>:
          <button className="solid" disabled={busy||!selected.length} onClick={save}><Check/>Apply lyrics</button>}
      </div>
    </div>:choosing?<>
      <p className="preview-hint">{tracks.length?'Choose the song whose lyrics you want to update.':'Save this note first, then import a track to link it.'}</p>
      {tracks.map(track=><button key={track.id} className="result-row" disabled={busy} onClick={()=>review(track)}>
        <img src={artwork(track)} alt=""/><span>{track.title}</span><ChevronRight/>
      </button>)}
    </>:<>
      <form className="details-form" onSubmit={e=>{e.preventDefault();void save()}}>
        <label htmlFor="note-title">Note title</label>
        <input id="note-title" placeholder={nextTitle} value={draft.title} disabled={busy}
          onChange={e=>setDraft({...draft,title:e.target.value})}/>
        <label htmlFor="note-reference">Reference URL <span>Optional</span></label>
        <input id="note-reference" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
          placeholder="https://" value={draft.reference} disabled={busy} aria-invalid={invalid}
          onChange={e=>setDraft({...draft,reference:e.target.value})}/>
        {invalid?<p role="alert">Enter a complete HTTPS address without a username or password.</p>:
          url && <a className="reference" href={url.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            <ExternalLink/>Open {url.host}</a>}
        <label htmlFor="note-body">Draft</label>
        <textarea id="note-body" rows={9} className="writing-body" placeholder="Write your lyrics or ideas…"
          value={draft.body} disabled={busy} onChange={e=>setDraft({...draft,body:e.target.value})}/>
        {offline && <small>{offline.linked?'Linked to '+offline.linked+'. ':''}Save on this device to sync at home. Track lyrics stay unchanged.</small>}
        {linked && <small>Linked to {linked.title}. Save note keeps the song’s lyrics unchanged.</small>}
        <div className="import-actions">
          {!offline && <button className="neutral" type="button" disabled={busy||invalid||!!latest} onClick={()=>{report('');choose(true)}}><Link2/>Link track</button>}
          {linked && <button type="button" disabled={busy||invalid||!!latest} onClick={()=>review(linked)}>Apply again</button>}
          <button className="solid" disabled={busy||invalid||!!latest} type="submit"><Check/>Save note</button>
        </div>
      </form>
    </>)}
    {error && <p role="alert">{error}</p>}
    {!draft && error && <button onClick={()=>retry(n=>n+1)}>Try again</button>}
    {latest && draft && <section className="review-latest">
      <h3>Latest saved note</h3>
      <strong>{latest.title}</strong><p className="verse">{latest.body}</p><p>{latest.reference}</p>
      <div className="import-actions">
        <button className="neutral" onClick={()=>{setDraft(latest);setLatest(undefined);report('')}}>Use saved copy</button>
        <button className="neutral" onClick={()=>{
          setDraft({...draft,revision:latest.revision,trackId:latest.trackId})
          setLatest(undefined)
          report('Review your draft, then save to replace the latest note.')
        }}>Keep my draft for review</button>
      </div>
    </section>}
  </WritingDialog>
}
