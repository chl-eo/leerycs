import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpFromLine, Check, Download, Pause, Play, FileAudio2, FolderOpen, LockKeyhole, RotateCcw, X } from 'lucide-react'
import { displaySize, displayTime, fileFormat, invalidFile, type Track } from '../shared/audio'
import { DetailsForm } from './DetailsForm'
import { detailsBody, type Draft } from './CoverPhoto'
import { Recorder } from './Recorder'
import './import.css'

type Stage='idle'|'uploading'|'checking'|'ready'|'saving'|'failed'|'canceled'
type Result={ready?:boolean,track?:Track,message?:string,nextTitle?:string}

function transmit(url:string,file:File,signal:AbortSignal,onProgress:(bytes:number)=>void) {
  return new Promise<Result>((resolve,reject)=>{
    const xhr=new XMLHttpRequest()
    xhr.open('POST',url)
    xhr.setRequestHeader('X-Audio-Name',encodeURIComponent(file.name))
    xhr.setRequestHeader('X-Audio-Size',String(file.size))
    xhr.setRequestHeader('Content-Type',file.type||'application/octet-stream')
    xhr.responseType='json'
    xhr.timeout=300000
    xhr.upload.onprogress=event=>onProgress(event.loaded)
    xhr.upload.onload=()=>onProgress(file.size)
    xhr.onload=()=>{
      if (xhr.status===200 && xhr.response) resolve(xhr.response)
      else reject(Error(xhr.response?.message??'The transfer was interrupted. Check your connection and retry.'))
    }
    xhr.onerror=xhr.ontimeout=()=>reject(Error('The transfer was interrupted. Keep the computer awake and retry.'))
    xhr.onabort=()=>reject(signal.reason)
    signal.addEventListener('abort',()=>xhr.abort(),{once:true})
    xhr.send(file)
  })
}

// A lost confirmation may outlive the open dialog. Retain only a request ID
// and file identity for the current tab until the computer confirms the save.
function importId(file:File,owner:string) {
  const key='leerycs.upload.'+owner
  const fingerprint=JSON.stringify([file.name,file.size,file.lastModified])
  const stored=sessionStorage.getItem(key)
  const last=stored?JSON.parse(stored):null
  const id=last?.fingerprint===fingerprint?last.id:crypto.randomUUID()
  sessionStorage.setItem(key,JSON.stringify({id,fingerprint}))
  return {id,key}
}

