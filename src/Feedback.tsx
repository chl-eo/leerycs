import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, Clock, MessagesSquare, Play, Send, X } from 'lucide-react'
import { displayTime, type Track } from '../shared/audio'
import { artistSong, type Playback, type Song } from './usePlayback'
import { getPrivate, WritingDialog } from './WritingDialog'
import type {SavedMessage,Take} from './device'
import { defaultArt, versionPath } from './CoverPhoto'

type Message=Omit<SavedMessage,'versionId'>
type Discussion={messages:Message[],duration:number}

export function stamp(seconds:number,duration:number) {
  return Math.min(duration,Math.max(0,Math.round(seconds*1000)))
}
export function groupMessages(messages:Message[]) {
  const cards=new Map<number|null,Message[]>()
  for(const message of messages) {
    const group=cards.get(message.position)??[]
    group.push(message)
    cards.set(message.position,group)
  }
  return [...cards].sort(([a],[b])=>(a??-1)-(b??-1))
}
function label(ms:number|null) {return ms===null?'General':displayTime(ms/1000)}

type Props={archive?:Discussion,song:Song,player:Playback,compose?:boolean,close?:()=>void,onCount?:(id:string,count:number)=>void}

export function Feedback({song,player,compose,close,onCount,archive}:Props) {
  const [remote,setData]=useState<Discussion>()
  const data=archive??remote
  const [active,open]=useState<number|null|undefined>()
  const [attached,attach]=useState<number|null>(null)
  const [text,write]=useState('')
  const [reply,setReply]=useState('')
  const [error,report]=useState('')
  const [missing,unavailable]=useState(false)
  const [posting,post]=useState(false)
  const pending=useRef(false)
  const sequence=useRef(0)
  const lastMessage=useRef<number>(0)
  const panel=useRef<HTMLDivElement>(null)
  const conversation=useRef<HTMLDivElement>(null)
  const artist=song.artistTrack
  const endpoint=artist?versionPath(artist)+'/feedback':song.audio.replace(/\/audio$/,'/feedback')
  useEffect(()=>{
    if (artist && data) onCount?.(artist.versionId,data.messages.length)
  },[artist?.versionId,data?.messages.length,onCount])
  const selected=active!==undefined
  const position=selected?active:attached
  const value=selected?reply:text
  useEffect(()=>{
    if (compose && data) panel.current?.scrollIntoView({block:'nearest'})
  },[compose,!!data])
  useEffect(()=>{
    const el=conversation.current
    if (el) el.scrollTop=el.scrollHeight
  },[active,data?.messages.length])
  useEffect(()=>{
    if (archive) return
    let disposed=false
    const request=new AbortController()
    async function refresh() {
      if (pending.current) return
      const seq=++sequence.current
      try {
        const response=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(8000)])})
        const result=await response.json()
        if (disposed || seq!==sequence.current) return
        if (!response.ok) {
          if ([401,403,404].includes(response.status)) {setData(undefined);unavailable(true);return}
          throw Error()
        }
        const newest=result.messages.at(-1)?.id??0
        if (artist && newest!==lastMessage.current) window.dispatchEvent(new Event('feedback-saved'))
        lastMessage.current=newest
        setData(result)
        unavailable(false)
        report(old=>old==='Couldn’t refresh feedback. Retrying…'?'':old)
      } catch {if (!disposed && seq===sequence.current) report('Couldn’t refresh feedback. Retrying…')}
    }
    void refresh()
    const timer=setInterval(refresh,4500)
    window.addEventListener('focus',refresh)
    return ()=>{disposed=true;request.abort();clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[endpoint,!!archive])
  async function submit() {
    if (archive || !value.trim() || pending.current || !data) return
    pending.current=true
    sequence.current++
    post(true)
    report('')
    try {
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({message:value,position}),signal:AbortSignal.timeout(12000)})
      if ([401,403,404].includes(response.status)) {setData(undefined);unavailable(true);return}
      const result=await response.json()
      if (!response.ok) {report(result.message??'Couldn’t post feedback.');return}
      setData(result)
      lastMessage.current=result.messages.at(-1)?.id??0
      if (artist) window.dispatchEvent(new Event('feedback-saved'))
      if (selected) setReply('')
      else {write('');attach(null)}
      open(position)
    } catch {report('Couldn’t confirm the post. Check the conversation before retrying.')}
    finally {pending.current=false;post(false)}
  }
  async function seek(ms:number) {
    try {
      report('')
      const response=archive?{ok:!!song.audio}:await fetch(song.audio,{method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(6000)})
      if (!response.ok || !data || ms<0 || ms>data.duration) throw Error()
      close?.()
      player.jump(song,ms/1000)
    } catch {report('This recording is unavailable. The time link cannot be opened.')}
  }
  if (missing) return <p role="alert">This version is no longer available.</p>
  if (!data) return <p role="status">{error||'Loading feedback…'}</p>
  const cards=groupMessages(data.messages)
  const messages=cards.find(([time])=>time===active)?.[1]??[]
  return <div className="feedback" ref={panel}>
    {selected?<section>
      <div className="feedback-heading">
        <button className="icon" aria-label="Back to conversations" disabled={posting}
          onClick={()=>{open(undefined);setReply('');report('')}}><ArrowLeft/></button>
        <h3>{label(active)}</h3>
        {active!==null && !!song.audio && <button className="neutral" onClick={()=>seek(active)}><Play/>Play at {label(active)}</button>}
      </div>
      <div className="conversation" ref={conversation} tabIndex={0} aria-label="Conversation">
        {messages.map(m=><article key={m.id}>
          <strong>{m.author}</strong><time dateTime={new Date(m.created).toISOString()}>{new Date(m.created).toLocaleString()}</time>
          <div className="verse">{m.message}</div>
        </article>)}
      </div>
    </section>:<>
      {!cards.length && <p>No feedback yet.</p>}
      {cards.map(([time,group])=><button className="feedback-card" key={time??'general'} onClick={()=>open(time)} disabled={posting}>
        <strong>{label(time)}</strong>
        <span>{group.at(-1)!.message}</span><small>{group.length}</small><ChevronRight/>
      </button>)}
    </>}
    {!archive && (selected || compose) && <form className="details-form" onSubmit={e=>{e.preventDefault();void submit()}}>
      <label htmlFor="comment-body">{selected?'Reply':'Leave feedback'}</label>
      <textarea id="comment-body" rows={3} maxLength={4000} placeholder={selected?'Write a reply…':'What did you hear?'}
        disabled={posting} value={value} onChange={e=>selected?setReply(e.target.value):write(e.target.value)}/>
      <div className="import-actions">
        {!selected && <button type="button" className="neutral" disabled={posting || song.audio!==player.song?.audio}
          onClick={()=>attach(attached===null?stamp(player.audio.current!.currentTime,data.duration):null)}>
          {attached===null?<><Clock/>Attach time</>:<>{label(attached)}<X/></>}
        </button>}
        <button className="solid" disabled={posting||!value.trim()}><Send/>{selected?'Post reply':'Post feedback'}</button>
      </div>
    </form>}
    {error && <p role="alert">{error}</p>}
  </div>
}

