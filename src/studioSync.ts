import {pendingEdits,editKey,type PendingEdit,drafts,writeDraft,type Trust,type Work,type Catalog} from './device'

export function compareDraft(item:Work,list:Catalog) {
  const track=list.tracks.find(t=>t.versionId===item.base?.versionId)
  if (!track || !item.base || !list.lyrics) return
  const lyrics=list.lyrics[track.versionId]??''
  const titleChanged=item.title!==item.base.title
  const lyricsChanged=item.lyrics!==item.base.lyrics
  const conflict=(titleChanged && track.title!==item.base.title && track.title!==item.title) ||
    (lyricsChanged && lyrics!==item.base.lyrics && lyrics!==item.lyrics)
  const changes={
    title:titleChanged && track.title!==item.title?item.title:undefined,
    lyrics:lyricsChanged && lyrics!==item.lyrics?item.lyrics:undefined
  }
  return {track,lyrics,conflict,changes}
}

async function send(item:Work,list:Catalog,signal:AbortSignal) {
  if (item.file) {
    // Keep one upload ID across connection failures, including a lost finish response.
    const url='/api/artist/uploads/'+item.id
    const first=await fetch(url,{method:'POST',body:item.file,signal,
      headers:{'X-Audio-Name':encodeURIComponent(item.file.name),'X-Audio-Size':String(item.file.size),
        'Content-Type':item.file.type||'application/octet-stream'}})
    const response=await first.json()
    if (!first.ok) throw Error()
    if (response.track?.id===item.id) return true
    if (!response.ready) throw Error()
    const finish=await fetch(url+'/finish',{method:'POST',signal,headers:{'Content-Type':'application/json'},
      body:JSON.stringify({title:item.title,lyrics:item.lyrics})})
    if (!finish.ok || (await finish.json()).track?.id!==item.id) throw Error()
    return true
  }
  const diff=compareDraft(item,list)
  if (!diff || diff.conflict) return false
  const {track,changes}=diff
  if (changes.title===undefined && changes.lyrics===undefined) return true
  // Fetch the current revision for each write. Two versions can share a title and revision.
  const path='/api/artist/tracks/'+track.id
  const headers={'X-Version-Id':track.versionId,'Content-Type':'application/json'}
  const current=await fetch(path,{headers,cache:'no-store',signal})
  if (!current.ok) return false
  const latest=await current.json()
  if (latest.versionId!==track.versionId || (changes.title!==undefined && latest.details.title!==track.title) ||
      (changes.lyrics!==undefined && latest.lyrics!==diff.lyrics)) return false
  const result=await fetch(path,{method:'PATCH',headers,signal,
    body:JSON.stringify({...changes,revision:latest.revision})})
  return result.ok
}

export async function syncStudio(grant:Trust,list:Catalog,signal:AbortSignal) {
  let published=false
  const problems:Record<string,string>={}
  for (let item of await drafts(grant)) {
    signal.throwIfAborted()
    try {
      if (item.file && !item.submitted) {
        // A lost finish response can mean the computer already saved this exact
        // title and lyrics. Freeze only once an upload is actually attempted.
        const next={...item,submitted:true,token:crypto.randomUUID()}
        await writeDraft(grant,next,item.token)
        item=next
      }
      if (!await send(item,list,AbortSignal.any([signal,AbortSignal.timeout(300000)]))) {
        problems[item.id]='Review changes on the computer.'
        continue
      }
      signal.throwIfAborted()
      await writeDraft(grant,item,item.token,true)
      published=true
    } catch {
      signal.throwIfAborted()
      problems[item.id]='Couldn’t sync. Check the file and connection, then retry.'
    }
  }
  const confirmed:PendingEdit[]=[]
  if (list.workspace) {
    const edits=await pendingEdits(grant)
    // Create new notes before sending their stars. Never apply a note to a track during sync.
    for (const edit of edits.sort((a,b)=>Number(b.kind==='draft')-Number(a.kind==='draft'))) {
      signal.throwIfAborted()
      try {
        if (edit.kind==='draft') {
          const {title,body,revision,reference}=edit.note
          const current=list.workspace.notes.find(n=>n.id===edit.id)
          if (current && title===current.title && body===current.body && reference===current.reference) {
            confirmed.push(edit)
            continue
          }
          if ((current?.revision??0)!==revision) {
            problems[editKey(edit)]='Changed on the computer. Review both drafts.'
            continue
          }
        }
        const path=edit.kind==='draft'?'notes/'+edit.id:edit.kind+'/'+edit.id+'/favorite'
        const payload=edit.kind==='draft'?{
          title:edit.note.title,body:edit.note.body,reference:edit.note.reference,revision:edit.note.revision
        }:{starred:edit.starred}
        const result=await fetch('/api/artist/'+path,{method:'PUT',headers:{'Content-Type':'application/json'},
          body:JSON.stringify(payload),signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])})
        if (!result.ok) throw Error()
        confirmed.push(edit)
      } catch {
        signal.throwIfAborted()
        problems[editKey(edit)]='Couldn’t sync. Review or retry.'
      }
    }
  }
  return {published:published||confirmed.length>0,problems,confirmed}
}