export function AudioImport({record,owner,complete,close,back,onPreview,target}:{
  target?:{id:string,title:string}
  onPreview:()=>void
  record:boolean,owner:string,complete:(track:Track)=>void,close:()=>void,back:()=>void
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const picker=useRef<HTMLInputElement>(null)
  const audio=useRef<HTMLAudioElement>(null)
  const transfer=useRef<AbortController|null>(null)
  const [captured,setCaptured]=useState(false)
  const [previewing,setPreviewing]=useState(false)
  const [position,setPosition]=useState(0)
  const [discard,confirmDiscard]=useState(false)
  const finishing=useRef(false)
  const [file,setFile]=useState<File>()
  const [src,setSrc]=useState('')
  const [seconds,duration]=useState(0)
  const [previewError,setPreviewError]=useState(false)
  const [message,report]=useState('')
  const [stage,setStage]=useState<Stage>('idle')
  const [sent,setSent]=useState(0)
  const [details,setDetails]=useState<Draft>({title:'',description:''})
  const [nextTitle,setNextTitle]=useState('Untitled 1')
  const [editing,setEditing]=useState(false)
  const active=stage==='uploading'||stage==='checking'||stage==='ready'||stage==='saving'
  const saving=stage==='saving'
  const retry=stage==='failed'||stage==='canceled'
  const invalid=file && invalidFile(file.name,file.size,file.type)

  useEffect(()=>{
    const modal=dialog.current!
    modal.showModal()
    return ()=>{transfer.current?.abort();modal.close()}
  },[])
  useEffect(()=>{
    if (!file || invalid) {setSrc('');return}
    const url=URL.createObjectURL(file)
    setSrc(url)
    return ()=>URL.revokeObjectURL(url)
  },[file,invalid])

  function choose(next?:File,take=false) {
    if (!next) return
    setCaptured(take)
    setPreviewing(false)
    confirmDiscard(false)
    setDetails({title:'',description:''})
    setEditing(false)
    setStage('idle')
    setPosition(0)
    duration(0)
    setPreviewError(false)
    report('')
    setFile(next)
  }

  function cancel() {
    if (saving) return
    setDetails({title:'',description:''})
    setEditing(false)
    // A canceled stage never entered the library. Give its replacement a
    // different ID so a delayed DELETE cannot interrupt a new transfer.
    const request=transfer.current
    request?.abort()
    transfer.current=null
    sessionStorage.removeItem('leerycs.upload.'+owner)
    setStage('canceled')
    report('')
  }
  function askDiscard() {
    audio.current?.pause()
    confirmDiscard(true)
  }
  function dismiss() {
    if (saving) return
    if (discard) {setPosition(0);confirmDiscard(false)}
    else if (editing) setEditing(false)
    else if (active) cancel()
    else if (captured) askDiscard()
    else close()
  }

  async function send() {
    if (!file || invalid || finishing.current || (transfer.current && stage!=='ready')) return
    audio.current?.pause()
    setPreviewing(false)
    setPosition(0)
    const controller=transfer.current??new AbortController()
    transfer.current=controller
    const {signal}=controller
    report('')
    try {
      const {id,key}=importId(file,owner)
      const url='/api/artist/'+(target?'tracks/'+target.id+'/':'')+'uploads/'+id
      let track:Track|undefined
      if (stage!=='ready') {
        setStage('uploading')
        setSent(0)
        const discard=()=>{void fetch(url,{method:'DELETE',keepalive:true}).catch(()=>{})}
        signal.addEventListener('abort',discard,{once:true})
        const result=await transmit(url,file,signal,bytes=>{
          if (signal.aborted) return
          setSent(bytes)
          if (bytes>=file.size) setStage('checking')
        })
        signal.throwIfAborted()
        if (result.ready && !(captured && target)) {
          setNextTitle(result.nextTitle??'Untitled 1')
          setStage('ready')
          if (captured) setEditing(true)
          return
        }
        track=result.track
      }
      if (!track && (stage==='ready' || (captured && target))) {
        finishing.current=true
        setStage('saving')
        const response=await fetch(url+'/finish',{
          method:'POST',...(target?{}:detailsBody(details)),
          signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),
        })
        const saved:Result=await response.json()
        if (response.status===400 || response.status===422) {
          setStage('ready')
          report(saved.message??'Check your track details.')
          return
        }
        if (!response.ok) throw Error(saved.message??'The computer could not finish saving. Retry the upload.')
        track=saved.track
      }
      if (!track) throw Error('No confirmation received. Retry to check the saved recording.')
      signal.throwIfAborted()
      sessionStorage.removeItem(key)
      transfer.current=null
      complete(track)
    } catch (error) {
      if (signal.aborted) return
      transfer.current=null
      setEditing(false)
      setStage('failed')
      report(error instanceof Error && error.name==='Error'?error.message:'Could not confirm the save. Retry to check this recording.')
    } finally {finishing.current=false}
  }

  return <dialog className="import-dialog" ref={dialog} aria-labelledby="import-title"
    onCancel={event=>{event.preventDefault();event.stopPropagation();dismiss()}}
    onClick={event=>{if(event.target===dialog.current && !active) dismiss()}}>
    <div className="panel import-panel">
      <div className="import-top">
        <button className="icon" aria-label={editing?'Back to upload':target?'Back to Add a version':'Back to Add music'}
          disabled={saving || (active && !editing)} onClick={editing||discard?dismiss:captured?askDiscard:back}><ArrowLeft/></button>
        <span><LockKeyhole/> Private</span>
        <button className="icon" aria-label="Close" disabled={saving} onClick={dismiss}><X/></button>
      </div>
      {discard?<div>
        <h2 id="import-title">Discard this recording?</h2>
        <p>The unsaved preview will be removed from this tab.</p>
        <div className="import-actions">
          <button className="neutral" onClick={dismiss}>Keep recording</button>
          <button className="neutral discard" onClick={()=>{confirmDiscard(false);setCaptured(false);setFile(undefined);setStage('idle')}}>Discard recording</button>
        </div>
      </div>:editing?<div>
        <h2 id="import-title">Track details</h2>
        <p className="source-name">{file?.name} · Version 1</p>
        <DetailsForm value={details} onChange={setDetails} nextTitle={nextTitle} saving={saving}
          cancel={cancel} onSave={send}/>
        {message && <p role="alert">{message}</p>}
      </div>:<>
      <h2 id="import-title">{captured?'Preview recording':record?'Open a recording':'Import audio'}</h2>
      {target && <p className="source-name">{target.title} · New private version</p>}
      {!captured && (!record || file) && <>
        <p>{record?'Record a new idea or open an existing recording from Files.':'Choose a track or voice recording to preview before importing.'}</p>
        <p className="limits">MP3 or M4A up to 25 MB · WAV up to 100 MB</p>
      </>}
      <input type="file" ref={picker} hidden accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/x-wav"
        aria-label="Audio file" onChange={e=>{choose(e.target.files?.[0]);e.target.value=''}}/>
      {!file && record && <Recorder pause={onPreview} openFiles={()=>picker.current?.click()} ready={take=>choose(take,true)}/>}
      {!file && !record && <button className="pick-file" onClick={()=>picker.current?.click()}>
        <FolderOpen/> {record?'Open recording from Files':'Choose from Files'}
      </button>}
      {file && <>
        <div className="audio-card">
          <div className="audio-info">
            <span className="file-glyph"><FileAudio2/></span>
            <div><strong>{file.name}</strong>
              <small>{[fileFormat(file.name)?.toUpperCase(),invalid?file.size.toLocaleString('en')+' bytes':displaySize(file.size),
                seconds>0?displayTime(seconds):''].filter(Boolean).join(' · ')}</small>
            </div>
          </div>
          {!active && !invalid && src && !previewError &&
            <audio controls={!captured} ref={audio} preload="metadata" aria-label="Local preview" src={src}
              onTimeUpdate={e=>{if(captured) setPosition(e.currentTarget.currentTime)}}
              onPlay={()=>{onPreview();setPreviewing(true)}} onPause={()=>setPreviewing(false)}
              onLoadedMetadata={e=>{if(Number.isFinite(e.currentTarget.duration)) duration(e.currentTarget.duration)}}
              onError={()=>setPreviewError(true)}/>}
          {captured && !active && src && !previewError && <div className="timeline">
            <span>{displayTime(position)}</span>
            <input type="range" aria-label="Seek recording preview" min={0} max={seconds} step="any" value={position}
              disabled={!seconds} aria-valuetext={displayTime(position)+' of '+displayTime(seconds)}
              style={{backgroundSize:(seconds?position/seconds*100:0)+'% 5px,100% 5px'}}
              onChange={event=>{
                if (audio.current) audio.current.currentTime=event.currentTarget.valueAsNumber
                setPosition(event.currentTarget.valueAsNumber)
              }}/>
            <span>{displayTime(seconds)}</span>
          </div>}
          {captured && !active && src && <div className="take-actions">
            <a className="neutral" href={src} download={file.name}><Download/>Save to Files</a>
            {!previewError && <button className="neutral" onClick={()=>{
              if (previewing) audio.current?.pause()
              else void audio.current?.play().catch(()=>setPreviewError(true))
            }}>{previewing?<><Pause/>Pause</>:<><Play/>Play</>}</button>}
          </div>}
          {active && <>
            <progress value={sent} max={file.size} aria-label="Upload progress"/>
            <div className="transfer-copy" role="status">
              {saving?'Saving privately…':stage==='ready'?'Audio checked. Ready to save privately.':stage==='checking'?'Checking audio on the computer…':
                `Uploading · ${Math.floor(sent/file.size*100)}%`}
            </div>
          </>}
        </div>
        {stage==='ready' && <p className="preview-hint">{target?'Only audio will be added. Your default will stay the same.':'Next, name your track and add a description or cover photo.'}</p>}
        {invalid || message?<p role="alert">{invalid || message}</p>:
          stage==='canceled'?<p role="status">Upload canceled. Your file is still selected.</p>:
          !active && <p className="preview-hint">{previewError?'This device couldn’t preview the file. The computer can still check it.':'Local preview only. Nothing has been uploaded yet.'}</p>}
        <div className="import-actions">
          {active?<>
            <button className="neutral" disabled={saving} onClick={cancel}>Cancel upload</button>
            {stage==='ready' && <button className="solid" onClick={target?send:()=>setEditing(true)}><Check/>{target?'Save version':'Finish upload'}</button>}
          </>:<>
            {captured?<button className="neutral discard" onClick={askDiscard}>Discard</button>:
              <button className="neutral" onClick={()=>picker.current?.click()}><FolderOpen/>Choose another</button>}
            {!invalid && <button className="solid" onClick={send}>
              {retry?<><RotateCcw/>Retry upload</>:captured?<><Check/>{target?'Save version':'Save take'}</>:<><ArrowUpFromLine/>Import audio</>}
            </button>}
          </>}
        </div>
      </>}
      </>}
    </div>
  </dialog>
}
