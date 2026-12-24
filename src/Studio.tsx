import {useEffect,useRef,useState} from 'react'
import {Check,Download,FolderOpen,Mic,NotebookPen,RefreshCw} from 'lucide-react'
import {invalidFile} from '../shared/audio'
import {editKey,writeDraft,type PendingEdit,type Trust,type Work} from './device'
import {compareDraft} from './studioSync'
import {WritingDialog} from './WritingDialog'
import {Recorder} from './Recorder'
import type {Playback} from './usePlayback'
import './studio.css'

import type {StudioState} from './useStudio'

type Props={state:StudioState,request?:Work,done?:()=>void,grant:Trust,player:Playback,online:boolean,refresh:()=>void}

function AudioPreview({file,pause}:{file:File,pause:()=>void}) {
  const [src,url]=useState('')
  useEffect(()=>{
    const value=URL.createObjectURL(file)
    url(value)
    return ()=>URL.revokeObjectURL(value)
  },[file])
  return src?<div className="studio-preview">
    <audio controls src={src} preload="metadata" onPlay={pause} aria-label="Recording preview"/>
    <a href={src} download={file.name}><Download/>Save to Files</a>
  </div>:null
}

export function Studio({grant,player,online,refresh,state,request,done}:Props) {
  const {list,work,edits,problems,reload}=state
  const [open,show]=useState(!!request)
  const [review,inspect]=useState<PendingEdit>()
  const [edit,select]=useState<Work|undefined>(request)
  const [record,recording]=useState(false)
  const [busy,wait]=useState(false)
  const [error,report]=useState('')
  const [notice,say]=useState('')
  const [confirm,discard]=useState<'leave'|'remove'>()
  const picker=useRef<HTMLInputElement>(null)
  const prior=work.find(i=>i.id===edit?.id)
  const diff=edit?.base && list?compareDraft(edit,list):undefined
  const conflict=!!diff?.conflict
  function back() {
    if (busy) return
    report('')
    if (confirm) discard(undefined)
    else if (edit && ((edit.file && !prior) || edit.title!==(prior?.title??edit.base?.title) ||
        edit.lyrics!==(prior?.lyrics??edit.base?.lyrics))) discard('leave')
    else if (done) done()
    else if (review) inspect(undefined)
    else if (edit || record) {select(undefined);recording(false)}
    else show(false)
  }
  function choose(file?:File) {
    if (!file) return
    const issue=invalidFile(file.name,file.size,file.type)
    if (issue) {report(issue);return}
    report('')
    recording(false)
    select({owner:grant.owner,id:crypto.randomUUID(),token:'',file,title:'',lyrics:''})
  }
  async function save(remove=false) {
    if (!edit || busy) return
    wait(true)
    report('')
    try {
      let title=edit.title.trim()
      if (!title) {
        const taken=new Set([...(list?.tracks??[]),...state.notes,...work].map(t=>t.title.trim().toLowerCase()))
        let n=1
        while (taken.has('untitled '+n)) n++
        title='Untitled '+n
      }
      // Preserve computer changes to fields that were untouched on the phone.
      if (conflict && diff && edit.base?.title===edit.title) title=diff.track.title
      const lyrics=conflict && diff && edit.base?.lyrics===edit.lyrics?diff.lyrics:edit.lyrics
      const base=conflict && diff?{versionId:diff.track.versionId,title:diff.track.title,lyrics:diff.lyrics}:edit.base
      await writeDraft(grant,{...edit,base,title,lyrics,token:crypto.randomUUID()},edit.token||undefined,remove)
      reload()
      done?.()
      select(undefined)
      discard(undefined)
      say(remove?'Removed this device draft.':online?'Saved on this device. Syncing…':'Saved on this device. Sign in at home to sync.')
      if (online) refresh()
    } catch {report('Couldn’t update this draft. Check free space or reopen Studio to review any newer edits.')}
    finally {wait(false)}
  }
  const count=work.length+edits.length
  const current=review?.kind==='draft'?list?.workspace?.notes.find(n=>n.id===review.id):undefined
  async function resolve(item:PendingEdit,remove:boolean) {
    wait(true)
    report('')
    try {
      if(remove) await state.store(item,item.token,true)
      else if(current && item.kind==='draft') await state.store({...item,...state.fields(item.id),
        note:{...item.note,revision:current.revision,trackId:current.trackId}},item.token)
      inspect(undefined)
      if(online) refresh()
    } catch {report('This change may have already synced. Reopen Studio to check.')}
    finally {wait(false)}
  }
  return <div className="studio-row">
    {!request && <><button className="neutral" onClick={()=>{reload();show(true);say('')}}><NotebookPen/>Offline Studio</button>
    <small>{state.failed?'Couldn’t read Studio':error&&!open?error:count?count+' pending':list?.workspace?'Studio ready offline':'Waiting for Studio sync'}</small></>}
    {open && <WritingDialog title={confirm==='leave'?'Discard unsaved changes?':confirm?'Remove device draft?':review?'Pending sync':edit?'Studio draft':record?'Record audio':'Offline Studio'}
      busy={busy} close={back} back={request?'Back to music':edit||record||review?'Back to Studio':'Back to library'}>
      <input type="file" hidden ref={picker} aria-label="Studio audio file" accept=".wav,.mp3,.m4a,audio/wav,audio/mpeg,audio/mp4"
        onChange={e=>{choose(e.target.files?.[0]);e.target.value=''}}/>
      {confirm==='leave'?<>
        <p>Any changes since your last save will be lost.</p>
        <div className="import-actions"><button className="neutral" onClick={back}>Keep editing</button>
          <button className="neutral danger" onClick={()=>{discard(undefined);select(undefined);done?.()}}>Discard changes</button></div>
      </>:confirm?<><p>This removes the local draft and any unsynced audio. Computer originals stay unchanged.</p>
        <div className="import-actions"><button className="neutral" onClick={back}>Cancel</button>
          <button className="neutral danger" onClick={()=>save(true)} disabled={busy}>Remove draft</button></div></>:
      review?<div className="studio-review">
        {review.kind==='draft'?<>
          <h3>On this device</h3>
          <strong>{review.note.title}</strong><p className="verse">{review.note.body}</p><p>{review.note.reference}</p>
          {current && current.revision!==review.note.revision && <>
            <h3>On the computer</h3>
            <strong>{current.title}</strong><p className="verse">{current.body}</p><p>{current.reference}</p>
            <p>Keep the computer’s note or replace it with this draft. Linked lyrics stay unchanged.</p>
          </>}
        </>:<p>{review.starred?'Add to':'Remove from'} Favorites · {review.title}</p>}
        <div className="import-actions">
          <button className="neutral" disabled={busy} onClick={back}>Back</button>
          {current && review.kind==='draft' && current.revision!==review.note.revision && <>
            <button disabled={busy} onClick={()=>resolve(review,true)}>Keep computer copy</button>
            <button className="solid" disabled={busy} onClick={()=>resolve(review,false)}>Use device draft</button>
          </>}
          {review.kind!=='draft' && <button disabled={busy} onClick={()=>resolve(review,true)}>Cancel change</button>}
        </div>
      </div>:
      record?<Recorder pause={player.pause} openFiles={()=>picker.current?.click()} ready={choose}/>:
      edit?<div className="details-form">
        <p className="source-name">{edit.file?.name??diff?.track.versionName??'Original unavailable'}</p>
        {edit.file && <AudioPreview file={edit.file} pause={player.pause}/>}
        {edit.submitted && <p>Waiting for the computer to confirm this upload. Retry sync before editing it again.</p>}
        {conflict && <section className="review-latest">
          <h3>Changed on the computer</h3>
          <strong>{diff.track.title}</strong><div className="verse">{diff.lyrics||'No lyrics yet'}</div>
          <p>Review both versions. Applying your draft replaces the computer text shown above.</p>
        </section>}
        <label htmlFor="studio-title">Track title</label>
        <input id="studio-title" value={edit.title} placeholder="Untitled" disabled={busy||!!edit.submitted}
          onChange={e=>select({...edit,title:e.target.value})}/>
        <label htmlFor="studio-lyrics">Lyrics</label>
        <textarea id="studio-lyrics" className="writing-body" value={edit.lyrics} disabled={busy||!!edit.submitted}
          onChange={e=>select({...edit,lyrics:e.target.value})}/>
        <div className="import-actions">
          {prior?<button className="neutral" disabled={busy} onClick={()=>discard('remove')}>Remove draft</button>:
            <button className="neutral" disabled={busy} onClick={back}>Cancel</button>}
          {!edit.submitted && <button className="solid" disabled={busy||(!edit.file&&!diff)} onClick={()=>save()}>
            <Check/>{conflict?'Apply my draft':'Save on device'}</button>}
        </div>
      </div>:<>
        <p>Record or import audio here. Open Lyrics beside a saved version to edit it. Sign in on home Wi-Fi to sync. Keep a copy of new recordings in Files until then.</p>
        <div className="import-actions studio-actions">
          <button className="neutral" onClick={()=>picker.current?.click()}><FolderOpen/>Import audio</button>
          <button className="neutral" onClick={()=>{report('');recording(true)}}><Mic/>Record audio</button>
        </div>

        {notice && <p role="status">{!count && online?'No pending changes.':notice}</p>}
        {!!count && <section className="studio-pending">
          <h3>Pending sync</h3>
          {work.map(item=><button className="result-row" key={item.id} onClick={()=>{report('');select(item)}}>
            <span>{item.title} · {list?.tracks.find(t=>t.versionId===item.id)?.versionName??(item.file?'New recording':'Draft')}
              <small>{problems[item.id]??'Review draft'}</small></span>
          </button>)}
          {edits.map(item=><button key={editKey(item)} className="result-row" onClick={()=>inspect(item)}>
            <span>{item.kind==='draft'?item.note.title:item.title}
              <small>{item.kind==='draft'?'Notebook':item.starred?'Add to Favorites':'Remove from Favorites'} · {problems[editKey(item)]??'Pending sync'}</small>
            </span>
          </button>)}
          {online && <button onClick={refresh}><RefreshCw/>Retry sync</button>}
        </section>}
      </>}
      {error && <p role="alert">{error}</p>}
    </WritingDialog>}
  </div>
}
