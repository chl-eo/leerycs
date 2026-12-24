import { useEffect, useState } from 'react'
import { Check, Pencil, Share2, Trash2 } from 'lucide-react'
import type { Track } from '../shared/audio'
import { getPrivate, WritingDialog } from './WritingDialog'
import { versionPath,artwork } from './CoverPhoto'
import type { UpdateTrack } from './TrackDetails'
import './sharing.css'

export type VersionData={versions:Track[],listener:string,nextOrdinal:number}

export function ShareVersion({track,close,updated}:{track:Track,close:()=>void,updated:UpdateTrack}) {
  const [data,setData]=useState<VersionData>()
  const [busy,setBusy]=useState(false)
  const [error,report]=useState('')
  const item=data?.versions.find(v=>v.ordinal===v.defaultOrdinal)
  useEffect(()=>{
    const request=new AbortController()
    void getPrivate<VersionData>('tracks/'+track.id+'/versions',request.signal).then(setData)
      .catch(()=>{if (!request.signal.aborted) report('Couldn’t check the current version. Reopen sharing to retry.')})
    return ()=>request.abort()
  },[track.id])
  async function confirm() {
    if (!item || busy) return
    setBusy(true)
    try {
      const result=await fetch(versionPath(item),{method:'PATCH',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({share:!item.shared}),signal:AbortSignal.timeout(10000)})
      const response=await result.json()
      if (!result.ok) {report(response.message??'Couldn’t change access. Reopen sharing to check.');return}
      updated(response.versions,item.shared?'Stopped Sharing':'Shared with '+data?.listener,item.shared?'library':undefined)
      close()
    } catch {report('Couldn’t confirm access. Reopen sharing to check.')}
    finally {setBusy(false)}
  }
  return <WritingDialog title="Share a version" back="Back to player" busy={busy} close={close}>
    {item && <>
      <div className="share-item"><img className="artwork" src={artwork(item)} alt=""/>
        <div><strong>{item.title}</strong><small>{item.versionName} · Default</small></div>
      </div>
      {item.versionId!==track.versionId && <p>You’re listening to a different version. Only the default above can be shared.</p>}
      {item.visibility!=='public'?<p>This version is Private. Open Track details → Versions and use the pencil beside Private to make it Public.</p>:
        <p>{item.shared?'Stop sharing with ':'Share audio, cover and feedback with '}<strong>{data?.listener}</strong>?
          {item.shared?' Earlier conversations will be kept.':' Your lyrics, notes and description stay private.'}</p>}
      <div className="import-actions">
        <button className="neutral" disabled={busy} onClick={close}>Cancel</button>
        {item.visibility==='public' && <button className={item.shared?'neutral danger':'solid'} disabled={busy||!data?.listener} onClick={confirm}>
          <Share2/>{item.shared?'Stop sharing':'Share'}
        </button>}
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </WritingDialog>
}

export function Visibility({item,close,save,busy}:{item:Track,close:()=>void,busy:boolean,save:(value:Track['visibility'])=>void}) {
  const [value,set]=useState(item.visibility)
  return <WritingDialog title="Edit visibility" close={close} back="Back to versions" busy={busy}>
    <p>{item.versionName}</p>
    <label className="select-field">Visibility
      <select value={value} onChange={e=>set(e.target.value as Track['visibility'])} disabled={busy}>
        <option value="private">Private</option><option value="public">Public</option>
      </select>
    </label>
    <p>{value==='public'?'Public makes the default eligible to share. Confirm Share in the player to give the listener access.':
      item.shared?'Saving Private will end listener access and keep the discussion.':'Only the artist can access this version.'}</p>
    <div className="import-actions">
      <button className="neutral" disabled={busy} onClick={close}>Cancel</button>
      <button className="solid" disabled={busy} onClick={()=>save(value)}><Check/>Save changes</button>
    </div>
  </WritingDialog>
}

export function AccessLabel({item,disabled,edit}:{item:Track,disabled:boolean,edit:()=>void}) {
  return <button aria-label={'Edit visibility for '+item.versionName} disabled={disabled} onClick={edit}>
    <span>{item.shared?'Shared':item.visibility==='public'?'Public':'Private'}</span><Pencil/>
  </button>
}

export function Manage({items,close,removed}:{items:Track[],close:()=>void,removed:(versions:Track[],pending:boolean)=>void}) {
  const [target,choose]=useState<Track>()
  const [error,report]=useState('')
  const [busy,setBusy]=useState(false)
  const remaining=items.filter(t=>t.versionId!==target?.versionId)
  const replacement=remaining.find(t=>t.ordinal===t.defaultOrdinal)??remaining[0]
  async function remove() {
    if (!target || busy) return
    setBusy(true)
    report('')
    try {
      const response=await fetch(versionPath(target),{method:'DELETE',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({versionId:target.versionId,wholeTrack:!remaining.length,
          wasDefault:target.ordinal===target.defaultOrdinal,defaultId:replacement?.versionId??null}),
        signal:AbortSignal.timeout(15000)})
      const result=await response.json()
      if (!response.ok) {report(result.message??'This version is no longer available. Reopen Versions.');return}
      removed(result.versions,result.pending)
    } catch {report('Couldn’t confirm deletion. Reopen Versions to check before retrying.')}
    finally {setBusy(false)}
  }
  function cancel() {choose(undefined);report('')}
  return <WritingDialog title={target?remaining.length?'Delete this version?':'Delete the entire track?':'Manage track'}
    back={target?'Back to manage track':'Back to versions'} close={close} onBack={target?cancel:close} busy={busy}>
    {target?<>
      <p><strong>{target.title} · {target.versionName}</strong></p>
      {!remaining.length?<p>This is the last version. Deleting it also removes the track from your library and favorites.</p>:
        target.ordinal===target.defaultOrdinal && <p>{replacement.versionName} will become the default. It will not be shared automatically.</p>}
      <p>This permanently removes this version’s audio, artwork, lyrics and feedback, and ends any sharing. Notebook drafts stay intact.</p>
      <p className="preview-hint">Offline copies can remain until reconnection. Older backups may contain a copy.</p>
      <div className="import-actions">
        <button className="neutral" disabled={busy} onClick={cancel}>Cancel</button>
        <button className="neutral danger" disabled={busy} onClick={remove}><Trash2/>{remaining.length?'Delete version':'Delete track'}</button>
      </div>
    </>:items.map(item=><div key={item.versionId} className="share-item">
      <img className="artwork" src={artwork(item)} alt=""/>
      <div><strong>{item.versionName}</strong><small>{item.ordinal===item.defaultOrdinal?'Default · ':''}{item.shared?'Shared':item.visibility==='public'?'Public':'Private'}</small></div>
      <button className="icon danger" aria-label={'Delete '+item.versionName} onClick={()=>choose(item)}><Trash2/></button>
    </div>)}
    {error && <p role="alert">{error}</p>}
  </WritingDialog>
}
