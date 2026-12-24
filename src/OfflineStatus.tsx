import {useEffect,useRef,useState} from 'react'
import {ChevronDown,HardDrive,CloudOff,RefreshCw} from 'lucide-react'
import {displaySize} from '../shared/audio'
import type {Trust} from './device'
import {empty,sync} from './sync'
import './offline.css'

const size=(n:number)=>n>=1e9?(n/1e9).toFixed(2)+' GB':displaySize(n)

export function OfflineStatus({grant:{owner,checked,studio},online,revision,visible}:{
  grant:Trust,online:boolean,revision:number,visible:boolean
}) {
  const [report,setReport]=useState(empty)
  const [retry,trigger]=useState(0)
  const target=useRef<string|undefined>(undefined)
  function request(id?:string) {
    target.current=id
    trigger(n=>n+1)
  }
  useEffect(()=>{
    let controller:AbortController|undefined
    let running=false
    function start(only?:string) {
      if (running || document.hidden) return
      running=true
      controller=new AbortController()
      const signal=controller.signal
      const run=()=>sync({owner,checked,studio},online,signal,setReport,only)
      const job=online && navigator.locks?navigator.locks.request('leerycs-sync',{signal},run):run()
      void job.catch(()=>{if (!signal.aborted) setReport({...empty,error:'Could not open device storage. Retry.'})})
        .finally(()=>{running=false})
    }
    const resume=()=>start()
    start(target.current)
    target.current=undefined
    const changed=()=>{if (studio && online) trigger(n=>n+1)}
    window.addEventListener('lyrics-saved',changed)
    window.addEventListener('feedback-saved',changed)
    window.addEventListener('focus',resume)
    window.addEventListener('online',resume)
    document.addEventListener('visibilitychange',resume)
    return ()=>{
      controller?.abort()
      window.removeEventListener('lyrics-saved',changed)
      window.removeEventListener('feedback-saved',changed)
      window.removeEventListener('focus',resume)
      window.removeEventListener('online',resume)
      document.removeEventListener('visibilitychange',resume)
    }
  },[owner,checked,studio,online,revision,retry])
  if (!visible) return null
  const {total,ready,pending,active,error,free,shortfall,copies,persistent}=report
  return <details className="offline-status">
    <summary>
      {error || (!active && pending.length)?<CloudOff/>:<HardDrive/>}
      <span aria-live="polite">{report.checked?ready+' of '+total+' ready offline':'Offline music'}
        {(active || error) && <small>{active??error}</small>}</span>
      <ChevronDown/>
    </summary>
    <div className="offline-info">
      {report.checked && <p>Last checked {new Date(report.checked).toLocaleString()}</p>}
      <p>{free===undefined?'Storage estimate unavailable':size(free)+' available to this app (estimated)'}</p>
      {shortfall>0 && <p className="shortfall">Free about {size(shortfall)} more for the library and temporary files.</p>}
      {!persistent && <p>Storage isn’t guaranteed. If the browser clears music, reconnect on home Wi-Fi to save it again.</p>}
      {active && <p>Keep leerycs open. Interrupted transfers resume when you return.</p>}
      {pending.map(({track,reason})=><div className="offline-item" key={track.versionId}>
        <span>{track.title} · {track.versionName}<small>{reason??'Waiting for sync'}</small></span>
        {online && !active && <button onClick={()=>request(track.versionId)}>Retry</button>}
      </div>)}
      {copies.map(t=><p key={t.versionId}>{t.title} · {t.versionName} · Listening copy</p>)}
      {online && <button disabled={!!active} onClick={()=>request()}><RefreshCw/>{pending.length?'Retry missing files':'Check again'}</button>}
      {!online && pending.length>0 && <p>Sign in on home Wi-Fi to resume.</p>}
    </div>
  </details>
}
