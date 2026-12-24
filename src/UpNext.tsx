import { RepeatButton } from './RepeatButton'
import { useEffect,useRef, useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, ListMusic, Play, Plus, Shuffle, X } from 'lucide-react'
import { defaultArt } from './CoverPhoto'
import type { Playback, Song } from './usePlayback'
import './queue.css'

function Label({song,sub}:{song?:Song,sub?:string}) {
  return <div className="queue-label">
    {song?<img className="artwork" src={song.cover??defaultArt} alt=""/>:<ListMusic/>}
    <div><strong>{song?.title??'Unavailable offline'}</strong>
      <small>{[sub,song?.artistTrack?.versionName].filter(Boolean).join(' · ')}</small>
    </div>
  </div>
}

type Props={player:Playback,song?:Song,choices:Song[],failed:boolean,offline:boolean}

export function UpNext({player:p,song,choices,failed,offline}:Props) {
  const picker=useRef<HTMLDialogElement>(null)
  const [message,say]=useState('')
  useEffect(()=>{
    if (!message.startsWith('Added ')) return
    const timer=setTimeout(()=>say(''),2000)
    return ()=>clearTimeout(timer)
  },[message])
  const [drag,setDrag]=useState('')
  const [target,setTarget]=useState('')
  const items=p.queue
  function move(id:string,index:number) {
    const row=items.find(item=>item.id===id)
    if (!row || !items[index]) return
    p.reorder(id,index)
    say((row.song?.title??'Recording')+' moved to position '+(index+1)+' of '+items.length+'.')
  }
  function reset() {setDrag('');setTarget('')}
  return <section className="queue" aria-label="Playback queue">
    {(song || p.unavailableCurrent) && <div className="queue-now">
      <Label song={song} sub={song?p.playing?'Playing':'Paused':'Reconnect to listen'}/>
      {song && <button className="neutral" onClick={()=>p.expand(true)}>Open player</button>}
    </div>}
    <div className="queue-tools">
      <button className="neutral" disabled={items.length<2} onClick={()=>{p.shuffle();say('Upcoming tracks shuffled.')}}><Shuffle/>Shuffle</button>
      <RepeatButton player={p}/>
      <button className="neutral" disabled={!choices.length} onClick={()=>{say('');picker.current?.showModal()}}><Plus/>Add track</button>
      {!song && p.next && <button className="solid" onClick={p.next}><Play/>Play queue</button>}
    </div>
    {failed && <p role="alert">Couldn’t refresh the list of available tracks.</p>}
    {p.storageError && <p role="alert">This browser couldn’t save the queue. You can still play it here.</p>}
    <p className="queue-status" aria-live="polite">{message}</p>
    {!items.length?<div className="empty">
      <ListMusic/><h2>Your queue is empty.</h2>
      <p>{choices.length?'Choose Add track to line up your next song.':'Available recordings can be added here.'}</p>
    </div>:<ol aria-label="Upcoming tracks">
      {items.map(({id,song:item},index)=>{
        const name=(item?.title??'Unavailable offline')+', position '+(index+1)
        return <li key={id} data-entry={id} className={drag===id?'dragging':target===id?'drop-target':''}>
          <span className="grip" title="Drag to reorder" aria-hidden="true"
            onPointerDown={event=>{
              if (!event.isPrimary || event.button!==0) return
              event.currentTarget.setPointerCapture(event.pointerId)
              setDrag(id)
            }}
            onPointerMove={event=>{
              if (drag!==id) return
              const {clientX:x,clientY:y}=event
              const row=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-entry]')
              setTarget(row?.dataset.entry??'')
              if (y<60 || y>innerHeight-135) window.scrollBy(0,y<60?-16:16)
            }}
            onPointerUp={()=>{if(drag===id && target!==id) move(id,items.findIndex(row=>row.id===target));reset()}}
            onLostPointerCapture={reset} onPointerCancel={reset}><GripVertical/></span>
          <Label song={item} sub={item?String(index+1).padStart(2,'0'):offline?'Place saved for reconnection':''}/>
          <div className="queue-actions">
            <button className="icon" aria-label={'Move up '+name} aria-disabled={!index} title="Move up"
              onClick={()=>move(id,index-1)}><ArrowUp/></button>
            <button className="icon" aria-label={'Move down '+name} aria-disabled={index===items.length-1} title="Move down"
              onClick={()=>move(id,index+1)}><ArrowDown/></button>
            <button className="icon" aria-label={'Remove '+name} title="Remove"
              onClick={()=>{p.remove(id);say('Removed '+name+'.')}}><X/></button>
          </div>
        </li>
      })}
    </ol>}
    <dialog ref={picker} className="import-dialog" aria-label="Add track">
      <div className="panel import-panel">
        <div className="queue-heading"><h2>Add track</h2>
          <button className="icon" aria-label="Close" onClick={()=>picker.current?.close()}><X/></button>
        </div>
        <p className="queue-status" role="status">{message.startsWith('Added ')?message:'Choose as many tracks as you like.'}</p>
        {choices.map(choice=><button className="queue-choice" key={choice.audio} onClick={()=>{
          p.add(choice)
          say('Added '+choice.title+' at position '+(items.length+1)+'.')
        }}><Label song={choice}/><Plus/></button>)}
        <div className="import-actions"><button className="neutral" onClick={()=>picker.current?.close()}>Done</button></div>
      </div>
    </dialog>
  </section>
}
