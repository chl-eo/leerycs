import {useEffect, useRef, useState} from 'react'
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, KeyRound, LockKeyhole, LogOut, Moon, Music2, RefreshCw, Smartphone, Sun } from 'lucide-react'
import { SharedRecordings, type SongActions } from './Recordings'
import type {Access} from './useService'
import type { Playback, Song } from './usePlayback'

export type Theme={dark:boolean,toggle:()=>void}
export function ThemeButton({theme}:{theme:Theme}) {
  return <button className="icon" aria-label={theme.dark?'Use Fern light mode':'Use Evergreen dark mode'} onClick={theme.toggle}>
    {theme.dark?<Sun/>:<Moon/>}
  </button>
}

export function Brand({home}:{home?:string}) {
  const mark=<><svg viewBox="0 0 36 36" aria-hidden="true"><path d="M3 16v5m7-12v18m8-24v30m7-22v14m7-10v6"/></svg>leerycs</>
  return home?<a href={'#'+home} className="brand" aria-label="leerycs home">{mark}</a>:<span className="brand">{mark}</span>
}

function Credentials({access}:{access:Access}) {
  const [email,setEmail]=useState('')
  const [password,setPassword]=useState('')
  const [visible,reveal]=useState(false)
  const [help,recover]=useState(false)
  const input=useRef<HTMLInputElement>(null)
  const heading=useRef<HTMLHeadingElement>(null)
  const {gate,busy,error,login}=access
  const trial=location.port==='4736'
  const command=trial?'npm.cmd run trial:reset':'npm.cmd run accounts:reset'
  useEffect(()=>{
    if (error && !busy) {setPassword('');reveal(false);input.current?.focus()}
  },[busy,error])
  function toggleHelp(){
    setPassword('')
    reveal(false)
    recover(!help)
    requestAnimationFrame(()=>heading.current?.focus())
  }
  if (help && gate.view==='login') return <>
    <button className="text-action" onClick={toggleHelp}><ArrowLeft/> Back to sign in</button>
    <h1 tabIndex={-1} ref={heading}>Reset your password</h1>
    <p>Ask the library owner to reset your password on the artist’s computer. No email is sent.</p>
    <div className="owner-help">
      <strong><KeyRound/> For the owner</strong>
      <p>Open PowerShell in the leerycs folder and run the command for the account you want to reset.</p>
      <code>{command} -- artist</code>
      <code>{command} -- listener</code>
      <p>Share the new password privately. The previous password and active sessions will stop working.</p>
    </div>
  </>
  if (gate.view==='checking') return <p role="status">Opening your library…</p>
  if (gate.view==='setup') return <>
    <h1>Set up your library</h1>
    <p>On the artist’s computer, open PowerShell in the leerycs folder. Run this once to create both accounts.</p>
    <code>npm.cmd run accounts:setup</code>
    <button className="solid" onClick={access.check}><RefreshCw/> Check again</button>
  </>
  if (gate.view==='cleanup') return <>
    <h1>Finish signing out</h1>
    <p role="alert">Local storage could not be cleared. Keep this device private and retry.</p>
    <button className="solid" onClick={access.logout}>Try again</button>
  </>
  if (gate.view==='unavailable') return <>
    <h1>Library unavailable</h1>
    <p role="alert">{location.hostname==='127.0.0.1'
      ?'Start the local service in PowerShell from the leerycs folder. Wi-Fi can stay off.'
      :'Keep the artist’s computer awake and on the same Wi-Fi. In PowerShell, open the leerycs folder and run the service.'}</p>
    <code>{'npm.cmd run '+(trial?'trial':'leerycs')+(location.protocol==='https:'?':phone':'')}</code>
    <button className="solid" onClick={access.check}><RefreshCw/> Try again</button>
  </>
  return <>
    <h1 ref={heading} tabIndex={-1}>Welcome back</h1>
    <p>{gate.grant?'Sign in as the artist to reconnect your saved library.':'Sign in to your private music library.'}</p>
    <form onSubmit={event=>{event.preventDefault();void login(email,password)}}>
      <label htmlFor="email">Email address</label>
      <input type="email" autoComplete="username" id="email" autoCapitalize="none" required maxLength={254}
        value={email} onChange={event=>setEmail(event.target.value)} disabled={busy} />
      <label htmlFor="password">Password</label>
      <div className="secret">
        <input ref={input} id="password" type={visible?'text':'password'} required maxLength={128}
          autoComplete="current-password" value={password} onChange={event=>setPassword(event.target.value)} disabled={busy}
          aria-describedby={error?'login-error':undefined}/>
        <button className="icon" type="button" aria-label={visible?'Hide password':'Show password'} onClick={()=>reveal(!visible)}>
          {visible?<EyeOff/>:<Eye/>}
        </button>
      </div>
      {error && <p id="login-error" role="alert">{error}</p>}
      <button className="solid" type="submit" disabled={busy}>{busy?'Signing in…':'Sign in'}<ArrowRight/></button>
    </form>
    <button className="text-action centered" onClick={toggleHelp} disabled={busy}>Forgot your password?</button>
    {gate.grant && <button disabled={busy} onClick={()=>access.change('saved')}><ArrowLeft/> Back to saved music</button>}
  </>
}

