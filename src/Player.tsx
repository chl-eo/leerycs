import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronUp, FileText, ListMusic, MessagesSquare, Music2, Pause, Play, Share2, SkipBack, SkipForward, X } from 'lucide-react'
import { RepeatButton } from './RepeatButton'
import { ShareVersion } from './ShareVersion'
import { Feedback } from './Feedback'
import { Lyrics } from './WritingDialog'
import { PlaybackRecovery } from './PlaybackRecovery'
import { displayTime } from '../shared/audio'
import { defaultArt } from './CoverPhoto'
import { PrivateDetails, type UpdateTrack } from './TrackDetails'
import type { Playback, Song } from './usePlayback'
import './player.css'

type Props={player:Playback,song?:Song,saved:boolean}

function Controls({player:p,full=false}:{player:Playback,full?:boolean}) {
  return <div className="controls">
    <button className="icon" disabled={!p.song} onClick={p.previous} aria-label="Previous track"><SkipBack/></button>
    <button className="icon play" disabled={!p.song && !p.next} onClick={p.toggle} aria-label={p.playing?'Pause':'Play'}>
      {p.playing?<Pause/>:<Play/>}
    </button>
    <button className="icon" disabled={!p.next} onClick={p.next} aria-label="Next track"
      title={p.next?'Next in queue':'No upcoming tracks'}><SkipForward/></button>
    {full && <RepeatButton player={p}/>}
  </div>
}

function Timeline({player:p}:{player:Playback}) {
  const elapsed=displayTime(p.elapsed), duration=displayTime(p.duration)
  return <div className="timeline">
    <span>{elapsed}</span>
    <input aria-label="Seek" type="range" min={0} max={p.duration} step="any" value={p.elapsed}
      style={{backgroundSize:(p.duration?p.elapsed/p.duration*100:0)+'% 5px,100% 5px'}}
      aria-valuetext={elapsed+' of '+duration} disabled={!p.duration}
      onChange={e=>p.seek(e.currentTarget.valueAsNumber)}
      onKeyDown={e=>{
        const position=p.audio.current!.currentTime
        if (e.key==='Home') p.seek(0)
        else if (e.key==='End') p.seek(p.duration)
        else if (e.key==='ArrowRight' || e.key==='ArrowUp') p.seek(position+1)
        else if (e.key==='ArrowLeft' || e.key==='ArrowDown') p.seek(position-1)
        else return
        e.preventDefault()
      }}/>
    <span>{duration}</span>
  </div>
}

export function PlayerBar({player:p,song}:Props) {
  return <footer aria-label="Player">
    <div className="wrap">
      <PlaybackRecovery player={p}/>
      <div className="player">
        {song?<button className="track open-player" aria-label={'Open player for '+song.title} onClick={()=>p.expand(true)}>
          <img className="artwork" alt="" src={song.cover??defaultArt}/>
          <span className="playing-label"><strong>{song.title}</strong>
            <span>{displayTime(p.elapsed)} / {displayTime(p.duration)}</span>
          </span><ChevronUp/>
        </button>:<div className="track">
          <span className="cover"><Music2/></span>
          <div><strong>Nothing playing</strong><span>No track selected</span></div>
        </div>}
        <div className="transport">
          <Controls player={p}/>
          <Timeline player={p}/>
        </div>
        <a className="up-next" href="#queue" aria-label="Open queue"><ListMusic/> Queue</a>
      </div>
    </div>
  </footer>
}

export function DetailsDialog({song,updated,close,player,back='Back to player',play}:{
  song:Song,updated:UpdateTrack,close:()=>void,player:Playback,back?:string,play?:()=>void
}) {
  const modal=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=modal.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog className="import-dialog now-details" ref={modal} aria-label="Track details" onCancel={close}>
    <div className="import-top">
      <button className="icon" aria-label={back} onClick={close}><ArrowLeft/></button>
      <strong>{song.title}</strong>
      <button className="icon" aria-label="Close" onClick={close}><X/></button>
    </div>
    <PrivateDetails track={song.artistTrack!} play={play} updated={updated} player={player} close={close}/>
  </dialog>
}

export function FullPlayer({player:p,song,saved,updated,localLyrics}:Props & {localLyrics?:{text:string,edit:()=>void},song:Song,updated:UpdateTrack}) {
  const [sharing,share]=useState<Song>()
  const [feedback,showFeedback]=useState(false)
  const [lyrics,setLyrics]=useState<Song>()
  const [dirty,editing]=useState(false)
  const lyricTrack=lyrics && (dirty?lyrics.artistTrack:song.artistTrack)
  function toggleLyrics() {editing(false);setLyrics(lyrics?undefined:song)}
  const [details,setDetails]=useState<Song>()
  const back=useRef<HTMLButtonElement>(null)
  useEffect(()=>{back.current?.focus({preventScroll:true});window.scrollTo(0,0)},[])
  const artist=song.artistTrack
  return <section className="now-playing" aria-label="Full player">
    <div className="now-heading">
      <button className="icon" ref={back} aria-label="Minimize player" onClick={()=>p.expand(false)}><ArrowLeft/></button>
      <h1>Now playing</h1>
    </div>
    <PlaybackRecovery player={p}/>
    <div className="now-card">
      <img className="sleeve" src={song.cover??defaultArt} alt={'Cover for '+song.title}/>
      <div className="now-panel">
        <div className="now-top">
          <span>{artist?artist.versionName:saved?'On this device':'Shared with you'}</span>
          {artist && <button className="neutral" onClick={()=>setDetails(song)}>Track details</button>}
        </div>
        <div className="now-title"><h2>{song.title}</h2>
          <span>{p.playing?'Playing':'Paused'}</span>
        </div>
        <div className="transport">
          <Timeline player={p}/>
          <Controls player={p} full/>
        </div>
        <div className={'player-links'+(artist?'':' limited')}>
          <a href="#queue" onClick={()=>p.expand(false)}><ListMusic/>Queue</a>
          {!artist && !saved && <button aria-expanded={feedback} onClick={()=>showFeedback(!feedback)}><MessagesSquare/>Leave feedback</button>}
          {localLyrics && <button aria-expanded={!!lyrics} onClick={toggleLyrics}><FileText/>Lyrics</button>}
          {artist && <>
            <button aria-expanded={!!lyrics} onClick={toggleLyrics}><FileText/>Lyrics</button>
            <button onClick={()=>share(song)}><Share2/>Share a version</button>
          </>}
        </div>
      </div>
    </div>
    {!artist && !saved && feedback && <section className="inline-lyrics panel" aria-label="Feedback">
      <Feedback key={song.audio} song={song} player={p} compose/>
    </section>}
    {sharing?.artistTrack && <ShareVersion track={sharing.artistTrack} updated={updated} close={()=>share(undefined)}/>}
    {localLyrics && lyrics && <section className="inline-lyrics panel" aria-label="Lyrics">
      <div className="draft-heading"><h2>Lyrics</h2><button className="neutral" onClick={localLyrics.edit}>Edit lyrics</button></div>
      <div className="verse">{localLyrics.text||'No lyrics available yet'}</div>
    </section>}
    {lyricTrack && <Lyrics inline key={lyricTrack.versionId} track={lyricTrack} onEdit={changed=>{
      if (changed && !dirty) setLyrics(song)
      editing(changed)
    }} close={()=>{editing(false);setLyrics(undefined)}} back="Back to player"/>}
    {details && <DetailsDialog player={p} song={details.audio===song.audio?song:details} updated={updated} close={()=>setDetails(undefined)}/>}
  </section>
}
