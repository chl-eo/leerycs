// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, expect,it,vi } from 'vitest'
import { cleanup,fireEvent,render,screen } from '@testing-library/react'
import { PlayerBar } from '../src/Player'
import { previousAction,seekPosition,usePlayback } from '../src/usePlayback'

afterEach(()=>{cleanup();vi.restoreAllMocks()})

it('U03 uses listening history through exactly three seconds, otherwise restarts',()=>{
  expect(previousAction(0,true)).toBe('history')
  expect(previousAction(3,true)).toBe('history')
  expect(previousAction(3.1,true)).toBe('restart')
  expect(previousAction(1,false)).toBe('restart')
  expect(seekPosition(-1,60)).toBe(0)
  expect(seekPosition(61,60)).toBe(60)
  expect(seekPosition(8,NaN)).toBe(0)
})

function Harness() {
  const player=usePlayback()
  return <>
    <audio ref={player.audio}/>
    {['A','B','C'].map(title=><button key={title} onClick={()=>player.open({title,audio:'/'+title})}>{title}</button>)}
    <PlayerBar player={player} song={player.song} saved={false}/>
  </>
}

it('U03 disables Next, ignores stale play failures and uses actual played history',async()=>{
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{})
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
  let rejectOld!:(error:Error)=>void
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
    .mockImplementationOnce(()=>new Promise<void>((_,reject)=>{rejectOld=reject}))
  const view=render(<Harness/>)
  const media=view.container.querySelector('audio')!
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}))
  click('A')
  click('B')
  Object.defineProperty(media,'paused',{configurable:true,value:false})
  Object.defineProperty(media,'duration',{value:15})
  fireEvent.playing(media)
  rejectOld(new DOMException('blocked','NotAllowedError'))
  await Promise.resolve()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByLabelText('Next track')).toBeDisabled()
  click('Previous track')
  expect(media.getAttribute('src')).toBe('/B')
  click('C')
  fireEvent.playing(media)
  fireEvent.ended(media)
  expect(screen.getByLabelText('Pause')).toBeEnabled()
  media.currentTime=3.1
  click('Previous track')
  expect(media.currentTime).toBe(0)
  expect(media.getAttribute('src')).toBe('/C')
  media.currentTime=3
  click('Previous track')
  expect(media.getAttribute('src')).toBe('/B')
  Object.defineProperty(media,'paused',{value:true})
  Object.defineProperty(media,'ended',{value:true})
  media.currentTime=15
  fireEvent.ended(media)
  expect(screen.getByLabelText('Play')).toBeEnabled()
  expect(screen.getByLabelText('Seek')).toHaveValue('15')
  expect(screen.getByLabelText('Next track')).toBeDisabled()
})

it('U03 pauses on blocked automatic advance, ignores late ended events and retries the same entry',async()=>{
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{})
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
  const play=vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
    .mockResolvedValueOnce(undefined).mockRejectedValueOnce(new DOMException('blocked','NotAllowedError'))
  function WithQueue() {
    const p=usePlayback()
    return <>
      <audio ref={p.audio}/>
      <button onClick={()=>{
        p.open({title:'P',audio:'/P'})
        p.add({title:'A',audio:'/A'})
        p.add({title:'B',audio:'/B'})
      }}>Start</button>
      <PlayerBar player={p} song={p.song} saved={false}/>
    </>
  }
  const media=render(<WithQueue/>).container.querySelector('audio')!
  const press=(name:string)=>fireEvent.click(screen.getByRole('button',{name}))
  press('Start')
  Object.defineProperty(media,'paused',{configurable:true,value:false})
  fireEvent.playing(media)
  Object.defineProperty(media,'ended',{configurable:true,value:true})
  Object.defineProperty(media,'paused',{configurable:true,value:true})
  fireEvent.ended(media)
  fireEvent.ended(media)
  expect(await screen.findByRole('alert')).toHaveTextContent('Retry')
  expect(media.getAttribute('src')).toBe('/A')
  expect(screen.getByLabelText('Play')).toBeEnabled()
  expect(play).toHaveBeenCalledTimes(2)
  Object.defineProperty(media,'ended',{value:false})
  press('Retry')
  expect(media.getAttribute('src')).toBe('/A')
  expect(play).toHaveBeenCalledTimes(3)
  press('Next track')
  expect(media.getAttribute('src')).toBe('/B')
  expect(screen.getByLabelText('Next track')).toBeDisabled()
})

