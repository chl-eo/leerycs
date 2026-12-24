import { useEffect, useRef, useState } from 'react'
import { ChevronRight, NotebookPen, Search, X } from 'lucide-react'
import type { Track } from '../shared/audio'
import { searchKey, type Note, type NoteRow } from '../shared/writing'
import { artistSong, type Song } from './usePlayback'
import { defaultArt } from './CoverPhoto'
import { WritingDialog } from './WritingDialog'

type Results={query:string,tracks:string[],notes:string[],failed?:boolean}
type Props={offline?:Note[],listener:boolean,tracks:Track[],notes:NoteRow[],shared:Song[],close:()=>void,
  openSong:(song:Song)=>void,openNote:(id:string)=>void}

export function LibrarySearch({offline,listener,tracks,notes,shared,close,openSong,openNote}:Props) {
  const input=useRef<HTMLInputElement>(null)
  const [text,write]=useState('')
  const [result,setResult]=useState<Results>()
  const [revision,retry]=useState(0)
  const query=searchKey(text)
  useEffect(()=>{input.current?.focus()},[])
  useEffect(()=>{
    if (!query) {setResult(undefined);return}
    if(offline) {
      const matches=(s:string)=>searchKey(s).includes(query)
      setResult({query,tracks:shared.filter(s=>matches(s.title)).map(s=>s.audio),
        notes:offline.filter(n=>matches(n.title)||matches(n.body)).map(n=>n.id)})
      return
    }
    const request=new AbortController()
    async function run() {
      try {
        const endpoint=listener?'/api/listener/shared':'/api/artist/search'
        const response=await fetch(endpoint+'?q='+encodeURIComponent(query),{
          cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(8000)]),
        })
        if (!response.ok) throw Error()
        const data=await response.json()
        if (!request.signal.aborted) setResult({query,
          tracks:listener?data.tracks.map((song:Song)=>song.audio):data.tracks,notes:listener?[]:data.notes})
      } catch {if (!request.signal.aborted) setResult({query,notes:[],tracks:[],failed:true})}
    }
    const timeout=setTimeout(run,130)
    return ()=>{clearTimeout(timeout);request.abort()}
  },[query,listener,revision,tracks,notes,shared,offline])
  // Use only the current authorized catalog, even for a late search response.
  const songs=listener||offline?shared:tracks.map(artistSong)
  const matches=songs.filter(song=>result?.tracks.includes(song.artistTrack?.id??song.audio))
  const drafts=listener?[]:notes.filter(note=>result?.notes.includes(note.id))
  const label=listener?'Search shared tracks':'Search tracks and notes'
  return <WritingDialog title="Search library" back="Back to library" close={close}>
    <div className="search-box">
      <Search/>
      <input ref={input} aria-label={label} placeholder={label} value={text} onChange={e=>write(e.target.value)}/>
      {text && <button className="icon" aria-label="Clear search" onClick={()=>{write('');input.current?.focus()}}><X/></button>}
    </div>
    {!query?<p className="preview-hint">{listener?'Find a shared track by title.':'Search track titles, note titles and draft text.'}</p>:
      result?.query!==query?<p role="status">Searching…</p>:
      result.failed?<div className="details-retry" role="alert">Couldn’t search the library.
        <button onClick={()=>retry(n=>n+1)}>Try again</button></div>:
      !matches.length && !drafts.length?<p role="status">No matches. Try a different word.</p>:<>
        {!!matches.length && <h3 className="result-heading">Tracks</h3>}
        {matches.map(song=><button className="result-row" key={song.audio} onClick={()=>openSong(song)}>
          <img src={song.cover??defaultArt} alt=""/><span>{song.title}</span><ChevronRight/>
        </button>)}
        {!!drafts.length && <h3 className="result-heading">Notebook</h3>}
        {drafts.map(note=><button className="result-row" key={note.id} onClick={()=>openNote(note.id)}>
          <span className="note-symbol"><NotebookPen/></span><span>{note.title}</span><ChevronRight/>
        </button>)}
      </>}
  </WritingDialog>
}
