export const formats = {
  mp3: { mime:'audio/mpeg', limit:25_000_000, types:['audio/mpeg','audio/mp3','audio/x-mp3','audio/mpga'] },
  m4a: { mime:'audio/mp4', limit:25_000_000, types:['audio/mp4','audio/m4a','audio/x-m4a','audio/aac','video/mp4'] },
  wav: { mime:'audio/wav', limit:100_000_000, types:['audio/wav','audio/x-wav','audio/wave','audio/vnd.wave'] },
}

export type Format = keyof typeof formats
export type TrackDetails = {title:string,description:string}
export type Track = {
  starred?:number
  feedbackCount?:number
  id:string
  coverId:string|null
  title:string
  originalName:string
  format:Format
  bytes:number
  seconds:number
  versionId:string
  versionName:string
  visibility:'private'|'public'
  ordinal:number
  defaultOrdinal:number
  shared:0|1
}

export function fileFormat(name:string) {
  const suffix=name.slice(name.lastIndexOf('.')+1).toLowerCase()
  return name.includes('.') && Object.hasOwn(formats,suffix) ? suffix as Format : null
}

export function invalidFile(name:string, size:number, mime:string) {
  const format=fileFormat(name)
  if (!format || name.length>255 || /[\\/\x00-\x1f]/.test(name)) return 'Choose an MP3, M4A or WAV file.'
  if (size<=0) return 'The file is empty. Choose a recording with audio.'
  const rule=formats[format]
  if (size>rule.limit) return format.toUpperCase()+' files must be '+rule.limit/1_000_000+' MB or smaller.'
  const type=mime.split(';')[0].trim().toLowerCase()
  if (type && type!=='application/octet-stream' && !rule.types.includes(type)) {
    return 'The file type does not match the extension. Choose the original recording.'
  }
  return null
}

export const displaySize=(bytes:number)=>bytes<1_000_000
  ? (bytes/1000).toLocaleString('en',{maximumFractionDigits:2})+' KB'
  : (bytes/1_000_000).toLocaleString('en',{maximumFractionDigits:2})+' MB'
export const displayTime=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
