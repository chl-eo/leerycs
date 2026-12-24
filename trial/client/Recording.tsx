import { useState } from 'react'
import { Mic, Square } from 'lucide-react'

export type Log = (message:string) => void
export function Recording({ trusted, log }: { trusted:boolean, log:Log }) {
  const [confirmed,confirm] = useState(false)
  const [source,choose] = useState('Microphone')
  const [recorder,setRecorder] = useState<MediaRecorder>()
  const [waiting,setWaiting] = useState(false)
  const [preview,setPreview] = useState('')
  const [status,setStatus] = useState('')
  const allowed = trusted && confirmed

  async function record() {
    if (!allowed || waiting || recorder) return
    setWaiting(true)
    const tracks: MediaStreamTrack[] = []
    let context: AudioContext | undefined
    let timer: number | undefined
    function release() {
      clearTimeout(timer)
      tracks.forEach(track => track.stop())
      void context?.close()
      setRecorder(undefined)
    }
    function report(result:string) {
      setStatus(result)
      log(source+' · '+result)
    }
    try {
      if (!window.MediaRecorder) throw Error('Recording unavailable')
      const inputs: MediaStream[] = []
      if (source === 'Both') {
        context = new AudioContext()
        void context.resume()
      }
      if (source !== 'Microphone') {
        if (!navigator.mediaDevices?.getDisplayMedia) throw Error('Window capture unavailable')
        const display = await navigator.mediaDevices.getDisplayMedia({ video:true, audio:true })
        tracks.push(...display.getTracks())
        if (!display.getAudioTracks().length) throw Error('No window sound provided. Try a tab with audio enabled.')
        inputs.push(display)
      }
      if (source !== 'Window sound') {
        const mic = await navigator.mediaDevices.getUserMedia({ audio:true })
        tracks.push(...mic.getTracks())
        inputs.push(mic)
      }
      let stream = new MediaStream(inputs[0].getAudioTracks())
      if (context) {
        const dest = context.createMediaStreamDestination()
        for (const input of inputs) context.createMediaStreamSource(input).connect(dest)
        stream = dest.stream
        tracks.push(...stream.getTracks())
      }
      const capture = new MediaRecorder(stream)
      const chunks: Blob[] = []
      capture.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      let failed = false
      capture.onerror = () => { failed = true; release(); report('Recording failed') }
      capture.onstop = () => {
        release()
        if (failed) return
        if (!chunks.length) return report('Empty recording')
        const blob = new Blob(chunks,{ type:capture.mimeType })
        URL.revokeObjectURL(preview)
        setPreview(URL.createObjectURL(blob))
        report('Preview ready · '+blob.type+' · '+blob.size+' bytes. Check what you hear.')
      }
      const stop = () => { if (capture.state === 'recording') capture.stop() }
      tracks.forEach(t => { t.onended = stop })
      capture.start()
      timer = window.setTimeout(stop,10000)
      report('Recording for up to 10 seconds')
      setRecorder(capture)
    } catch (e) {
      release()
      report(String(e))
    } finally { setWaiting(false) }
  }

  return <section>
    <h2>Sound check</h2>
    <p>Use a test tone only. Choose a tab with sound when prompted. Only the audio preview stays in this tab.</p>
    {trusted ? <label className="check"><input type="checkbox" checked={confirmed} disabled={!!recorder || waiting}
      onChange={e=>{confirm(e.target.checked); log('No certificate warnings on computer and this device confirmed · '+e.target.checked)}}/>
      I checked HTTPS on the computer and this device. Neither browser showed a warning.</label>
      : <p className="warning">Recording locked. Connect over trusted HTTPS and recheck the service.</p>}
    <div className="row">
      <select aria-label="Recording source" value={source} disabled={!!recorder || waiting} onChange={e=>choose(e.target.value)}>
        <option>Microphone</option><option>Window sound</option><option value="Both">Microphone + window</option>
      </select>
      {recorder ? <button onClick={()=>recorder.stop()}><Square/> Stop</button> :
        <button disabled={!allowed || waiting} onClick={record}><Mic/> Record</button>}
    </div>
    <p role="status">{status}</p>
    {preview && <audio controls src={preview} aria-label="Recording preview" onPlaying={()=>log('Preview playing · '+source)}/>}
  </section>
}
