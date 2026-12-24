import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpFromLine, Check, ChevronRight, Mic, Pencil, Play, Plus, X } from 'lucide-react'
import { displaySize, displayTime, type Track } from '../shared/audio'
import { AudioImport } from './AudioImport'
import { artwork } from './CoverPhoto'
import type { UpdateTrack } from './TrackDetails'
import { AccessLabel, Visibility, Manage } from './ShareVersion'
import './versions.css'

type History={versions:Track[],nextOrdinal:number}
type Screen='list'|'add'|'import'|'record'

export function Versions({track,updated,pause,close,play}:{
  track:Track,updated:UpdateTrack,pause:()=>void,close:()=>void,play:(item:Track)=>void
}) {
  const modal=useRef<HTMLDialogElement>(null)
  const [data,setData]=useState<History>()
  const [screen,setScreen]=useState<Screen>('list')
  const [editing,setEditing]=useState('')
  const [name,setName]=useState('')
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [visibility,editVisibility]=useState<Track>()
  const [manage,showManage]=useState(false)
  const [notice,setNotice]=useState('')
  const [revision,reload]=useState(0)
  const url='/api/artist/tracks/'+track.id+'/versions'
  const adding=screen!=='list'
  const main=data?.versions.find(item=>item.ordinal===item.defaultOrdinal)

  useEffect(()=>{
    const el=modal.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    const request=new AbortController()
    setError('')
    async function load() {
      try {
        const result=await fetch(url,{cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(10000)])})
        if (!result.ok) throw Error()
        const list:History=await result.json()
        if (!request.signal.aborted) setData(list)
      } catch {if (!request.signal.aborted) setError('Couldn’t load versions. Check your connection.')}
    }
    void load()
    return ()=>request.abort()
  },[url,revision])

  async function change(item:Track,action:{name:string}|{makeDefault:true}|{visibility:Track['visibility']}) {
    if (saving) return
    setSaving(true)
    setNotice('')
    setError('')
    try {
      const response=await fetch(url+'/'+item.versionId,{
        method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(action),
        signal:AbortSignal.timeout(12000),
      })
      if (!response.ok) throw Error()
      const next:History=await response.json()
      setData(next)
      updated(next.versions)
      setEditing('')
      setNotice('visibility' in action?'Visibility saved.':'name' in action?'Version renamed.':item.versionName+' will play next time you open the track.')
    } catch {setError('Couldn’t confirm the change. Reload versions to check before retrying.')}
    finally {setSaving(false);editVisibility(undefined)}
  }
  function back() {
    if (saving) return
    if (editing) setEditing('')
    else if (adding) setScreen('list')
    else close()
  }

  return <dialog className="import-dialog versions-dialog" ref={modal} aria-labelledby="versions-heading"
    onCancel={event=>{event.preventDefault();event.stopPropagation();back()}}>
    <div className="panel import-panel">
      <div className="import-top">
        <button className="icon" disabled={saving} aria-label={adding||editing?'Back to versions':'Back to track details'} onClick={back}><ArrowLeft/></button>
        <button className="icon" disabled={saving} aria-label="Close versions" onClick={close}><X/></button>
      </div>
      <h2 id="versions-heading">{adding?'Add a version':'Versions'}</h2>
      <p className="source-name">{track.title}{adding?' · Version '+data?.nextOrdinal+' · Private':''}</p>
      {adding?<div>
        <button className="choice" onClick={()=>setScreen('import')}><ArrowUpFromLine/>Import audio<ChevronRight/></button>
        <button className="choice" onClick={()=>setScreen('record')}><Mic/>Record audio<ChevronRight/></button>
        <p className="preview-hint">Choose a file or record a new version. Only audio is added. Your default stays the same.</p>
        <div className="import-actions"><button className="neutral" onClick={back}>Cancel</button></div>
      </div>:<>
        {error && <div role="alert" className="details-retry">{error}
          <button onClick={()=>{setEditing('');reload(n=>n+1)}}>Reload</button>
        </div>}
        {notice && <p className="version-notice" role="status"><Check/>{notice}</p>}
        {!data && !error && <p>Loading versions…</p>}
        {!!main?.shared && <p className="preview-hint">Changing the default ends the current share. Conversations stay with their version.</p>}
        {data?.versions.map(item=>{
          const selected=item.ordinal===item.defaultOrdinal
          const renaming=editing===item.versionId
          return <section className="version-item" key={item.versionId} aria-label={item.versionName}>
            <div className="version-info">
              <img className="artwork" src={artwork(item)} alt=""/>
              <div>
                <strong>{item.versionName}</strong>
                <small>{displayTime(item.seconds)} · {item.format.toUpperCase()} · {displaySize(item.bytes)}</small>
              </div>
              <button className="icon" disabled={saving||!!editing} onClick={()=>play(item)} aria-label={'Play '+item.versionName}>
                <Play/>
              </button>
            </div>
            {renaming?<form className="details-form" onSubmit={event=>{
              event.preventDefault()
              if (name.trim()) void change(item,{name:name.trim()})
            }}>
              <label htmlFor="version-name">Version name</label>
              <input autoFocus id="version-name" value={name} disabled={saving} maxLength={100} required onChange={e=>setName(e.target.value)}/>
              <div className="import-actions">
                <button type="button" className="neutral" disabled={saving} onClick={back}>Cancel</button>
                <button className="solid" disabled={!name.trim()||saving}>Save name</button>
              </div>
            </form>:<div className="version-actions">
              <AccessLabel item={item} disabled={saving||!!editing} edit={()=>editVisibility(item)}/>
              <button disabled={saving||!!editing} onClick={()=>{setNotice('');setName(item.versionName);setEditing(item.versionId)}}>
                <Pencil/>Rename
              </button>
              {selected?<strong><Check/>Default</strong>:
                <button disabled={saving||!!editing} onClick={()=>change(item,{makeDefault:true})}>Set as default</button>}
            </div>}
          </section>
        })}
        {data && !editing && <div className="import-actions">
          <button className="neutral" disabled={saving} onClick={()=>showManage(true)}>Manage track</button>
          <button className="solid" disabled={saving} onClick={()=>{setNotice('');setScreen('add')}}><Plus/>Add a version</button>
        </div>}
      </>}
    </div>
    {visibility && <Visibility item={visibility} close={()=>editVisibility(undefined)} busy={saving}
      save={value=>change(visibility,{visibility:value})}/>}
    {manage && data && <Manage items={data.versions} close={()=>showManage(false)} removed={(items,pending)=>{
      close()
      updated(items,(items.length?'Version deleted.':'Track deleted.')+(pending?' File cleanup will retry automatically.':''),'library')
    }}/>}
    {(screen==='import'||screen==='record') &&
      <AudioImport target={track} owner={'version.'+track.id} record={screen==='record'} onPreview={pause}
        back={()=>setScreen('add')} close={()=>setScreen('list')} complete={item=>{
          setScreen('list')
          setNotice(item.versionName+' saved privately.')
          setData(undefined)
          reload(n=>n+1)
        }}/>}
  </dialog>
}
