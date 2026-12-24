import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpFromLine, AudioLines, FileText, Check, ChevronRight, Library, ListMusic, MessagesSquare,
  Mic, Monitor, Music2, NotebookPen, Plus, Search, Star, UserRound, X,
} from 'lucide-react'
import { useService, type Access } from './useService'
import { AccountPanel, Brand, SavedMusic, SignIn, ThemeButton, type Theme } from './Account'
import { AudioImport } from './AudioImport'
import { Recordings, SharedRecordings } from './Recordings'
import { NoteEditor, StarButton, Notebook, NoteRows, type ToggleFavorite } from './Notebook'
import { LibrarySearch } from './LibrarySearch'
import { SavedThread, ArtistThread, ListenerThread } from './Feedback'
import { getPrivate } from './WritingDialog'
import type { Note, NoteRow } from '../shared/writing'
import { DetailsDialog, FullPlayer, PlayerBar } from './Player'
import {useStudio} from './useStudio'
import { savedTracks, type Work } from './device'
import { Studio } from './Studio'
import { OfflineStatus } from './OfflineStatus'
import { UpNext } from './UpNext'
import { artistSong, currentSong, usePlayback, type Song } from './usePlayback'
import type { Track } from '../shared/audio'

const pages = {
  shared: { name:'Shared', title:'Shared with you', icon:Library,
    headline:'No shared music yet.',body:'Tracks the artist shares with you will appear here.' },
  feedback: {name:'Feedback',title:'Feedback',icon:MessagesSquare,
    headline:'No tracks yet.',body:'Listener conversations will appear here by track and version.'},
  thread: { name:'Thread', title:'Thread', icon:MessagesSquare,
    headline:'No conversations yet.',body:'Feedback on shared tracks will appear here.' },
  saved: {name:'Saved',title:'Saved music',icon:Music2},
  library: { name: 'Library', title: 'Your library', icon: Library },
  notebook: { name: 'Notebook', title: 'Notebook', icon: NotebookPen,
    headline: 'A place for the first line.', body: 'Your private drafts and lyric ideas will appear here.' },
  favorites: { name: 'Favorites', title: 'Favorites', icon: Star,
    headline: 'No favorites yet.', body: 'Starred tracks and notes will appear together here.' },
  queue: { name: 'Queue', title: 'Up next', icon: ListMusic,
    headline: 'Your queue is empty.', body: 'Tracks waiting to play will appear here in order.' },
}
type Page = keyof typeof pages
type Panel = 'account' | 'search' | 'add' | 'import' | 'record'
const panelTitle = { account: 'Artist account', search: 'Search library', add: 'Add music', import: 'Import audio', record: 'Record audio' }
const artistPages:Page[]=['library','notebook','favorites','queue','feedback']
const listenerPages:Page[]=['shared','queue','thread']
const savedPages:Page[]=['saved','queue']
const studioPages:Page[]=['saved','notebook','favorites','queue','feedback']

function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ||
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  function toggle() {
    const next = theme === 'light' ? 'dark' : 'light'
    document.documentElement.dataset.theme = next
    setTheme(next)
    try { localStorage.setItem('leerycs.theme', next) } catch { /* session only */ }
  }
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    function sync() {
      if (!document.documentElement.dataset.theme) setTheme(media.matches ? 'dark' : 'light')
    }
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  return { dark: theme === 'dark', toggle }
}

