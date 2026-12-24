import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AudioLines, Check, Download, HardDrive, Pause, RefreshCw, SkipForward } from 'lucide-react'
import { revision, type Sample } from '../shared.ts'
import { bytes, checkDecode, checkSpace, clearSamples, CodecError, download, localAudio, savedKeys, space } from './storage.ts'
import { Recording, type Log } from './Recording.tsx'
import './style.css'

const mb = (n:number) => (n/1e6).toLocaleString('en',{maximumFractionDigits:2})+' MB'
const fields = ['Device model','OS version','Browser & version','Free device space before / after','Test notes']
const key = 's02-'+revision
type Entry = { time:string, message:string, online:boolean }
type Saved = { events:Entry[], details:Record<string,string>, checked:Record<string,number> }
let report: Saved = { events:[], details:{}, checked:{} }
function showStorageWarning() {
  document.getElementById('storage-warning')!.hidden = false
}
try {
  const stored = localStorage.getItem(key)
  if (stored) report = JSON.parse(stored)
} catch { showStorageWarning() }
const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?:boolean }).standalone
function save() {
  try { localStorage.setItem(key,JSON.stringify(report)) }
  catch { showStorageWarning() }
}

function Player({ tracks, log, fallback, busy }: {
  tracks:Sample[], log:Log, fallback:(sample:Sample)=>void, busy:boolean
}) {
  const [id,select] = useState('')
  const current = tracks.find(s => s.id===id) ?? tracks[0]
  const player = useRef<HTMLAudioElement>(null)
  const [failure,fail] = useState('')
  const [loaded,ready] = useState(false)
  useEffect(()=>{
    const audio = player.current
    if (!current || !audio) return
    let active = true
    let url = ''
    ready(false)
    fail('')
    localAudio(current).then(src=>{
      if (!active) return URL.revokeObjectURL(src)
      url = src
      audio.src = url
    }).catch(e=>{fail(String(e)); log(String(e))})
    return ()=>{
      active=false
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
    }
  },[current])
  return <section>
    <h2>Offline player</h2>
    {!current ? <p>Sync a sample to start listening.</p> : <>
      <p>Play a saved file, then jump near the end. Check that the sound continues.</p>
      <select aria-label="Saved audio" value={current.id} onChange={e=>select(e.target.value)}>
        {tracks.map(s=><option key={s.id} value={s.id}>{s.label} · {s.original?'Compatibility copy':'Original'} · {mb(s.size)}</option>)}
      </select>
      <audio aria-label="Saved sample" ref={player} controls preload="metadata"
        onLoadedMetadata={()=>ready(true)}
        onPlaying={()=>log(current.label+' playing at '+player.current!.currentTime.toFixed(1)+'s')}
        onSeeked={()=>log(current.label+' seeked to '+player.current!.currentTime.toFixed(1)+'s')}
        onError={()=>{fail('Playback failed');log(current.label+' playback failed')}}/>
      <div className="row"><button disabled={!loaded} onClick={()=>{
        const a=player.current!
        a.currentTime = Math.max(0,a.duration-4)
        void a.play().catch(e=>log(String(e)))
      }}><SkipForward/> Near end</button>
      {failure && !current.original && current.size<1e8 && <button disabled={busy}
        onClick={()=>{select(current.id+'-copy');fallback(current)}}>Try WAV copy</button>}</div>
      {failure && <p>{failure}</p>}
    </>}
  </section>
}