export function ArtistFeedback({track,player,close,play}:{track:Track,player:Playback,close:()=>void,play:()=>void}) {
  const [versions,setVersions]=useState<Track[]>([])
  const [version,setVersion]=useState(track.versionId)
  const [error,report]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    void getPrivate<{versions:Track[]}>('tracks/'+track.id+'/versions',controller.signal)
      .then(result=>setVersions(result.versions)).catch(()=>{if (!controller.signal.aborted) report(true)})
    return ()=>controller.abort()
  },[track.id])
  const item=versions.find(v=>v.versionId===version)
  return <WritingDialog title="View feedback" back="Back to track details" close={close}>
    <FeedbackHeader track={item??track} showVersion={!!item} back={item?()=>setVersion(''):undefined}/>
    {item?<Feedback key={version} song={artistSong(item)} player={player} close={play}/>:
      <VersionCards versions={versions} choose={setVersion}/>}
    {(error || (version && versions.length>0 && !item)) && <p role="alert">This version is unavailable.</p>}
  </WritingDialog>
}

export function ListenerThread({songs,player}:{songs:Song[],player:Playback}) {
  const [choice,setChoice]=useState(player.song?.audio)
  const song=songs.find(s=>s.audio===choice)??songs[0]
  return <section className="thread-panel panel">
    <label className="select-field">Track
      <select value={song.audio} onChange={e=>setChoice(e.target.value)}>
        {songs.map(s=><option key={s.audio} value={s.audio}>{s.title}</option>)}
      </select>
    </label>
    <Feedback key={song.audio} song={song} player={player}/>
    <div className="import-actions"><button className="solid" onClick={()=>player.open(song)}><MessagesSquare/>Open player</button></div>
  </section>
}

function messageLabel(n:number) {
  return n===1?'1 message':n+' messages'
}

type Card=(Track|Take)&{feedbackCount?:number}
type Archive={songs:Song[],messages:SavedMessage[]}
function cardSong(track:Card,archive?:Archive):Song {
  if ('originalName' in track) return artistSong(track)
  return archive?.songs.find(s=>s.versionId===track.versionId)??{audio:'',title:track.title}
}