function ShellDialog({ panel, close, select, access, theme }: {
  access:Access;theme:Theme
  panel: Panel; close: () => void; select: (panel: Panel) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const account = panel === 'account'
  return <dialog ref={ref} className={account?'profile-dialog':undefined} aria-labelledby="panel-title"
    onCancel={close} onClick={event => { if (event.target === ref.current) close() }}>
    <div className="panel">
      <div className="panel-content">
        <button className="icon close" aria-label="Close" onClick={close}><X/></button>
        {account ? <AccountPanel access={access} theme={theme} close={close}/> :
          <h2 id="panel-title" aria-live="polite">{panelTitle[panel]}</h2>}
        {panel === 'add' && <>
          <p>Import a track, record a new idea or open a recording from Files.</p>
          <button className="choice" onClick={() => select('import')}><ArrowUpFromLine/>Import audio<ChevronRight/></button>
          <button className="choice" onClick={() => select('record')}><Mic/>Record audio<ChevronRight/></button>
        </>}
      </div>
    </div>
  </dialog>
}

export function App() {
  const theme=useTheme()
  const access=useService()
  const {gate}=access
  if (gate.view!=='online' && gate.view!=='saved') return <SignIn theme={theme} access={access}/>
  return <LibraryShell key={gate.user?.id??'saved'} access={access} theme={theme}/>
}

function LibraryShell({access,theme}:{access:Access,theme:Theme}) {
  const saved=access.gate.view==='saved'
  const listener=access.gate.user?.role==='listener'
  const grant=access.gate.grant
  const studio=useStudio(!listener?grant:undefined)
  const local=saved && !!grant?.studio
  const workspace=local?studio.list?.workspace:undefined
  const allowed=saved?(local?studioPages:savedPages):listener?listenerPages:artistPages
  function currentPage(){return allowed.find(key=>location.hash==='#'+key)??allowed[0]}
  const [page, setPage] = useState(currentPage)
  const [panel, setPanel] = useState<Panel | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const selected = pages[page]
  const [tracks,setTracks]=useState<Track[]>([])
  const [onlineNotes,setNotes]=useState<NoteRow[]>([])
  const notes=local?studio.notes:onlineNotes
  const [requested,requestEdit]=useState<Work>()
  const [nextTitle,setNextTitle]=useState('Untitled 1')
  const [notesFailed,setNotesFailed]=useState(false)
  const [editingNote,editNote]=useState('')
  const [inspecting,inspect]=useState<Song>()
  const [songs,setShared]=useState<Song[]>([])
  const takes=new Map(local?studio.list?.tracks.map(t=>[t.versionId,t]):[])
  const shared=local?songs.map(s=>{
    const t=takes.get(s.versionId!)
    if (!t) return s
    const title=studio.titles.get(t.id)??t.title
    return {...s,title:title+' · '+t.versionName,savedLabel:{title,version:t.versionName}}
  }):songs
  const starredSongs=local?shared.filter(s=>studio.stars.has(takes.get(s.versionId!)?.id??'')):[]
  const owner=access.gate.user?.id??access.gate.grant!.owner
  const player=usePlayback('leerycs.queue.'+(listener?'listener.':'artist.')+owner,saved)
  const [versions,setVersions]=useState<Record<string,Track>>({})
  const song=currentSong(player.song,tracks,shared,versions)
  const selectedSong=currentSong(inspecting,tracks,shared,versions)
  const full=player.expanded && song
  const {expand,restrictTo}=player
  const [failed,setFailed]=useState(false)
  const [revision,refresh]=useState(0)
  const [notice,setNotice]=useState('')
  const starredTracks=tracks.filter(t=>t.starred)
  const starredNotes=notes.filter(n=>n.starred)
  useEffect(()=>{
    const changed=()=>refresh(n=>n+1)
    window.addEventListener('studio-published',changed)
    return ()=>window.removeEventListener('studio-published',changed)
  },[])
  const importing=panel==='import'||panel==='record'
  useEffect(()=>{
    if (!listener || saved) return
    let active=true, pending=false
    async function checkShares() {
      if (pending) return
      pending=true
      try {
        const response=await fetch('/api/listener/shared',{cache:'no-store',signal:AbortSignal.timeout(5000)})
        if (!response.ok) throw Error()
        const songs:Song[]=(await response.json()).tracks
        if (active) {
          restrictTo(songs)
          setShared(songs)
          setFailed(false)
        }
      } catch {if (active) setFailed(true)}
      finally {pending=false}
    }
    void checkShares()
    const interval=setInterval(checkShares,5000)
    window.addEventListener('focus',checkShares)
    return ()=>{active=false;clearInterval(interval);window.removeEventListener('focus',checkShares)}
  },[listener,saved,restrictTo])
  useEffect(()=>{
    if (!saved) return
    let active=true
    let songs:Song[]=[]
    void savedTracks(access.gate.grant!).then(files=>{
      if (!active) return
      songs=files.sort((a,b)=>a.title.localeCompare(b.title) ||
        Number(b.ordinal===b.defaultOrdinal)-Number(a.ordinal===a.defaultOrdinal) || a.ordinal-b.ordinal)
        .map(item=>({versionId:item.versionId,title:item.title+' · '+item.versionName,
          cover:item.cover?URL.createObjectURL(item.cover):undefined,audio:URL.createObjectURL(item.audio)}))
      restrictTo(songs)
      setShared(songs)
    }).catch(()=>{if(active) setFailed(true)})
    return ()=>{active=false;for (const song of songs) {
      URL.revokeObjectURL(song.audio)
      if (song.cover) URL.revokeObjectURL(song.cover)
    }}
  },[saved,owner,restrictTo])
  useEffect(()=>{
    if (listener || saved) return
    let active=true
    let sequence=0
    async function load() {
      const run=++sequence
      void getPrivate<{notes:NoteRow[],nextTitle:string}>('notes').then(data=>{
        if (active && run===sequence) {
          setNotes(data.notes??[])
          setNextTitle(data.nextTitle)
          setNotesFailed(false)
        }
      }).catch(()=>{if(active && run===sequence) setNotesFailed(true)})
      try {
        const response=await fetch('/api/artist/tracks',{cache:'no-store',signal:AbortSignal.timeout(8000)})
        if (!response.ok) throw Error()
        const result=await response.json()
        if (active && run===sequence) {
          const items:Track[]=result.versions??result.tracks??[]
          restrictTo(items.map(artistSong))
          setVersions(Object.fromEntries(items.map(item=>[item.versionId,item])))
          setTracks(result.tracks??[])
          setFailed(false)
        }
      } catch {if(active && run===sequence) setFailed(true)}
    }
    void load()
    window.addEventListener('focus',load)
    return ()=>{active=false;window.removeEventListener('focus',load)}
  },[page,listener,saved,revision,restrictTo])
  useEffect(()=>{
    if (!notice) return
    const timer=setTimeout(()=>setNotice(''),4500)
    return ()=>clearTimeout(timer)
  },[notice])
  const toggle:ToggleFavorite=async(kind,id,starred)=>{
    try {
      if (saved) return await studio.toggle(kind,id,starred)
      const response=await fetch('/api/artist/'+kind+'/'+id+'/favorite',{
        method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({starred}),
        signal:AbortSignal.timeout(10000),
      })
      if (!response.ok) throw Error()
      if (kind==='tracks') setTracks(items=>items.map(t=>t.id===id?{...t,starred:Number(starred)}:t))
      else setNotes(items=>items.map(n=>n.id===id?{...n,starred:Number(starred)}:n))
      refresh(n=>n+1)
    } catch {setNotice('Couldn’t update Favorites. Please try again.')}
  }
  function editSaved(song:Song) {
    const track=takes.get(song.versionId!)
    if (!track || !studio.list?.lyrics) return
    const {versionId,title}=track
    const lyrics=studio.list.lyrics[versionId]??''
    requestEdit(studio.work.find(w=>w.id===versionId)??{
      owner,id:versionId,token:'',title,lyrics,base:{versionId,title,lyrics}
    })
  }
  function savedActions(song:Song) {
    const track=takes.get(song.versionId!)
    if(!local || !track) return null
    return <>
      {workspace && <StarButton item={{id:track.id,title:song.title,starred:Number(studio.stars.has(track.id))}} kind="tracks" toggle={toggle}/>}
      {studio.list?.lyrics && <button className="icon saved-lyrics" title="Lyrics" aria-label={'Lyrics for '+song.title}
        onClick={()=>editSaved(song)}><FileText/></button>}
    </>
  }
  function noteSaved(note:Note,track?:Track) {
    editNote('')
    setPanel(null)
    expand(false)
    const {id,title,trackId,starred}=note
    if (!saved) setNotes(items=>[{id,title,trackId,starred,excerpt:note.body.slice(0,120)},...items.filter(n=>n.id!==id)])
    if (!saved) refresh(n=>n+1)
    if (track) inspect(artistSong(track))
    else {
      if (page!=='notebook') location.hash='notebook'
      setNotice(saved?'Note saved · Pending sync in Offline Studio':'Note Saved!')
    }
  }
  function imported(track:Track) {
    expand(false)
    setPanel(null)
    setTracks(previous=>[track,...previous.filter(t=>t.id!==track.id)])
    setNotice('Imported “'+track.title+'” privately.')
    refresh(n=>n+1)
    if(page!=='library') window.location.hash='library'
  }
  function updated(items:Track[],notice?:string,destination?:'library') {
    if (destination) {
      inspect(undefined)
      setPanel(null)
      expand(false)
      if (page!=='library') location.hash='library'
      refresh(n=>n+1)
    }
    if (notice) setNotice(notice)
    const first=items[0]
    if (!first) return
    setVersions(previous=>({...previous,...Object.fromEntries(items.map(item=>[item.versionId,item]))}))
    const main=items.find(item=>item.ordinal===item.defaultOrdinal)
    setTracks(previous=>previous.map(track=>track.id===first.id?(main??{...track,title:first.title}):track))
    if (!destination) refresh(n=>n+1)
  }
  useEffect(() => {
    const change = () => { expand(false); setPanel(null); setPage(currentPage()); heading.current?.focus() }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => { document.title = (player.expanded?'Now playing':selected.title) + ' · leerycs' }, [selected,player.expanded])

  return <>
    <audio ref={player.audio} aria-label="Music playback" preload="metadata"/>
    <a className="skip" href="#content" onClick={event => { event.preventDefault(); if (full) document.querySelector<HTMLElement>('.now-heading button')?.focus(); else heading.current?.focus() }}>Skip to content</a>
    <header onClick={e=>{if ((e.target as Element).closest('a')) expand(false)}}>
      <div className="wrap top">
        <Brand home={allowed[0]}/>
        <nav aria-label="Main">
          {allowed.map(key => {
            const {name,icon:Icon}=pages[key]
            return (
              <a key={key} href={'#' + key} aria-current={!full && key === page ? 'page' : undefined}>
              <Icon/>{name}
            </a>)})}
        </nav>
        <div className="tools">
          {(!saved || local) && <button className="icon" aria-label="Search library" onClick={() => setPanel('search')}><Search/></button>}
          <ThemeButton theme={theme}/>
          {!saved && !listener && <button className="add" aria-label="Add music" onClick={() => setPanel('add')}><Plus/><span>Add music</span></button>}
          <button className="icon avatar" aria-label={listener?'Listener account':'Artist account'} onClick={() => setPanel('account')}><UserRound/></button>
        </div>
      </div>
    </header>
    <main className="wrap" id="content">
      {full && notice && <div role="status" className="import-notice note-toast">{notice}</div>}
      {full && <FullPlayer player={player} song={full} saved={saved} updated={updated}
        localLyrics={local && studio.list?.lyrics && full.versionId?{text:studio.lyrics[full.versionId]??'',edit:()=>editSaved(full)}:undefined}/>}
      <div className="library-page" hidden={!!full}>
      <div className="page-heading" key={page}>
        <div><h1 ref={heading} tabIndex={-1}>{selected.title}</h1>
          {page==='library' && !failed && <small className="library-size" title="Original audio across all versions · 5 GB planning target">
            {(Object.values(versions).reduce((n,t)=>n+t.bytes,0)/1_000_000).toLocaleString('en',{maximumFractionDigits:2})} MB / 5 GB
          </small>}
        </div>
        <span role="status" className="status">
          <Check/>{saved?'On this device':'Local service online'}
        </span>
      </div>
      {!listener && access.gate.grant && <OfflineStatus grant={access.gate.grant} online={!saved} revision={revision}
        visible={!full && (page==='library' || page==='saved')}/>}
      {!listener && access.gate.grant?.studio && !full && (page==='library'||page==='saved') &&
        <Studio state={studio} grant={access.gate.grant} player={player} online={!saved} refresh={()=>refresh(n=>n+1)}/>}
      {notice && <div className={(notice==='Note Saved!'||notice==='Stopped Sharing')?'import-notice note-toast':'import-notice'} role="status"><Check/>{notice}</div>}
      {!listener && !saved && ((failed && page==='favorites') || (notesFailed && (page==='notebook'||page==='favorites'))) &&
        <section role="alert" className="recovery">Couldn’t refresh the list.<button onClick={()=>refresh(n=>n+1)}>Try again</button></section>}
      {full ? null : page==='queue' ? <UpNext player={player} song={song} choices={listener||saved?shared:tracks.map(artistSong)}
        failed={failed} offline={saved}/> : page==='saved' ? <SavedMusic access={access} player={player} tracks={shared} failed={failed} actions={savedActions}/>
        : local && !workspace ? <section className="empty"><p>{studio.failed?'Couldn’t read device storage.':studio.list?'Sign in at home to finish syncing Offline Studio.':'Opening Offline Studio…'}</p></section>
        : page === 'library' ? <>
        {failed && <section role="alert" className="recovery">
          <p>Couldn’t refresh your recordings.</p><button onClick={()=>refresh(n=>n+1)}>Try again</button>
        </section>}
        {tracks.length ? <Recordings tracks={tracks} updated={updated} player={player} toggle={toggle} hideFeedback/> : !failed && <section className="hero" aria-labelledby="empty-title">
          <div className="hero-content">
            <AudioLines className="sound" aria-hidden="true"/>
            <h2 id="empty-title">Room for every take.</h2>
            <p>Your library is empty. Import a track or record a new idea to get started.</p>
            <div className="actions">
              <button onClick={() => setPanel('import')}><ArrowUpFromLine/>Import audio</button>
              <button onClick={() => setPanel('record')}><Mic/>Record audio</button>
            </div>
          </div>
        </section>}
        <p className="privacy"><Monitor/>Private library</p>
      </> : page==='notebook' ? <Notebook notes={notes} open={editNote} toggle={toggle}/>
        : page==='favorites' && (starredSongs.length>0||starredTracks.length>0||starredNotes.length>0) ? <div className="favorites">
          {!!starredSongs.length && <><h2>Tracks</h2><SharedRecordings songs={starredSongs} player={player} saved actions={savedActions}/></>}
          {!!starredTracks.length && <><h2>Tracks</h2><Recordings tracks={starredTracks} updated={updated} player={player} toggle={toggle}/></>}
          {!!starredNotes.length && <><h2>Notebook</h2><NoteRows notes={starredNotes} open={editNote} toggle={toggle}/></>}
        </div> : page==='shared' && failed ? <p role="alert">Couldn’t refresh shared recordings. Retrying…</p>
        : page==='feedback' && workspace && takes.size>0 ? <SavedThread player={player}
            takes={[...takes.values()].map(t=>({...t,title:studio.titles.get(t.id)??t.title}))}
            archive={{songs:shared,messages:workspace.feedback}}/>
        : page==='feedback' && failed ? <p role="alert">Couldn’t load tracks. <button onClick={()=>refresh(n=>n+1)}>Retry</button></p>
        : page==='feedback' && tracks.length>0 ? <ArtistThread tracks={tracks} versions={Object.values(versions)} player={player}/>
        : page==='thread' && shared.length && !failed ? <ListenerThread songs={shared} player={player}/>
        : page==='shared' && shared.length ? <SharedRecordings songs={shared} player={player}/>
        : 'headline' in selected && <section className="empty">
        <selected.icon aria-hidden="true"/>
        <h2>{selected.headline}</h2><p>{selected.body}</p>
        {page!==allowed[0] && <a href={'#'+allowed[0]}>Back to {listener?'shared tracks':'library'} <ChevronRight/></a>}
      </section>}
      </div>
    </main>
    {!full && <PlayerBar player={player} song={song} saved={saved}/>}
    {importing && access.gate.user?.role==='artist' ?
      <AudioImport owner={access.gate.user.id} record={panel==='record'} close={()=>setPanel(null)} onPreview={player.pause}
        complete={imported} back={()=>setPanel('add')}/> :
      panel==='search' ? <LibrarySearch offline={saved?studio.notes:undefined} listener={listener} shared={failed?[]:shared} notes={notes} tracks={tracks}
        close={()=>setPanel(null)} openNote={editNote}
        openSong={item=>{if(listener||saved){setPanel(null);player.open(item)}else inspect(item)}}/> :
      panel && <ShellDialog panel={panel} access={access} theme={theme} close={() => setPanel(null)} select={setPanel}/>}
    {requested && local && <Studio grant={grant!} state={studio} player={player} online={false} refresh={studio.reload}
      request={requested} done={()=>{requestEdit(undefined);setNotice('')}}/>}
    {editingNote && (!saved || workspace) && !listener && <NoteEditor key={editingNote} id={editingNote} tracks={tracks}
      nextTitle={local?studio.unique(''):nextTitle}
      offline={local?{save:studio.save,note:studio.notes.find(n=>n.id===editingNote),
        linked:studio.titles.get(studio.notes.find(n=>n.id===editingNote)?.trackId??'')}:undefined}
      close={()=>editNote('')} complete={noteSaved}/>}
    {selectedSong && !saved && !listener && <DetailsDialog song={selectedSong} player={player} updated={updated}
      close={()=>inspect(undefined)} back={panel==='search'?'Back to search':'Back to notebook'}
      play={()=>{inspect(undefined);setPanel(null);player.open(selectedSong)}}/>}
  </>
}
