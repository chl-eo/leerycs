import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { configured, libraryTarget, newPassword, openLibrary, provision, recover, replacePasswords, roles, type Credentials, type Role } from './accounts.ts'

const local=resolve(import.meta.dirname,'../.local')
const fileName='leerycs.credentials.json'
const emails={artist:'artist@example.com',listener:'listener@example.com'}

function readLogins(file:string):Credentials {
  if (!existsSync(file)) throw Error('Ask the owner for '+fileName+' privately. Save it in .local/ and start leerycs again.')
  // A JSON parser error may include part of the password. Never echo its input.
  try {
    const pair=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
    for (const role of roles) {
      if (pair[role]?.email!==emails[role] || typeof pair[role].password!=='string' ||
          pair[role].password.length<12 || pair[role].password.length>128) throw Error()
    }
    if (pair.artist.password===pair.listener.password) throw Error()
    return pair
  } catch {throw Error('Invalid private account file. Ask the owner for a fresh copy.')}
}

function generated():Credentials {
  return {
    artist:{email:emails.artist,password:newPassword()},
    listener:{email:emails.listener,password:newPassword()},
  }
}

export async function setup(trial:boolean,quiet=false,root=local) {
  const db=await openLibrary(libraryTarget(trial,root).database)
  try {
    if (configured(db)) {
      if (!quiet) console.log('Accounts already exist. Use npm.cmd run accounts:reset -- artist or listener.')
      return
    }
    const pair=trial?generated():readLogins(join(root,fileName))
    await provision(db,pair)
    if (!trial) {
      if (!quiet) console.log('Artist and listener accounts are ready.')
      return
    }
    console.log('Created isolated test accounts. Save these passwords now. They will only be shown once.')
    for (const role of roles) console.log(role,pair[role].email.trim().toLowerCase(),pair[role].password)
  } finally {db.close()}
}

export async function resetSavedLogins(role:Role|'both',root=local) {
  const file=join(root,fileName)
  const pending=file+'.pending'
  const db=await openLibrary(libraryTarget(false,root).database)
  try {
    const pair=role==='both'?generated():readLogins(file)
    if (role!=='both') pair[role].password=newPassword()
    const account=db.prepare('SELECT email FROM library_role JOIN user ON user.id=userId WHERE role=?')
    for (const key of roles) {
      if (account.get(key)?.email!==emails[key]) throw Error('This library does not use the shared sign-ins.')
    }
    const updates=roles.filter(key=>role==='both'||role===key).map(key=>({role:key,password:pair[key].password}))
    writeFileSync(pending,JSON.stringify(pair,null,2)+'\n',{flag:'wx',mode:0o600})
    try {await replacePasswords(db,updates)}
    catch (error) {rmSync(pending,{force:true});throw error}
    try {renameSync(pending,file)}
    catch {throw Error('Passwords changed. Close the credentials file and rename '+pending+' to '+file+'.')}
    console.log('Passwords updated and affected sessions signed out. Private logins saved in .local/'+fileName)
  } finally {db.close()}
}

async function owner() {
  const [action,...args]=process.argv.slice(2)
  if (action==='setup') return setup(false)
  const role=args.find(arg=>arg!=='--trial')
  if (action==='reset' && !args.includes('--trial') && (role==='both' ||
      ((role==='artist'||role==='listener') && existsSync(join(local,fileName))))) return resetSavedLogins(role)
  if (action!=='reset' || (role!=='artist' && role!=='listener')) throw Error('Choose artist or listener after --')
  const db=await openLibrary(libraryTarget(args.includes('--trial')).database)
  try {
    const password=newPassword()
    const email=await recover(db,role,password)
    console.log('Password replaced and sessions revoked for',email)
    console.log('Save the new password now',password)
  } finally {db.close()}
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  owner().catch(error=>{console.error(error.message); process.exitCode=1})
}