function App() {
  const [catalog,setCatalog] = useState<Sample[]>([])
  const [keys,setKeys] = useState(new Set<string>())
  const [stats,setStats] = useState<Partial<Awaited<ReturnType<typeof space>>>>({})
  const [latest,setLatest] = useState(report.events.at(-1))
  const [ready,setReady] = useState(false)
  const [connected,setConnected] = useState(false)
  const [trusted,setTrusted] = useState(false)
  const [message,setMessage] = useState('Getting the offline player ready…')
  const [progress,setProgress] = useState(0)
  const task = useRef<AbortController | null>(null)
  const [busy,setBusy] = useState(false)
  function log(message:string) {
    const entry = { message, time:new Date().toISOString(), online:navigator.onLine }
    report.events.push(entry)
    setLatest(entry)
    save()
  }
  function notice(text:string) { setMessage(text); log(text) }
  async function probe() {
    try {
      const res = await fetch('/probe',{ cache:'no-store',signal:AbortSignal.timeout(5000) })
      const status = await res.json()
      if (!res.ok || status.revision !== revision) throw Error()
      const valid = location.protocol === 'https:' && isSecureContext && !!status.computerTrusted
      setConnected(true)
      setTrusted(valid)
      log(valid?'HTTPS connected · system certificate installed':'Connected · trust incomplete')
    } catch {
      setConnected(false)
      setTrusted(false)
      log('Computer unreachable')
    }
  }
  useEffect(()=>{
    async function open() {
      log('Opened '+(standalone?'installed player':'browser tab'))
      void probe()
      const [files, stored, usage] = await Promise.all([
        fetch('/catalog').then(r=>r.json() as Promise<Sample[]>),savedKeys(),space(),
      ])
      setCatalog(files)
      setKeys(stored)
      setStats(usage)
      const missing = files.filter(s=>report.checked[s.id] && bytes(s,stored)!==s.size)
      for (const s of missing) delete report.checked[s.id]
      if (missing.length) log('Lost local files · '+missing.map(s=>s.label).join(', '))
      await navigator.serviceWorker.register('/sw.js')
      await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Offline setup timed out. Reconnect and reload.')),20000))])
      setReady(true)
      setMessage(missing.length?'Some files are missing. Repeat sync.':'Offline player cached. Keep this screen open during sync.')
    }
    open().catch(e=>notice('Setup failed · '+String(e)))
    window.addEventListener('online',probe)
    window.addEventListener('offline',probe)
    return ()=>{window.removeEventListener('online',probe);window.removeEventListener('offline',probe)}
  },[])
  const wavs = catalog.filter(s=>s.id.startsWith('wav'))
  const small = catalog.filter(s=>s.size<1e8 && !s.original)
  const playable = catalog.filter(s=>report.checked[s.id] && bytes(s,keys)===s.size)
  const complete = wavs.filter(s=>playable.includes(s)).length
  const originals = small.map(s=>[s.label,playable.includes(s)?'Original':
    playable.some(p=>p.original===s.id)?'WAV copy':'Pending'])
  async function sync(files:Sample[], title:string, simulate=false) {
    if (task.current || !files.length) return
    const abort = new AbortController()
    task.current = abort
    setBusy(true)
    setProgress(0)
    const started = Date.now()
    try {
      const stored = await savedKeys()
      const total = files.reduce((n,s)=>n+s.size,0)
      const done = () => files.reduce((n,s)=>n+bytes(s,stored),0)
      const refresh = () => {
        const n = done()
        setKeys(new Set(stored))
        setProgress(n/total)
        setMessage(`${title} · ${mb(n)} of ${mb(total)}`)
      }
      log(title+' started with '+done()+' of '+total+' bytes')
      const usage = await space()
      setStats(usage)
      checkSpace(simulate?1:total-done(),simulate?{quota:0,usage:0}:usage)
      refresh()
      for (const file of files) {
        abort.signal.throwIfAborted()
        await download(file,stored,abort.signal,refresh)
        if (report.checked[file.id]) continue
        try {
          report.checked[file.id] = await checkDecode(file)
          log(file.label+' metadata · '+report.checked[file.id].toFixed(2)+'s')
        } catch (e) {
          const copy = catalog.find(s=>s.original===file.id)
          if (!(e instanceof CodecError) || !copy) throw e
          log(file.label+' original rejected · '+String(e))
          await download(copy,stored,abort.signal,refresh)
          report.checked[copy.id] = await checkDecode(copy)
          log(copy.label+' compatibility copy · '+report.checked[copy.id].toFixed(2)+'s')
        }
      }
      notice(title+' complete · '+mb(total)+' · '+((Date.now()-started)/1000).toFixed(1)+'s')
    } catch (e) {
      if (simulate && e instanceof DOMException && e.name==='QuotaExceededError') {
        notice('Simulated QuotaExceededError · Sync blocked. Saved samples kept.')
        return
      }
      const reason = abort.signal.aborted?'Paused':String(e)
      notice(title+' · '+reason+' · Saved chunks kept. Repeat the same sync to resume.')
    } finally {
      task.current=null
      setBusy(false)
      setStats(await space())
    }
  }
  async function persist() {
    try {
      const result = await navigator.storage?.persist?.()
      notice(result===undefined?'Persistence unavailable':result?'Persistence granted':'Persistence denied')
      setStats(await space())
    } catch(e) { notice(String(e)) }
  }
  function exportReport() {
    const data = { trial:'S02', revision, origin:location.origin, standalone, browser:navigator.userAgent,
      ...report, storage:stats, fullWavCount:complete, files:catalog.map(s=>({...s,storedBytes:bytes(s,keys)})) }
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
    a.download='leerycs-S02-'+Date.now()+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  }

  const locked = !ready || busy
  return <>
    <header><div><AudioLines/> leerycs <span>S02 · Device trial</span></div></header>
    <main>
      <div className="intro">
        <div><small>{standalone?'Installed player':'Browser'} · Test audio only</small>
          <h1>Device trial</h1></div>
        <button onClick={probe}><RefreshCw/>{connected?trusted?'HTTPS connected':'Check trust':'Reconnect'}</button>
      </div>
      {!standalone && <p className="hint">On a phone, install this page and open its home screen icon before syncing.</p>}
      <div className="grid">
        <div>
          <section>
            <h2>Sync samples</h2>
            <p role="status">{message}</p>
            <progress value={progress} max={1} aria-label="Transfer progress"/>
            <div className="row">
              <button className="primary" disabled={locked} onClick={()=>sync(small,'Small sync')}>Small sync</button>
              <button disabled={locked} onClick={()=>sync(wavs.slice(0,1),'Single WAV')}>100 MB WAV</button>
              <button disabled={locked} onClick={()=>{
                if (confirm('Keep 50 WAVs on this device? This uses 5 GB plus the small samples.')) void sync(wavs,'Full catalog')
              }}>5 GB catalog</button>
              {busy && <button onClick={()=>task.current?.abort()}><Pause/> Pause</button>}
            </div>
            <dl>{originals.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
              <div><dt>100 MB WAVs</dt><dd>{complete} / 50</dd></div></dl>
          </section>
          <Player tracks={playable} log={log} busy={busy} fallback={s=>{
            const copy = catalog.find(c=>c.original===s.id)
            if (copy) void sync([copy],'Playback fallback')
          }}/>
          <section>
            <h2><HardDrive/> Storage</h2>
            <p>{stats.quota===undefined?'Browser quota unknown':mb(stats.usage??0)+' used of '+mb(stats.quota)+' browser quota'} · {stats.persisted?'Persistent':'Persistence unconfirmed'}</p>
            <div className="row">
              <button disabled={locked} onClick={persist}>Request persistence</button>
              <button disabled={locked} onClick={()=>sync(small,'Simulated quota',true)}>Simulate full storage</button>
              <button disabled={locked} onClick={async()=>{
                if (!confirm('Remove S02 audio on this device? Export the report first.')) return
                await clearSamples()
                report.checked={}
                setKeys(new Set())
                setProgress(0)
                notice('Trial audio cleared')
                setStats(await space())
              }}>Clear samples</button>
            </div>
          </section>
        </div>
        <div>
          <Recording trusted={trusted} log={log}/>
          <section>
            <h2>Trial report</h2>
            <p>Saved on this device. Export before removing the player.</p>
            <div className="fields">
              {fields.map((field,i)=>{
                const props={defaultValue:report.details[field],onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
                  report.details[field]=e.target.value
                  save()
                }}
                return <label key={field}>{field}
                  {i===4?<textarea rows={4} placeholder="Airplane mode, restart, sound, seeking, transfer recovery and any failures" {...props}/>:<input {...props}/>}
                </label>
              })}
            </div>
            <details><summary>{report.events.length} events</summary>
              <ol>{report.events.slice().reverse().map((e,i)=><li key={i}>{e.time.slice(11,19)} UTC · {e.message}</li>)}</ol>
            </details>
            <p className="latest"><Check/>{latest?.message}</p>
            <button className="primary" onClick={exportReport}><Download/> Export JSON</button>
          </section>
        </div>
      </div>
    </main>
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
