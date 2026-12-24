import { useEffect, useRef, type Dispatch, type SetStateAction, useState } from 'react'
import { Check,LockKeyhole } from 'lucide-react'
import { CoverPhoto,type Draft } from './CoverPhoto'
import './details.css'

export function DetailsForm({value,onChange,nextTitle,saving,onSave,cancel,editing=false,saved,blocked=false}:{
  value:Draft, onChange:Dispatch<SetStateAction<Draft>>, nextTitle:string, saved?:string,
  saving:boolean, onSave:()=>void, cancel:()=>void, editing?:boolean, blocked?:boolean
}) {
  const title=useRef<HTMLInputElement>(null)
  const [checking,setChecking]=useState(false)
  useEffect(()=>{title.current?.focus()},[])
  return <form className="details-form" onSubmit={event=>{event.preventDefault(); if(!saving && !checking) onSave()}}>
    <label htmlFor="track-title">Track title</label>
    <input id="track-title" ref={title} value={value.title} placeholder={nextTitle}
      autoComplete="off" disabled={saving} aria-describedby="title-hint"
      onChange={event=>onChange({...value,title:event.target.value})}/>
    <small id="title-hint">Leave blank to use the next available Untitled number.</small>
    <label htmlFor="track-description">Description <span>Optional</span></label>
    <textarea id="track-description" rows={5} value={value.description} disabled={saving}
      placeholder="What would you like to remember about this take?"
      aria-describedby="description-hint"
      onChange={event=>onChange({...value,description:event.target.value})}/>
    <small id="description-hint"><LockKeyhole/>Only you can read this description.</small>
    <label htmlFor="track-lyrics">Lyrics <span>Optional</span></label>
    <textarea id="track-lyrics" rows={5} value={value.lyrics??''} disabled={saving}
      placeholder="No lyrics available yet" onChange={event=>onChange({...value,lyrics:event.target.value})}/>
    <CoverPhoto saved={saved} cover={value.cover} change={cover=>onChange(previous=>({...previous,cover}))}
      saving={saving} checking={checking} setChecking={setChecking}/>
    <div className="import-actions">
      <button className="neutral" type="button" disabled={saving} onClick={cancel}>Cancel</button>
      <button className="solid" disabled={saving||checking||blocked} type="submit"><Check/>{saving?'Saving…':editing?'Save changes':'Save track'}</button>
    </div>
  </form>
}
