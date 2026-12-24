import {Repeat,Repeat1} from 'lucide-react'
import type {Playback} from './usePlayback'

export function RepeatButton({player}:{player:Playback}) {
  const mode=player.repeat
  const label=mode==='all'?'Repeat queue':mode==='one'?'Repeat one':'Repeat off'
  return <button className="icon repeat" aria-label={label} aria-pressed={mode!=='off'}
    title={label} onClick={player.cycleRepeat}>
    {mode==='one'?<Repeat1/>:<Repeat/>}
  </button>
}
