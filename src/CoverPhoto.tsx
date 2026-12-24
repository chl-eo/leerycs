import { useEffect, useRef, useState } from 'react'
import { ImagePlus, RotateCcw, Trash2 } from 'lucide-react'
import { coverSide, invalidDimensions, maxPhotoBytes, oversizedPhoto, photoKind, unreadablePhoto, validDimensions } from '../shared/cover'
import type { Track, TrackDetails } from '../shared/audio'

export type Draft=TrackDetails & {cover?:File|null,lyrics?:string,revision?:number}

export function detailsBody({title,description,lyrics,revision,cover}:Draft):RequestInit {
  if (cover instanceof File) {
    const body=new FormData()
    body.set('details',JSON.stringify({title,description,lyrics,revision}))
    body.set('cover',cover,'photo')
    return {body}
  }
  return {headers:{'Content-Type':'application/json'},body:JSON.stringify({title,description,lyrics,revision,cover})}
}

export const defaultArt='/stillwater.svg'
export const versionPath=(track:Track)=>'/api/artist/tracks/'+track.id+'/versions/'+track.versionId
export const artwork=(track:Track)=>track.coverId?versionPath(track)+'/cover/'+track.coverId:defaultArt

async function checkPhoto(file:File) {
  if (file.size>maxPhotoBytes) throw Error(oversizedPhoto)
  const kind=photoKind(new Uint8Array(await file.slice(0,16).arrayBuffer()))
  if (!kind) throw Error(unreadablePhoto)
  const source=URL.createObjectURL(file)
  try {
    const image=new Image()
    image.src=source
    try {await image.decode()} catch {
      throw Error(kind==='heic'?'This device can’t open HEIC. Choose a JPEG copy from Photos.':unreadablePhoto)
    }
    const {naturalWidth:w,naturalHeight:h}=image
    if (!validDimensions(w,h)) throw Error(invalidDimensions)
    if (kind!=='heic') return file
    // Safari can supply HEIC directly. Convert only if the device can decode it.
    const canvas=document.createElement('canvas')
    const side=Math.min(w,h)
    canvas.width=canvas.height=Math.min(side,coverSide)
    const context=canvas.getContext('2d')
    if (!context) throw Error(unreadablePhoto)
    context.drawImage(image,(w-side)/2,(h-side)/2,side,side,0,0,canvas.width,canvas.height)
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.96))
    if (!blob) throw Error(unreadablePhoto)
    return new File([blob],'photo.jpg',{type:'image/jpeg'})
  } finally {URL.revokeObjectURL(source)}
}

export function CoverPhoto({saved,cover,change,saving,checking,setChecking}:{
  saved?:string, cover:Draft['cover'], change:(file:Draft['cover'])=>void,
  saving:boolean, checking:boolean, setChecking:(busy:boolean)=>void
}) {
  const input=useRef<HTMLInputElement>(null)
  const [preview,setPreview]=useState('')
  const [error,setError]=useState('')
  const active=useRef(false)
  useEffect(()=>{
    active.current=true
    return ()=>{active.current=false}
  },[])
  useEffect(()=>{
    if (!cover) {setPreview('');return}
    const url=URL.createObjectURL(cover)
    setPreview(url)
    return ()=>URL.revokeObjectURL(url)
  },[cover])

  async function choose(file?:File) {
    if (!file) return
    setChecking(true)
    setError('')
    try {
      const photo=await checkPhoto(file)
      if (active.current) change(photo)
    } catch (e) {
      if (active.current) setError(e instanceof Error?e.message:unreadablePhoto)
    } finally {if (active.current) setChecking(false)}
  }
  async function preset(name:string) {
    if (name==='stillwater') {setError('');change(null);return}
    setChecking(true)
    setError('')
    try {
      // Render the bundled artwork through the same private upload path as a device photo.
      const image=new Image()
      image.src='/'+name+'.svg'
      await image.decode()
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=640
      canvas.getContext('2d')!.drawImage(image,0,0,640,640)
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'))
      if (!blob) throw Error()
      if (active.current) change(new File([blob],name+'.png',{type:'image/png'}))
    } catch {if(active.current) setError('Couldn’t load this artwork. Try again.')}
    finally {if(active.current) setChecking(false)}
  }
  const custom=cover===undefined?!!saved:!!cover
  const disabled=saving||checking
  return <div className="photo-field" role="group" aria-labelledby="photo-label">
    <label id="photo-label" htmlFor="track-photo">Cover photo <span>Optional</span></label>
    <input hidden id="track-photo" ref={input} type="file" accept="image/*" disabled={disabled}
      onChange={event=>{void choose(event.target.files?.[0]);event.target.value=''}}/>
    <div className="photo-row">
      <img className="artwork" src={custom?(preview||saved):defaultArt}
        alt={custom?'Cover preview':'Default cover'}/>
      <div>
        <div className="photo-actions">
          <button className="neutral" type="button" disabled={disabled} onClick={()=>input.current?.click()}>
            <ImagePlus/>{custom?'Replace photo':'Choose photo'}
          </button>
          {custom && <button type="button" className="icon remove-photo" aria-label="Remove cover" title="Remove cover"
            disabled={disabled} onClick={()=>{setError('');change(null)}}><Trash2/></button>}
          {cover===null && saved && <button type="button" className="icon" aria-label="Undo removal" title="Undo removal"
            disabled={disabled} onClick={()=>{setError('');change(undefined)}}><RotateCcw/></button>}
        </div>
        <small role="status">{checking?'Checking photo…':cover===null?'Default cover selected.':
          cover?'Location removed on save.':custom?'Current cover':'Photos or files · Up to 20 MB'}</small>
      </div>
    </div>
    <div className="preset-list" role="group" aria-label="Built-in covers">
      {['stillwater','coral','blue'].map((name,i)=><button type="button" key={name} disabled={disabled}
        aria-label={['Green landscape','Orange rings','Blue stripes'][i]} onClick={()=>preset(name)}
        aria-pressed={i===0?!custom:cover?.name===name+'.png'} style={{backgroundImage:'url(/'+name+'.svg)'}}/>)}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>
}
