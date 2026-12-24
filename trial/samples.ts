import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { chunkSize, type Sample } from './shared.ts'

const wavSize = 100_000_000
const rate = 44100
const bytesPerSecond = rate * 4
function header() {
  const b = Buffer.alloc(44)
  b.write('RIFF')
  b.writeUInt32LE(wavSize - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(2, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(bytesPerSecond, 28)
  b.writeUInt16LE(4, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(wavSize - 44, 40)
  return b
}

const tones = new Map<number, Buffer>()
function wav(index: number, offset: number, size: number) {
  let tone = tones.get(index)
  if (!tone) {
    tone = Buffer.alloc(bytesPerSecond)
    for (let i = 0; i < rate; i++) {
      const t = i / rate
      const note = Math.sin(Math.PI * 2 * (220 + 7 * index) * t)
      const value = Math.round(3800 * note * Math.sin(Math.PI * t) ** 2)
      tone.writeInt16LE(value, i * 4)
      tone.writeInt16LE(value, i * 4 + 2)
    }
    tones.set(index, tone)
  }
  const data = Buffer.alloc(size)
  if (!offset) header().copy(data)
  let pos = !offset ? 44 : 0
  while (pos < data.length) pos += tone.copy(data, pos, (offset + pos - 44) % tone.length)
  return data
}

export function fixtures() {
  const catalog: Sample[] = []
  const small = new Map<string, Buffer>()
  for (const [id, codec, format, mime] of [
    ['mp3','libmp3lame','mp3','audio/mpeg'], ['m4a','aac','mp4','audio/mp4'],
    ['wv','wavpack','wv','audio/wavpack'],
  ]) {
    const temp = mkdtempSync(join(tmpdir(),'leerycs-tones-'))
    const file = join(temp,'tone.'+id)
    let audio: Buffer
    let copy: Buffer
    try {
      execFileSync(ffmpeg.path, ['-v','error','-f','lavfi','-i',
        'sine=frequency=392:sample_rate=44100:duration=8','-c:a',codec,'-f',format,file],
        { windowsHide: true })
      audio = readFileSync(file)
      copy = execFileSync(ffmpeg.path, ['-v','error','-i',file,'-c:a','pcm_s16le','-f','wav','pipe:1'],
        { windowsHide: true })
    } finally {
      try { unlinkSync(file) } finally { rmdirSync(temp) }
    }
    small.set(id, audio)
    catalog.push({ id, mime, size:audio.length, seconds:8, label:id === 'wv' ? 'WavPack' : id.toUpperCase() })
    // The copy is available only as a separate representation of this source.
    copy.writeUInt32LE(copy.length - 8,4)
    const dataOffset = copy.indexOf('data') + 4
    copy.writeUInt32LE(copy.length - dataOffset - 4,dataOffset)
    small.set(id + '-copy', copy)
    catalog.push({ id:id+'-copy', original:id, mime:'audio/wav', size:copy.length, seconds:8, label:id.toUpperCase()+' → WAV' })
  }
  for (let i=1; i<=50; i++) {
    catalog.push({ id:'wav'+i, label:'WAV '+String(i).padStart(2,'0'), mime:'audio/wav',
      seconds:(wavSize - 44)/bytesPerSecond, size:wavSize })
  }
  function chunk(id: string, part: number) {
    const sample = catalog.find(s => s.id === id)
    const start = part * chunkSize
    if (!sample || !Number.isSafeInteger(part) || part < 0 || start >= sample.size) return
    return small.get(id)?.subarray(start,start+chunkSize) ??
      wav(Number(id.slice(3)), start, Math.min(chunkSize,sample.size-start))
  }
  return { catalog, chunk }
}