function VersionCards({versions,choose,counts,archive}:{archive?:Archive,versions:Card[],choose:(id:string)=>void,counts?:Record<string,number>}) {
  return <div className="feedback-grid version-grid" role="group" aria-label="Versions">
    {versions.map(t=>{
      const count=counts?.[t.versionId]??t.feedbackCount
      return <button key={t.versionId} className="feedback-choice" onClick={()=>choose(t.versionId)}>
        <img className="artwork" alt="" src={cardSong(t,archive).cover??defaultArt} loading="lazy"/>
        <span className="feedback-copy">
          <strong>{t.versionName}</strong>
          <small>{displayTime(t.seconds)}{count!==undefined?' · '+messageLabel(count):''}</small>
        </span>
        {t.ordinal===t.defaultOrdinal && <span className="feedback-default">Default</span>}
        <ChevronRight/>
      </button>
    })}
  </div>
}

function FeedbackHeader({track,back,showVersion,archive}:{archive?:Archive,track:Card,back?:()=>void,showVersion:boolean}) {
  return <div className="feedback-context">
    {back && <button className="icon" onClick={back} aria-label={showVersion?'Back to versions':'Back to tracks'}><ArrowLeft/></button>}
    <img className="artwork" alt="" src={cardSong(track,archive).cover??defaultArt}/>
    <div className="feedback-copy">
      <h2>{track.title}</h2>
      <small>{showVersion?track.versionName:'Versions'}</small>
    </div>
  </div>
}

export function SavedThread({takes,archive,player}:{takes:Take[],archive:Archive,player:Playback}) {
  const counts=new Map<string,number>()
  for(const m of archive.messages) counts.set(m.versionId,(counts.get(m.versionId)??0)+1)
  const versions=takes.map(t=>({...t,feedbackCount:counts.get(t.versionId)??0}))
  return <>
    <p className="preview-hint">Saved conversations · Sign in at home to reply.</p>
    <ArtistThread tracks={versions.filter(t=>t.ordinal===t.defaultOrdinal)} versions={versions} archive={archive} player={player}/>
  </>
}

export function ArtistThread({tracks,versions,player,archive}:{tracks:Card[],versions:Card[],player:Playback,archive?:Archive}) {
  const [trackId,selectTrack]=useState('')
  const [versionId,selectVersion]=useState('')
  const [counts,update]=useState<Record<string,number>>({})
  const remember=useCallback((id:string,n:number)=>update(prev=>prev[id]===n?prev:{...prev,[id]:n}),[])
  const pane=useRef<HTMLElement>(null)
  const track=tracks.find(t=>t.id===trackId)
  const takes=versions.filter(t=>t.id===trackId)
  const selected=takes.find(t=>t.versionId===versionId)
  const stage=selected?'thread':track?'versions':'tracks'
  const previous=useRef(stage)
  useEffect(()=>{
    if (previous.current!==stage) {
      pane.current?.focus({preventScroll:true})
      pane.current?.scrollIntoView({block:'nearest'})
    }
    previous.current=stage
  },[stage])
  const groups=new Map<string,{takes:number,messages:number}>()
  for (const t of versions) {
    const group=groups.get(t.id)??{takes:0,messages:0}
    group.takes++
    group.messages+=counts[t.versionId]??t.feedbackCount??0
    groups.set(t.id,group)
  }
  return <section className="artist-feedback" key={stage} ref={pane} tabIndex={-1}
    aria-label={selected?selected.title+' · '+selected.versionName:track?'Versions of '+track.title:'Feedback by track'}>
    {!track?<div className="feedback-grid">
      {tracks.map(t=>{
        const group=groups.get(t.id)
        const n=group?.takes??1
        return <button className="feedback-choice" key={t.id} onClick={()=>{selectTrack(t.id);selectVersion('')}}>
          <img className="artwork" src={cardSong(t,archive).cover??defaultArt} loading="lazy" alt=""/>
          <span className="feedback-copy"><strong>{t.title}</strong>
            <small>{n===1?'1 version':n+' versions'} · {messageLabel(group?.messages??0)}</small>
          </span>
          <ChevronRight/>
        </button>
      })}
    </div>:selected?<div className="thread-panel panel">
      <FeedbackHeader archive={archive} track={selected} showVersion back={()=>selectVersion('')}/>
      <Feedback key={selected.versionId} song={cardSong(selected,archive)} player={player} onCount={remember}
        archive={archive?{messages:archive.messages.filter(m=>m.versionId===selected.versionId),duration:Math.round(selected.seconds*1000)}:undefined}/>
    </div>:<>
      <FeedbackHeader archive={archive} track={track} showVersion={false} back={()=>selectTrack('')}/>
      <VersionCards archive={archive} versions={takes} choose={selectVersion} counts={counts}/>
    </>}
  </section>
}
