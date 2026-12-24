import type { TrackDetails } from './audio.ts'

export type PrivateTrack={details:TrackDetails,lyrics:string,revision:number,nextTitle:string}
export type Note={id:string,title:string,body:string,reference:string,revision:number,trackId:string|null,starred:number}
export type NoteRow=Pick<Note,'id'|'title'|'trackId'|'starred'> & {excerpt:string}
export type Target={id:string,revision:number,versions:string[]}
export type LyricChoice={id:string,name:string,lyrics:string,isDefault:number,linked:number}

export function referenceURL(value:string) {
  const text=value.trim()
  if (!/^https:\/\/[^/\\?#\s]/i.test(text) || /[\s\\\u0000-\u001f\u007f]/.test(text)) return null
  try {
    const url=new URL(text)
    if (!url.hostname || url.username || url.password || url.protocol!=='https:') return null
    return url
  } catch {return null}
}

export const searchKey=(text:string)=>text.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()
