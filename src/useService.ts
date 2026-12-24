import { useCallback, useEffect, useRef, useState } from 'react'
import { forgetDevice, lockSession, needsLogout, pendingPurge, stopPlayback, trustDevice, trustedArtist, unlocked, type Trust } from './device'

export type User = {id:string,role:'artist'|'listener',email:string}
type View = 'checking'|'setup'|'login'|'unavailable'|'online'|'saved'|'cleanup'
type Gate = {view:View, user?:User, grant?:Trust, reachable?:boolean}
const home=()=>history.replaceState(null,'',location.pathname)
async function request(path:string,data?:object) {
  return fetch('/api/'+path,{
    method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',
    headers:data?{'Content-Type':'application/json'}:{},
    body:data?JSON.stringify(data):undefined,
    signal:AbortSignal.timeout(data?12000:3000),
  })
}

async function revoke() {
  const response=await request('logout',{})
  if (!response.ok) throw Error('No host')
  unlocked()
}

export function useService() {
  const [gate,setGate]=useState<Gate>({view:'checking'})
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const current=useRef<Gate>(gate)
  const channel=useRef<BroadcastChannel|null>(null)
  const version=useRef(0)
  const writing=useRef(false)
  const checking=useRef(false)
  const update=useCallback((next:Gate)=>{
    if (current.current.user?.id!==next.user?.id || current.current.view!==next.view) stopPlayback()
    current.current=next
    setGate(next)
  },[])

  const check=useCallback(async()=>{
    if (writing.current || checking.current) return
    checking.current=true
    const run=version.current
    const prior=current.current
    let grant: Trust|null=null
    const offline=()=>{
      if (run!==version.current) return
      if (grant) {
        lockSession()
        update({view:'saved',grant})
      } else {
        update({view:'unavailable'})
      }
    }
    try {
      if (run!==version.current) return
      if (pendingPurge()) {
        try {await forgetDevice()}
        catch {update({view:'cleanup'});return}
        lockSession()
      }
      grant=await trustedArtist()
      if (run!==version.current) return
      if (grant && prior.view==='checking') update({view:'saved',grant})
      if (needsLogout()) await revoke()
      const response=await request('session')
      if (!response.ok) throw Error()
      const {user,configured}=await response.json() as {user:User|null,configured:boolean}
      if (run!==version.current) return
      if (user) {
        if (grant && (grant.owner!==user.id || user.role!=='artist')) {
          await forgetDevice()
          if (run!==version.current) return
          update({view:'online',user})
        } else update({view:'online',user,grant:grant??undefined})
      } else if (grant) {
        update({view:prior.view==='login'?'login':'saved',grant,reachable:true})
      } else {
        if (prior.user) { home(); await forgetDevice() }
        if (run===version.current) update({view:configured?'login':'setup'})
      }
    } catch {offline()}
    finally {checking.current=false}
  },[update])

  useEffect(()=>{
    const bus=typeof BroadcastChannel==='function'?new BroadcastChannel('leerycs-session'):null
    channel.current=bus
    if (bus) bus.onmessage=()=>{
      version.current++
      stopPlayback()
      sessionStorage.removeItem('leerycs.queue')
      home()
      update({view:'checking'})
      checking.current=false
      void check()
    }
    void check()
    const timer=setInterval(check,5000)
    const events=['online','offline','focus','pageshow']
    for (const event of events) window.addEventListener(event,check)
    return ()=>{
      clearInterval(timer)
      for (const event of events) window.removeEventListener(event,check)
      bus?.close()
      channel.current=null
    }
  },[check,update])

  async function login(email:string,password:string) {
    if (writing.current) return
    version.current++
    writing.current=true
    setBusy(true)
    setError('')
    try {
      if (needsLogout()) await revoke()
      const response=await request('login',{email,password})
      if (response.status===429) {
        setError('Too many attempts. Try again in '+response.headers.get('Retry-After')+' seconds.')
        return
      }
      if (response.status===400 || response.status===401) {
        setError('Check your email and password and try again.')
        return
      }
      if (!response.ok && response.status!==409) throw Error()
      const session=await request('session')
      const {user}=await session.json() as {user:User|null}
      if (!session.ok || !user) {
        setError('Allow cookies for this site, then try again.')
        return
      }
      const grant=await trustedArtist()
      if (grant && (grant.owner!==user.id || user.role!=='artist')) {
        lockSession()
        await revoke()
        setError('Sign out of saved music before switching accounts.')
        return
      }
      home()
      update({view:'online',user,grant:grant??undefined})
      channel.current?.postMessage('login')
    } catch {
      setError('Could not reach the library. Check the computer and try again.')
    } finally {
      writing.current=false
      setBusy(false)
    }
  }

  async function logout() {
    if (writing.current) return
    version.current++
    writing.current=true
    stopPlayback()
    update({view:'checking'})
    home()
    setError('')
    try {
      lockSession(true)
      await forgetDevice()
      lockSession()
      channel.current?.postMessage('logout')
      try {
        await revoke()
        update({view:'login'})
      } catch {
        // No local copies survive. Revoke the host cookie before the next session read.
        update({view:'unavailable'})
      }
    } catch {
      update({view:'cleanup'})
    } finally {writing.current=false}
  }

  async function authorize(studio=false) {
    const user=current.current.user
    if (!user || user.role!=='artist' || needsLogout()) throw Error()
    const run=version.current
    void navigator.storage?.persist?.().catch(()=>false)
    const registration=await navigator.serviceWorker?.getRegistration()
    if (!registration?.active) throw Error()
    const result=await request('artist/sync')
    if (!result.ok || (await result.json()).owner!==user.id || run!==version.current) throw Error()
    const grant={owner:user.id,checked:Date.now(),studio}
    await trustDevice(grant)
    if (run!==version.current) {await forgetDevice();return}
    update({view:'online',user,grant})
  }
  function change(view:'login'|'saved') {setError('');update({...gate,view})}
  return {gate,busy,error,login,logout,authorize,change,check}
}
export type Access=ReturnType<typeof useService>