export function SignIn({access,theme}:{access:Access,theme:Theme}) {
  useEffect(()=>{document.title='Sign in · leerycs'},[])
  return <main className="entrance">
    <div className="entry-card">
      <div className="scenery">
        <Brand/>
        <div className="slogan">Room for<br/>every take.</div>
      </div>
      <div className="form-side">
        <ThemeButton theme={theme}/>
        <div className="entry-body"><Credentials access={access}/></div>
      </div>
    </div>
    <p className="local-label"><LockKeyhole/> Private library</p>
  </main>
}

export function AccountPanel({access,theme,close}:{access:Access,theme:Theme,close:()=>void}) {
  const [mode,setMode]=useState<'profile'|'logout'|'trust'>('profile')
  const [error,setError]=useState(false)
  const [saving,setSaving]=useState(false)
  const {user,grant}=access.gate
  const [studio,enable]=useState(false)
  if (mode!=='profile') {
    const signingOut=mode==='logout'
    return <>
      <h2 id="panel-title">{signingOut?'Sign out?':grant?'Enable offline Studio?':'Trust this device?'}</h2>
      <p>{signingOut?'Playback will stop and your queue will be cleared.':'Only use a personal device with a screen lock. Anyone who can unlock it can play your saved music while offline.'}</p>
      {signingOut && grant && <p>Saved songs and unsynced Studio work on this device will be removed. Sync any changes you want to keep before signing out.</p>}
      {!signingOut && <p>All versions and covers will sync while leerycs is open. You’ll need your password to reconnect after listening offline.</p>}
      {!signingOut && <label className="studio-consent">
        {!grant && <input type="checkbox" checked={studio} onChange={e=>enable(e.target.checked)}/>}
        <span>Enable offline Studio to keep lyrics, notes, favorites, feedback and new recordings on this device. Changes sync when you sign in at home.</span>
      </label>}
      {error && <p role="alert">Offline access is unavailable. Check the connection and storage, reload and try again.</p>}
      <div className="decisions">
        <button disabled={saving} onClick={()=>setMode('profile')}>Cancel</button>
        <button className="solid" disabled={saving} onClick={async()=>{
          if(signingOut) return access.logout()
          setSaving(true)
          try {await access.authorize(studio);close()}
          catch {setSaving(false);setError(true)}
        }}>{signingOut?'Sign out':grant?'Enable Studio':'Trust device'}</button>
      </div>
    </>
  }
  return <>
    <h2 id="panel-title">{user?.role==='listener'?'Listener':'Artist'} account</h2>
    <p className="identity">{user?.email??'Saved music on this device'}</p>
    <button className="choice" onClick={theme.toggle}>{theme.dark?<Sun/>:<Moon/>}Use {theme.dark?'Fern light':'Evergreen dark'} mode</button>
    {user?.role==='artist' && !grant && <button className="choice" onClick={()=>setMode('trust')}><Smartphone/>Trust this device for offline music</button>}
    {user?.role==='artist' && grant && !grant.studio && <button className="choice" onClick={()=>{enable(true);setMode('trust')}}><Music2/>Enable offline Studio</button>}
    {grant && <p className="hint"><Check/>Trusted for offline listening</p>}
    <button className="choice" onClick={()=>setMode('logout')}><LogOut/>Sign out</button>
  </>
}

export function SavedMusic({access,player,tracks,failed,actions}:{actions?:SongActions,access:Access,player:Playback,tracks:Song[],failed:boolean}) {
  return <>
    {tracks.length ? <>
      <div className="saved-tools">
        <button className="solid" onClick={()=>player.open(tracks[0],tracks)}>Play all saved</button>
      </div>
      <SharedRecordings actions={actions} songs={tracks} player={player} saved/>
    </> : <section className="empty saved">
      <Music2/><h2>No saved music yet</h2>
      {failed && <p role="alert">Could not open local storage.</p>}
      <p>Open leerycs on home Wi-Fi to sync your music.</p>
    </section>}
    <div className="saved-return">
      <span>{access.gate.reachable?'Sign in to update saved music.':'Connect to home Wi-Fi to sync.'}</span>
      <button className="neutral" onClick={()=>access.gate.reachable?access.change('login'):access.check()}>
        {access.gate.reachable?'Sign in':'Reconnect'}
      </button>
    </div>
  </>
}
