import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, FileText, Layers, ListPlus, LockKeyhole, Pencil, Play, X } from 'lucide-react'
import type { Track, TrackDetails } from '../shared/audio'
import { artwork, detailsBody, type Draft } from './CoverPhoto'
import { DetailsForm } from './DetailsForm'
import { Versions } from './Versions'
import { ArtistFeedback } from './Feedback'
import { artistSong, type Playback } from './usePlayback'

import type { PrivateTrack as ResponseDetails } from '../shared/writing'
import { getPrivate, LatestTrack, Lyrics } from './WritingDialog'

function EditDetails({initial,onClose,onSaved,track}:{
  initial:ResponseDetails,onClose:()=>void,onSaved:(details:TrackDetails,coverId:string|null)=>void,track:Track
}) {
  const ref=useRef<HTMLDialogElement>(null)
  const [draft,setDraft]=useState<Draft>({...initial.details,lyrics:initial.lyrics,revision:initial.revision})
  const [latest,review]=useState<ResponseDetails>()
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{
    const modal=ref.current!
    modal.showModal()
    modal.querySelector('input')?.focus()
    return ()=>modal.close()
  },[])
  async function save() {
    if (latest || saving) return
    setSaving(true)
    setError('')
    try {
      const body=detailsBody(draft)
      const headers=new Headers(body.headers)
      headers.set('X-Version-Id',track.versionId)
      const response=await fetch('/api/artist/tracks/'+track.id,{
        method:'PATCH',...body,headers,signal:AbortSignal.timeout(60000),
      })
      const result=await response.json()
      if (response.status===409) {
        review(await getPrivate<ResponseDetails>('tracks/'+track.id,undefined,track.versionId))
        setError('This track changed. Compare your edits with the latest version before saving again.')
        return
      }
      if (!response.ok) {
        setError(result.message??'Could not save these changes. Check your connection and try again.')
        return
      }
      onSaved(result.details,result.coverId)
    } catch {
      setError('Could not confirm your changes. Check your connection and try again.')
    } finally {setSaving(false)}
  }
  return <dialog className="import-dialog" ref={ref} aria-labelledby="edit-heading"
    onCancel={event=>{event.preventDefault();event.stopPropagation();if(!saving) onClose()}}>
    <div className="panel import-panel">
      <div className="import-top">
        <button className="icon" disabled={saving} aria-label="Back to track details" onClick={onClose}><ArrowLeft/></button>
        <span><LockKeyhole/> Private</span>
        <button className="icon" disabled={saving} aria-label="Close" onClick={onClose}><X/></button>
      </div>
      <h2 id="edit-heading">Edit details</h2>
      {track.defaultOrdinal!==track.ordinal && <p className="source-name">Editing lyrics and cover for {track.versionName}. Title and description apply to the track.</p>}
      <DetailsForm value={draft} onChange={setDraft} nextTitle={initial.nextTitle}
        saved={track.coverId?artwork(track):undefined}
        editing saving={saving} blocked={!!latest} onSave={save} cancel={onClose}/>
      {error && <p role="alert">{error}</p>}
      {latest && <LatestTrack value={latest} accept={()=>{
        setDraft({...draft,revision:latest.revision})
        review(undefined)
        setError('Review your changes before replacing the saved details.')
      }}/>}
    </div>
  </dialog>
}

export type UpdateTrack=(versions:Track[],notice?:string,destination?:'library')=>void

export function PrivateDetails({track,updated,play,player,close,hideFeedback=false}:{
  player:Playback,close?:()=>void,hideFeedback?:boolean
  track:Track,updated:UpdateTrack,play?:()=>void
}) {
  const [data,setData]=useState<ResponseDetails>()
  const [versions,showVersions]=useState(false)
  const [lyrics,showLyrics]=useState(false)
  const [feedback,showFeedback]=useState(false)
  const [added,setAdded]=useState(0)
  useEffect(()=>{
    if (!added) return
    const timer=setTimeout(()=>setAdded(0),2000)
    return ()=>clearTimeout(timer)
  },[added])
  const [editing,setEditing]=useState(false)
  const [failed,setFailed]=useState(false)
  const [revision,retry]=useState(0)
  useEffect(()=>{
    const request=new AbortController()
    async function load() {
      setFailed(false)
      try {
        const result=await fetch('/api/artist/tracks/'+track.id,{
          cache:'no-store',headers:{'X-Version-Id':track.versionId},signal:AbortSignal.any([request.signal,AbortSignal.timeout(10000)]),
        })
        if (!result.ok) throw Error()
        const payload:ResponseDetails=await result.json()
        if (!request.signal.aborted) setData(payload)
      } catch {if (!request.signal.aborted) setFailed(true)}
    }
    void load()
    return ()=>request.abort()
  },[track.id,track.versionId,track.title,revision])

  return <div className="private-details">
    <div className="details-heading">
      <h3>Track details</h3>
      {data && <button className="neutral" onClick={()=>setEditing(true)}><Pencil/>Edit details</button>}
    </div>
    <div className="original">
      <span><Check/> Original · {track.originalName}</span>
      <div className="detail-links">
        <button className="version-link" onClick={()=>showLyrics(true)}><FileText/>Lyrics</button>
        <button className="version-link" onClick={()=>showVersions(true)}><Layers/>Versions</button>
        {!hideFeedback && <button className="version-link" onClick={()=>showFeedback(true)}>View feedback</button>}
      </div>
    </div>
    {lyrics && <Lyrics track={track} back="Back to track details" close={()=>showLyrics(false)}
      saved={()=>retry(n=>n+1)}/>}
    {feedback && <ArtistFeedback track={track} player={player} close={()=>showFeedback(false)}
      play={()=>{showFeedback(false);close?.()}}/>}
    {versions && <Versions track={track} updated={updated} pause={player.pause} close={()=>showVersions(false)}
      play={item=>{showVersions(false);close?.();player.open(artistSong(item))}}/>}
    {failed && <div className="details-retry" role="alert">Couldn’t load track details.
      <button onClick={()=>retry(n=>n+1)}>Try again</button>
    </div>}
    {data && <>
      {editing && <EditDetails initial={data} track={track} onClose={()=>setEditing(false)} onSaved={(details,coverId)=>{
        setData(undefined)
        retry(n=>n+1)
        setEditing(false)
        updated([{...track,title:details.title,coverId}],'Saved changes to “'+details.title+'”.')
      }}/>}
    </>}
    <div className="import-actions">
      <button className="neutral" onClick={()=>{player.add(artistSong(track));setAdded(n=>n+1)}}><ListPlus/>Add to queue</button>
      {added>0 && <small role="status">Added to queue{added>1?' × '+added:''}</small>}
      {play && <button className="solid" onClick={play}><Play/>Play</button>}
    </div>
  </div>
}
