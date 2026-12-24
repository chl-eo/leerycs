// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest'
import {capture,support,type Source} from '../src/capture'

afterEach(()=>{
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mock() {
  const mic=vi.fn(),display=vi.fn()
  vi.stubGlobal('isSecureContext',true)
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:mic,getDisplayMedia:display}})
  const close=vi.fn()
  vi.stubGlobal('AudioContext',class {
    resume=async()=>{}
    close=close
  })
  vi.stubGlobal('MediaRecorder',class {})
  const events={live:vi.fn(),finishing:vi.fn(),ready:vi.fn(),failed:vi.fn()}
  return {events,mic,display,close}
}

it('U07 refuses insecure and unsupported sources without requesting devices',()=>{
  const {events,mic,display}=mock()
  vi.stubGlobal('isSecureContext',false)
  for(const source of ['mic','both','window'] as Source[]) {
    expect(support(source)).toMatch(/HTTPS/)
    expect(capture(source,events).closed).toBe(true)
  }
  expect(mic).not.toHaveBeenCalled()
  expect(display).not.toHaveBeenCalled()
  expect(events.live).not.toHaveBeenCalled()
  vi.stubGlobal('isSecureContext',true)
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:mic}})
  expect(support('both')).toContain('unavailable')
  expect(support('mic')).toBe('')
})

it('U07 cancels a pending picker, releases late devices exactly once and never starts the second source',async()=>{
  const {events,mic,display,close}=mock()
  const stop=vi.fn()
  let grant!:(value:unknown)=>void
  const result=new Promise(resolve=>{grant=resolve})
  display.mockReturnValue(result)
  const session=capture('both',events)
  session.cancel()
  session.cancel()
  grant({getTracks:()=>[{stop}]})
  await result
  expect(mic).not.toHaveBeenCalled()
  expect(stop).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
  expect(events.live).not.toHaveBeenCalled()
  expect(events.ready).not.toHaveBeenCalled()
  expect(events.failed).not.toHaveBeenCalled()
})
