import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Track } from '../shared/audio'
import { artwork, defaultArt, versionPath } from './CoverPhoto'

import { emptyOrder, entry, move, readOrder, reconcile, shuffle, type Entry, type Order } from './queue'

export type Song={savedLabel?:{title:string,version:string},versionId?:string,audio:string,title:string,cover?:string,artistTrack?:Track}

export function artistSong(track:Track):Song {
  return {audio:versionPath(track)+'/audio',title:track.title,cover:artwork(track),artistTrack:track}
}

export function previousAction(seconds:number,hasHistory:boolean) {
  return seconds>3 || !hasHistory?'restart':'history'
}

export function seekPosition(seconds:number,duration:number) {
  if (!Number.isFinite(seconds) || !Number.isFinite(duration) || duration<=0) return 0
  return Math.min(Math.max(0,seconds),duration)
}

const initial={playing:false,elapsed:0,duration:0,error:''}
const unavailable='Couldn’t play this recording. Check your connection or try another file.'

export function songKey(song:Song) {
  return song.artistTrack?.versionId??song.versionId??(song.audio.split('/').at(-2) || song.audio)
}

export function usePlayback(storageKey='',offline=false) {
  const audio=useRef<HTMLAudioElement>(null)
  const attempt=useRef(0)
  const current=useRef<Song|undefined>(undefined)
  const [song,setSong]=useState<Song>()
  const [expanded,expand]=useState(false)
  const [state,setState]=useState(initial)
  const [notice,announce]=useState('')
  const [repeat,setRepeat]=useState<'off'|'all'|'one'>('off')
  const cycleRepeat=()=>setRepeat(mode=>mode==='off'?'all':mode==='all'?'one':'off')
  const [order,setOrder]=useState(emptyOrder)
  // Media callbacks and rapid button presses always see the latest order.
  const live=useRef(order)
  const catalog=useRef(new Map<string,Song>())
  const ready=useRef(false)
  const restoreTime=useRef(0)
  const direction=useRef<'next'|'previous'|null>(null)
  const restart=useRef<Entry|undefined>(undefined)
  const [storageError,setStorageError]=useState(false)

  const commit=useCallback((next:Order)=>{
    live.current=next
    setOrder(next)
    if (!storageKey || !ready.current) return
    try {localStorage.setItem(storageKey,JSON.stringify(next))}
    catch {setStorageError(true)}
  },[storageKey])

  const pause=useCallback(()=>{
    attempt.current++
    audio.current?.pause()
  },[])

  const select=useCallback((next:Song|undefined,position=0)=>{
    const media=audio.current!
    pause()
    current.current=next
    setSong(next)
    setState(initial)
    restoreTime.current=position
    if (next) media.src=next.audio
    else {media.removeAttribute('src');expand(false)}
    media.load()
  },[pause])

  const restrictTo=useCallback((songs:Song[])=>{
    catalog.current=new Map(songs.map(item=>[songKey(item),item]))
    const first=!ready.current
    const before=first && storageKey?readOrder(storageKey):live.current
    ready.current=true
    const next=reconcile(before,new Set(catalog.current.keys()),offline)
    if (before.current!==next.current || before.upcoming.length!==next.upcoming.length)
      announce('Removed a recording that is no longer available.')
    if (first || next.current!==before.current || next.upcoming.length!==before.upcoming.length ||
        next.history.length!==before.history.length) commit(next)
    const active=next.current && catalog.current.get(next.current.key)
    if (active?.audio!==current.current?.audio) {
      direction.current=null
      select(active,next.elapsed)
    }
  },[storageKey,offline,commit,select])

  function load(next:Song,item=entry(songKey(next)),mode:'next'|'previous'|null=null) {
    catalog.current.set(item.key,next)
    const q=live.current
    const heard=q.current && q.heard?q.current:undefined
    const history=mode==='previous'?q.history.filter(row=>row.id!==item.id):
      heard?[...q.history,heard].slice(-200):q.history
    const upcoming=q.upcoming.filter(row=>row.id!==item.id)
    if (mode==='next' && repeat==='all' && heard && catalog.current.has(heard.key)) {
      upcoming.push(entry(heard.key))
    }
    commit({current:item,upcoming,history,elapsed:0,heard:false})
    direction.current=mode
    select(next)
  }

  function advance(back=false) {
    const q=live.current
    const available=(item:Entry)=>catalog.current.has(item.key)
    const next=back?q.history.findLast(available):q.upcoming.find(available)
    if (!next) return false
    if (!back && q.upcoming[0]!==next) announce('Skipped unsaved audio. Its place is kept for reconnection.')
    load(catalog.current.get(next.key)!,next,back?'previous':'next')
    void resume()
    return true
  }

  function failure() {
    const mode=direction.current
    direction.current=null
    if (mode && advance(mode==='previous')) {
      announce('Skipped an unavailable recording.')
      return
    }
    // If every prior file disappeared since it was heard, Previous still
    // has the same restart behavior as an empty history.
    const fallback=restart.current
    if (mode==='previous' && fallback && catalog.current.has(fallback.key)) {
      load(catalog.current.get(fallback.key)!,fallback)
      announce('Previous recording unavailable. Restarted the current song.')
      void resume()
      return
    }
    setState(s=>({...s,playing:false,error:unavailable}))
  }

  async function resume() {
    const media=audio.current!
    if (!current.current) return
    const id=++attempt.current
    setState(s=>({...s,error:''}))
    // A new src is authorized by the streaming route. Buffered listener
    // audio could otherwise resume without a fresh request to the computer.
    const url=current.current.audio
    if (url.startsWith('/api/listener/shared/') && media.readyState>0) {
      try {
        const response=await fetch(url,{method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(5000)})
        if (id!==attempt.current) return
        if (response.status===404 || response.status===403) {
          restrictTo([...catalog.current.values()].filter(item=>item.audio!==url))
          advance()
          return
        }
        if (!response.ok) throw Error()
      } catch {
        if (id===attempt.current) setState(s=>({...s,playing:false,error:'Couldn’t check playback access. Reconnect and try again.'}))
        return
      }
    }
    if (media.error) media.load()
    if (media.ended) media.currentTime=0
    try {
      await media.play()
    } catch (error) {
      if (id!==attempt.current) return
      media.pause()
      if (error instanceof DOMException && error.name==='NotAllowedError') {
        direction.current=null
        setState(s=>({...s,playing:false,error:'Your browser paused playback. Tap Retry to play.'}))
      } else failure()
    }
  }

  const handleFailure=useEffectEvent(failure)
  const ended=useEffectEvent(()=>{
    if (repeat==='one' || (!advance() && repeat==='all')) {
      if (!current.current) return
      audio.current!.currentTime=0
      void resume()
    }
  })
  useEffect(()=>{
    const media=audio.current!
    const matches=()=>!!current.current && media.getAttribute('src')===current.current.audio &&
      (!media.currentSrc || media.currentSrc===media.src)
    function sync(event:Event) {
      if (!matches()) return
      const duration=Number.isFinite(media.duration)?media.duration:0
      if (event.type==='loadedmetadata' && restoreTime.current) {
        media.currentTime=Math.min(restoreTime.current,duration)
        restoreTime.current=0
      }
      const elapsed=seekPosition(media.currentTime,duration)
      if (duration && !restoreTime.current && (Math.floor(live.current.elapsed)!==Math.floor(elapsed) ||
          event.type==='pause' || event.type==='seeked')) commit({...live.current,elapsed})
      setState(s=>({...s,duration,elapsed,playing:!media.paused && !media.ended && !media.error}))
      if (event.type==='ended' && media.ended && live.current.heard) ended()
    }
    function playing(event:Event) {
      if (!matches() || media.paused || media.ended) return
      direction.current=null
      if (!live.current.heard) commit({...live.current,heard:true})
      setState(s=>({...s,error:''}))
      sync(event)
    }
    function fail() {
      if (matches() && media.error) handleFailure()
    }
    const events=['loadedmetadata','durationchange','timeupdate','seeking','seeked','play','pause','ended']
    for (const event of events) media.addEventListener(event,sync)
    media.addEventListener('playing',playing)
    media.addEventListener('error',fail)
    return ()=>{
      attempt.current++
      for (const event of events) media.removeEventListener(event,sync)
      media.removeEventListener('playing',playing)
      media.removeEventListener('error',fail)
      if (media.hasAttribute('src')) {
        media.pause()
        media.removeAttribute('src')
        media.load()
      }
    }
  },[commit])

  function setUpcoming(upcoming:Entry[]) {commit({...live.current,upcoming})}
  function add(item:Song) {
    const key=songKey(item)
    catalog.current.set(key,item)
    setUpcoming([...live.current.upcoming,entry(key)])
  }
  function open(next:Song,library?:Song[]) {
    if (library) setUpcoming(library.slice(1).map(item=>entry(songKey(item))))
    if (next.audio!==current.current?.audio || library) load(next)
    expand(true)
    if (audio.current!.paused) void resume()
  }
  function jump(target:Song,seconds:number) {
    if (target.audio!==current.current?.audio) load(target)
    const media=audio.current!
    if (media.readyState>=1) seek(seconds)
    else restoreTime.current=seconds
    expand(true)
    if (media.paused) void resume()
  }
  function seek(seconds:number) {
    const media=audio.current!
    if (!Number.isFinite(media.duration)) return
    media.currentTime=seekPosition(seconds,media.duration)
    setState(s=>({...s,elapsed:media.currentTime}))
  }
  function previous() {
    restart.current=live.current.heard?live.current.current:undefined
    if (previousAction(audio.current!.currentTime,!!live.current.history.length)==='restart' || !advance(true)) seek(0)
  }

  const queue=order.upcoming.map(item=>({...item,song:catalog.current.get(item.key)}))
  const next=queue.some(item=>item.song)?()=>advance():undefined
  return {audio,song,expanded,expand,...state,open,load,pause,previous,next,seek,jump,resume,restrictTo,
    repeat,cycleRepeat,queue,add,storageError,notice,announce,unavailableCurrent:!!order.current && !song,
    remove:(id:string)=>setUpcoming(live.current.upcoming.filter(item=>item.id!==id)),
    reorder:(id:string,index:number)=>setUpcoming(move(live.current.upcoming,id,index)),
    shuffle:()=>setUpcoming(shuffle(live.current.upcoming)),
    toggle:()=>!current.current?next?.():audio.current?.paused?void resume():pause()}
}

export type Playback=ReturnType<typeof usePlayback>

export function currentSong(song:Song|undefined,tracks:Track[],shared:Song[],versions:Record<string,Track>) {
  if (!song) return
  const pinned=song.artistTrack
  if (pinned) {
    const main=tracks.find(item=>item.id===pinned.id)
    if (main?.versionId===pinned.versionId) return artistSong(main)
    const version=versions[pinned.versionId]??pinned
    return artistSong({...version,title:main?.title??version.title,defaultOrdinal:main?.ordinal??version.defaultOrdinal})
  }
  return shared.find(item=>item.audio===song.audio)??{...song,cover:song.cover??defaultArt}
}
