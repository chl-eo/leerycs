// Each upload gets its own WASM filesystem and a disposable worker. Only
// the staged bytes are copied into the decoder. No host paths are mounted.
const { parentPort, workerData } = require('node:worker_threads')
const { readFileSync } = require('node:fs')
const createCore = require('@ffmpeg/core')

async function inspect() {
  // The single-threaded Emscripten build expects a worker location even
  // when the WebAssembly binary is supplied locally.
  global.self = { location:{href:'file:///'} }
  const core = await createCore({wasmBinary:readFileSync(require.resolve('@ffmpeg/core/wasm'))})
  const data=readFileSync(workerData.path)
  const format=workerData.format
  if (format==='wav' && (data.length<44 || data.toString('ascii',0,4)!=='RIFF' ||
      data.toString('ascii',8,12)!=='WAVE' || data.readUInt32LE(4)+8>data.length)) return
  if (format==='m4a' && data.toString('ascii',4,8)!=='ftyp') return
  core.FS.writeFile('original',data,{canOwn:true})
  const options=['-v','error','-protocol_whitelist','file','-format_whitelist','mp3,mov,wav']
  if (workerData.sourceHash) {
    if (require('node:crypto').createHash('sha256').update(data).digest('hex')!==workerData.sourceHash) return
    const result=core.exec(...options,'-xerror','-i','original','-map','0:a:0','-map_metadata','-1',
      '-ac','2','-ar','44100','-c:a','libmp3lame','-b:a','160k','-fs','100000000','copy.mp3')
    if (result===0) return core.FS.readFile('copy.mp3')
    return
  }
  let failed=false
  core.setLogger(({message})=>{if (message && message!=='Aborted()') failed=true})
  core.ffprobe(...options,'-show_entries',
    'stream=codec_type,codec_name,duration:stream_disposition=attached_pic:format=format_name,duration',
    '-of','json','-o','report','original')
  const probe=JSON.parse(core.FS.readFile('report',{encoding:'utf8'}))
  if (failed || !probe.streams || !probe.format) return
  const audio=probe.streams.filter(s=>s.codec_type==='audio')
  if (audio.length!==1 || probe.streams.some(s=>s.codec_type==='video' && !s.disposition?.attached_pic)) return
  const codec=audio[0].codec_name
  const container=probe.format.format_name.split(',')[0]
  if (format==='mp3' && (container!=='mp3' || codec!=='mp3')) return
  if (format==='m4a' && (container!=='mov' || !['aac','alac'].includes(codec))) return
  if (format==='wav' && (container!=='wav' || !codec?.startsWith('pcm_'))) return
  const seconds=Number(audio[0].duration ?? probe.format.duration)
  if (!Number.isFinite(seconds) || seconds<=0) return
  core.reset()
  const result=core.exec(...options,'-xerror','-err_detect','explode','-abort_on','empty_output',
    '-i','original','-map','0:a:0','-f','null','-')
  if (result===0 && !failed) return {codec,seconds}
}

inspect().then(result=>parentPort.postMessage(result??null)).catch(()=>parentPort.postMessage(null))
