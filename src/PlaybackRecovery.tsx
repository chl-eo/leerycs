import { useEffect, useRef, useState } from 'react'
import { CircleAlert, FileAudio2, RotateCcw, Check } from 'lucide-react'
import type { Playback,Song } from './usePlayback'
import { versionPath } from './CoverPhoto'

export function PlaybackRecovery({player}:{player:Playback}) {
  if (!player.error || !player.song) return player.notice?<div className="play-recovery" role="status">
    <span>{player.notice}</span><button onClick={()=>player.announce('')}>Dismiss</button>
  </div>:null
  return <Problem key={player.song.audio} song={player.song} error={player.error} retry={player.resume}/>
}

function Problem({song,error,retry}:{song:Song,error:string,retry:()=>void}) {
  const [problem,setProblem]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const picker=useRef<HTMLInputElement>(null)
  const transfer=useRef<AbortController|null>(null)
  const track=song.artistTrack
  const local=location.hostname==='127.0.0.1'
  useEffect(()=>{
    if (!track) return
    const controller=new AbortController()
    void fetch(song.audio,{method:'HEAD',cache:'no-store',
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])})
      .then(response=>{
        if (!controller.signal.aborted && response.status===404) {
          setProblem(response.headers.get('X-Original-Status')??'')
        }
      }).catch(()=>{}) // A stopped service or blocked play still has the normal retry action.
    return ()=>{controller.abort();transfer.current?.abort()}
  },[song.audio,track])

  async function restore(file?:File) {
    if (!track || !file || busy) return
    if (file.size!==track.bytes) {
      setMessage('The size doesn’t match. Choose an unchanged copy of this recording.')
      return
    }
    const request=new AbortController()
    transfer.current=request
    setBusy(true)
    setMessage('')
    try {
      const response=await fetch(versionPath(track)+'/repair',{method:'PUT',body:file,
        signal:AbortSignal.any([request.signal,AbortSignal.timeout(120000)])})
      const data=await response.json()
      if (response.ok && data.restored) setProblem('restored')
      else setMessage(data.message??'Couldn’t restore this recording. Try again.')
    } catch {
      if (!request.signal.aborted) setMessage('Couldn’t confirm the repair. Retry playback to check the file.')
    } finally {setBusy(false)}
  }

  if (!problem || !track) return <div className="play-recovery" role="alert">
    <CircleAlert/><span>{error}</span><button onClick={retry}><RotateCcw/>Retry</button>
  </div>
  if (problem==='restored') return <div className="play-recovery restored" role="status">
    <Check/><span>Original restored. Your version is unchanged.</span>
    <button onClick={retry}>Play recording</button>
  </div>
  const missing=problem==='missing'
  return <div className="play-recovery repair-panel">
    <div role="alert">
      <strong>{missing?'Original missing':'Original incomplete'} · {track.originalName}</strong>
      <p>{!local?'Check the original on the artist’s computer.':
        missing?'Reconnect the storage drive and retry, or choose the original file from your backup.':
        'Check the storage drive and restore this file from your backup. Existing files won’t be overwritten.'}</p>
      {message && <p className="repair-message">{message}</p>}
    </div>
    <div className="repair-actions">
      <button onClick={retry} disabled={busy}><RotateCcw/>Retry</button>
      {local && missing && <>
        <input hidden ref={picker} type="file" aria-label="Original audio file"
          onChange={e=>{void restore(e.target.files?.[0]);e.target.value=''}}/>
        <button className="neutral" disabled={busy} onClick={()=>picker.current?.click()}>
          <FileAudio2/>{busy?'Checking file…':'Repair original'}
        </button>
      </>}
    </div>
  </div>
}
