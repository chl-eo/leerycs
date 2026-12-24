import { formats } from '../shared/audio'

export type Source='mic'|'window'|'both'
export type Input={name:string,meter:AnalyserNode}
export type Capture={stop:()=>void,cancel:()=>void,readonly closed:boolean}
type Events={
  live:(inputs:Input[],limit:number)=>void
  finishing:()=>void
  ready:(file:File)=>void
  failed:(reason:string)=>void
}

export function support(source:Source) {
  if (!window.isSecureContext) return 'Open the trusted HTTPS address or use the local computer shortcut to record.'
  if (!window.AudioContext || !window.MediaRecorder) return 'Recording is unavailable in this browser.'
  if (source!=='mic' && !navigator.mediaDevices?.getDisplayMedia)
    return 'Window audio is unavailable here. Try Microphone or open a recording from Files.'
  if (source!=='window' && !navigator.mediaDevices?.getUserMedia)
    return 'Microphone access is unavailable here. Try a different source or open a recording from Files.'
  return ''
}

// The imported original and the user's export are the same mono PCM file.
// Browser-specific recording containers stay in memory only.
export function wave(buffer:AudioBuffer) {
  const size=44+buffer.length*2
  if (!buffer.length || size>formats.wav.limit) throw Error('Invalid recording length')
  const data=new DataView(new ArrayBuffer(size))
  function label(at:number,text:string) {
    for(let i=0;i<text.length;i++) data.setUint8(at+i,text.charCodeAt(i))
  }
  label(0,'RIFF')
  data.setUint32(4,size-8,true)
  label(8,'WAVEfmt ')
  data.setUint32(16,16,true)
  data.setUint16(20,1,true)
  data.setUint16(22,1,true)
  data.setUint32(24,buffer.sampleRate,true)
  data.setUint32(28,buffer.sampleRate*2,true)
  data.setUint16(32,2,true)
  data.setUint16(34,16,true)
  label(36,'data')
  data.setUint32(40,size-44,true)
  const channels=Array.from({length:buffer.numberOfChannels},(_,index)=>buffer.getChannelData(index))
  for(let i=0;i<buffer.length;i++) {
    let total=0
    for(const channel of channels) total+=channel[i]
    data.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,total/channels.length))*32767),true)
  }
  const name='Recording '+new Date().toISOString().slice(0,19).replaceAll(':','-')+'.wav'
  return new File([data.buffer],name,{type:'audio/wav'})
}

export function capture(source:Source,events:Events):Capture {
  const tracks=new Set<MediaStreamTrack>()
  const inputs:Input[]=[]
  const chunks:Blob[]=[]
  let context:AudioContext|undefined
  let recorder:MediaRecorder|undefined
  let closed=false,stopping=false
  let timeout:number|undefined

  function release() {
    window.clearTimeout(timeout)
    for(const track of tracks) {
      track.onended=track.onmute=null
      track.stop()
    }
    tracks.clear()
  }
  function cancel() {
    if (closed) return
    closed=true
    if (recorder?.state==='recording') recorder.stop()
    release()
    if (context) void context.close()
    window.removeEventListener('pagehide',cancel)
  }
  function fail(reason:string) {
    if (closed) return
    cancel()
    events.failed(reason)
  }
  function stop() {
    if (closed || stopping || recorder?.state!=='recording') return
    stopping=true
    recorder.stop()
    release()
    events.finishing()
  }
  async function finish() {
    if (closed) return
    if (!stopping || !context || !recorder) return fail('Recording was interrupted. Please try again.')
    try {
      const bytes=await new Blob(chunks,{type:recorder.mimeType}).arrayBuffer()
      const decoded=await context.decodeAudioData(bytes)
      if (closed) return
      const file=wave(decoded)
      cancel()
      events.ready(file)
    } catch {fail('Couldn’t prepare the recording. Try recording for a few seconds or open a file.')}
  }

  function accept(stream:MediaStream,name:string) {
    if (closed) {
      for(const track of stream.getTracks()) track.stop()
      return false
    }
    for(const track of stream.getTracks()) {
      tracks.add(track)
      const interrupted=()=>fail(name+' was interrupted. Recording stopped. Check the source and try again.')
      track.onended=interrupted
      if (track.kind==='audio') track.onmute=interrupted
    }
    const input=stream.getAudioTracks()[0]
    if (!input || input.readyState!=='live' || input.muted || !input.enabled) {
      fail(name==='Window audio'?'No window sound was supplied. Choose a tab or window with audio sharing enabled.':
        'No microphone sound was supplied. Check the microphone and try again.')
      return false
    }
    const meter=context!.createAnalyser()
    meter.fftSize=512
    context!.createMediaStreamSource(new MediaStream([input])).connect(meter)
    inputs.push({name,meter})
    return true
  }
  async function start() {
    let requested=''
    try {
      const unavailable=support(source)
      if (unavailable) return fail(unavailable)
      context=new AudioContext()
      const running=context.resume().then(()=>true,()=>false)
      // The display picker must be opened in the initiating user gesture.
      if (source!=='mic') {
        requested='Window audio'
        const display=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true})
        if (!accept(display,requested)) return
      }
      if (source!=='window') {
        requested='Microphone'
        const mic=await navigator.mediaDevices.getUserMedia({audio:true})
        if (!accept(mic,requested)) return
      }
      requested=''
      if (!await running || closed || context.state!=='running') return fail('Audio could not start. Try again.')
      const mix=context.createMediaStreamDestination()
      for(const track of mix.stream.getTracks()) tracks.add(track)
      for(const {meter} of inputs) {
        const gain=context.createGain()
        gain.gain.value=1/inputs.length
        meter.connect(gain).connect(mix)
      }
      recorder=new MediaRecorder(mix.stream)
      recorder.ondataavailable=event=>{if (!closed && event.data.size) chunks.push(event.data)}
      recorder.onstop=()=>void finish()
      recorder.onerror=()=>fail('Recording failed. Check the audio source and try again.')
      context.onstatechange=()=>{
        if (!closed && !stopping && context?.state!=='running') fail('Audio was interrupted. Recording stopped.')
      }
      recorder.start()
      // Stop a little below the decimal 100 MB WAV limit to allow for codec padding.
      const limit=Math.floor((formats.wav.limit-44)/(2*context.sampleRate))-3
      timeout=window.setTimeout(stop,limit*1000)
      events.live(inputs,limit)
    } catch {
      fail(requested?requested+' access was denied, canceled or unavailable. Try again or open a recording from Files.':
        'Couldn’t start recording in this browser. Try opening a recording from Files.')
    }
  }
  window.addEventListener('pagehide',cancel)
  void start()
  return {stop,cancel,get closed(){return closed}}
}
