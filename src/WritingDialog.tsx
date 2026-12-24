import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, LockKeyhole, X } from 'lucide-react'
import type { PrivateTrack } from '../shared/writing'
import type { Track } from '../shared/audio'
import './writing.css'

type Props={title:string,back:string,close:()=>void,busy?:boolean,children:ReactNode,onBack?:()=>void}

export function WritingDialog({title,back,close,busy,children,onBack=close}:Props) {
  const modal=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const element=modal.current!
    element.showModal()
    return ()=>element.close()
  },[])
  useEffect(()=>{
    const el=modal.current!
    el.scrollTop=0
    el.querySelector<HTMLElement>('[data-initial],h2')?.focus({preventScroll:true})
  },[title])
  return <dialog ref={modal} className="import-dialog writing-dialog" aria-label={title}
    onCancel={e=>{e.preventDefault();e.stopPropagation();if (!busy) onBack()}}>
    <div className="panel import-panel">
      <div className="import-top">
        <button className="icon" aria-label={back} disabled={busy} onClick={onBack}><ArrowLeft/></button>
        <span><LockKeyhole/>{['Edit visibility','Share a version','Manage track','View feedback'].includes(title)||title.startsWith('Delete ')?'Artist':'Private'}</span>
        <button className="icon" aria-label="Close" disabled={busy} onClick={close}><X/></button>
      </div>
      <h2 tabIndex={-1}>{title}</h2>
      {children}
    </div>
  </dialog>
}

export async function getPrivate<T>(path:string,signal?:AbortSignal,version?:string):Promise<T> {
  const timeout=AbortSignal.timeout(10000)
  const response=await fetch('/api/artist/'+path,{cache:'no-store',headers:version?{'X-Version-Id':version}:undefined,signal:signal?AbortSignal.any([signal,timeout]):timeout})
  if (!response.ok) throw Error()
  return response.json()
}

export function LatestTrack({value,accept}:{value:PrivateTrack,accept:()=>void}) {
  return <section className="review-latest">
    <h3>Latest saved track</h3>
    <strong>{value.details.title}</strong>
    <p className="verse">{value.details.description}</p>
    <p className="verse">{value.lyrics||'No lyrics available yet'}</p>
    <button className="neutral" onClick={accept}>Keep my edits for review</button>
  </section>
}

export function Lyrics({track,close,back,saved,inline=false,onEdit}:{inline?:boolean,track:Track,close:()=>void,back:string,saved?:()=>void,onEdit?:(dirty:boolean)=>void}) {
  const [data,setData]=useState<PrivateTrack>()
  const [text,write]=useState('')
  const [latest,review]=useState<PrivateTrack>()
  const [error,report]=useState('')
  const [busy,setBusy]=useState(false)
  const [revision,retry]=useState(0)
  const path='tracks/'+track.id
  const section=useRef<HTMLElement>(null)
  const body=useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(()=>{
    const field=body.current
    if (!inline || !field) return
    const fit=()=>{
      const scroll=field.scrollTop
      field.style.height='auto'
      field.style.height=field.scrollHeight+field.offsetHeight-field.clientHeight+'px'
      field.scrollTop=scroll
    }
    fit()
    window.addEventListener('resize',fit)
    return ()=>window.removeEventListener('resize',fit)
  },[inline,data,text])
  useEffect(()=>{
    if (data && inline) section.current?.scrollIntoView({block:'nearest'})
  },[data,inline])
  useEffect(()=>{
    const request=new AbortController()
    report('')
    void getPrivate<PrivateTrack>(path,request.signal,track.versionId).then(result=>{
      if (!request.signal.aborted) {setData(result);write(result.lyrics)}
    }).catch(()=>{if (!request.signal.aborted) report('Couldn’t load the lyrics.')})
    return ()=>request.abort()
  },[path,revision,track.versionId])
  async function save() {
    if (!data || busy || latest) return
    setBusy(true)
    report('')
    try {
      const response=await fetch('/api/artist/'+path,{method:'PATCH',headers:{'Content-Type':'application/json','X-Version-Id':track.versionId},
        body:JSON.stringify({lyrics:text,revision:data.revision}),signal:AbortSignal.timeout(12000)})
      if (response.status===409) {
        review(await getPrivate<PrivateTrack>(path,undefined,track.versionId))
        report('This track changed. Compare the saved lyrics below with your edits before saving again.')
        return
      }
      if (!response.ok) throw Error()
      window.dispatchEvent(new Event('lyrics-saved'))
      saved?.()
      close()
    } catch {report('Couldn’t save the lyrics. Your edits are still here. Try again.')}
    finally {setBusy(false)}
  }
  const content=<>
    <p className="source-name">{track.title} · {track.versionName}</p>
    {data && <div className="details-form">
      <label htmlFor="lyrics-body">Track lyrics</label>
      <textarea id="lyrics-body" ref={body} className="writing-body" rows={inline?1:10} value={text} disabled={busy}
        onChange={e=>{write(e.target.value);onEdit?.(e.target.value!==data.lyrics)}} placeholder="No lyrics available yet"/>
    </div>}
    {error && <p role="alert">{error}</p>}
    {latest && <LatestTrack value={latest} accept={()=>{setData(latest);review(undefined);report('Review your lyrics, then save to replace the latest text.')}}/>}
    <div className="import-actions">
      <button className="neutral" disabled={busy} onClick={close}>Cancel</button>
      {data?<button className="solid" disabled={busy||!!latest} onClick={save}><Check/>Save lyrics</button>:
        error && <button className="neutral" onClick={()=>retry(n=>n+1)}>Try again</button>}
    </div>
  </>
  return inline?<section ref={section} className="inline-lyrics panel" aria-label="Lyrics"><h2>Lyrics</h2>{content}</section>:
    <WritingDialog title="Lyrics" close={close} back={back} busy={busy}>{content}</WritingDialog>
}
