import { useEffect, useRef, useState } from 'react'
import { FolderOpen, Mic, Square } from 'lucide-react'
import { displayTime } from '../shared/audio'
import { capture, support, type Capture, type Input, type Source } from './capture'
import './recorder.css'

function Levels({input}:{input:Input}) {
  const level=useRef<HTMLMeterElement>(null)
  useEffect(()=>{
    const data=new Float32Array(input.meter.fftSize)
    const timer=window.setInterval(()=>{
      input.meter.getFloatTimeDomainData(data)
      let peak=0
      for(const n of data) peak=Math.max(peak,Math.abs(n))
      if (level.current) level.current.value=Math.sqrt(peak)
    },80)
    return ()=>clearInterval(timer)
  },[input])
  return <label className="level">{input.name}<meter ref={level} min={0} max={1} value={0}/></label>
}

type Props={pause:()=>void,openFiles:()=>void,ready:(file:File)=>void}

export function Recorder({pause,openFiles,ready}:Props) {
  const [source,choose]=useState<Source>('mic')
  const [phase,setPhase]=useState<'idle'|'waiting'|'live'|'finishing'>('idle')
  const [error,report]=useState('')
  const [inputs,setInputs]=useState<Input[]>([])
  const [elapsed,tick]=useState(0)
  const [limit,setLimit]=useState(0)
  const session=useRef<Capture|null>(null)
  const unavailable=support(source)
  useEffect(()=>()=>session.current?.cancel(),[])
  useEffect(()=>{
    if (phase!=='live') return
    const start=performance.now()
    const timer=window.setInterval(()=>tick((performance.now()-start)/1000),250)
    return ()=>clearInterval(timer)
  },[phase])
  function cancel() {
    session.current?.cancel()
    session.current=null
    setPhase('idle')
  }
  function start() {
    if (session.current || unavailable) return
    pause()
    setPhase('waiting')
    report('')
    tick(0)
    const request=capture(source,{
      live:(meters,seconds)=>{setInputs(meters);setLimit(seconds);setPhase('live')},
      finishing:()=>setPhase('finishing'),
      ready,
      failed:reason=>{session.current=null;setPhase('idle');report(reason)},
    })
    session.current=request.closed?null:request
  }
  return <div className="recorder">
    {phase==='idle'?<>
      <label>Recording source
        <select value={source} onChange={event=>{choose(event.target.value as Source);report('')}}>
          <option value="mic">Microphone</option>
          <option value="window">Current window audio</option>
          <option value="both">Microphone + window audio</option>
        </select>
      </label>
      {source!=='mic' && !unavailable && <p className="preview-hint">Pick a tab or window and enable audio sharing. Only sound is recorded. Use headphones to avoid echo.</p>}
      {(error || unavailable) && <p role="alert">{error||unavailable}</p>}
      <div className="import-actions">
        <button className="neutral" onClick={openFiles}><FolderOpen/>Open recording from Files</button>
        <button className="solid" disabled={!!unavailable} onClick={start}><Mic/>{source==='both'?'Connect both and start':'Allow and start'}</button>
      </div>
    </>:phase==='live'?<>
      <div className="live-timer"><strong role="status">Recording</strong>{displayTime(elapsed)} / {displayTime(limit)}</div>
      {inputs.map(input=><Levels key={input.name} input={input}/>)}
      <div className="import-actions"><button className="solid" onClick={()=>session.current?.stop()}><Square/>Stop recording</button></div>
    </>:<div className="import-actions">
      <p role="status">{phase==='waiting'?'Waiting for access…':'Preparing preview…'}</p>
      <button className="neutral" onClick={cancel}>Cancel</button>
    </div>}
  </div>
}
