// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Recording } from '../trial/client/Recording'

afterEach(()=>{
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator,'mediaDevices')
})

it('locks capture until trust and confirmation, logs mic permission denial',async()=>{
  const mic=vi.fn().mockRejectedValue(new DOMException('Denied','NotAllowedError'))
  Object.defineProperty(navigator,'mediaDevices',{ value:{ getUserMedia:mic }, configurable:true })
  vi.stubGlobal('MediaRecorder',class {})
  const user=userEvent.setup()
  const log=vi.fn()
  const {rerender}=render(<Recording trusted={false} log={log}/>)
  const record=screen.getByRole('button',{name:'Record'})
  expect(record).toBeDisabled()
  rerender(<Recording trusted={true} log={log}/>)
  expect(record).toBeDisabled()
  expect(mic).not.toHaveBeenCalled()
  await user.click(screen.getByRole('checkbox'))
  await user.click(record)
  expect(mic).toHaveBeenCalledWith({audio:true})
  expect(log).toHaveBeenCalledWith(expect.stringContaining('NotAllowedError'))
  expect(record).toBeEnabled()
})

it('releases capture when the chosen window provides no sound',async()=>{
  const stop=vi.fn()
  const display=vi.fn().mockResolvedValue({getTracks:()=>[{stop}],getAudioTracks:()=>[]})
  Object.defineProperty(navigator,'mediaDevices',{ value:{ getDisplayMedia:display }, configurable:true })
  vi.stubGlobal('MediaRecorder',class {})
  const user=userEvent.setup()
  render(<Recording trusted={true} log={vi.fn()}/>)
  await user.click(screen.getByRole('checkbox'))
  await user.selectOptions(screen.getByRole('combobox'),'Window sound')
  await user.click(screen.getByRole('button',{name:'Record'}))
  expect(display).toHaveBeenCalledWith({video:true,audio:true})
  expect(stop).toHaveBeenCalledOnce()
  expect(screen.getByRole('status')).toHaveTextContent('No window sound')
})
