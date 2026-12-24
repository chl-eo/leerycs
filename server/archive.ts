import {backup,DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {constants,copyFileSync,createReadStream,lstatSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {libraryTarget} from './accounts.ts'

const filename='library.sqlite'
const marker='verified.json'

async function checksum(path:string) {
  if (!lstatSync(path).isFile()) throw Error('Expected a regular file.')
  const hash=createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function inspect(path:string) {
  const db=new DatabaseSync(path,{readOnly:true})
  try {
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw Error('Library integrity check failed.')
    if (db.prepare('SELECT count(*) AS n FROM library_role').get()?.n!==2 ||
        db.prepare('SELECT 1 FROM session').get()) throw Error('Check library accounts and sessions.')
    return db.prepare('SELECT id,bytes,sha256 FROM track_versions').all()
  } finally {db.close()}
}

// File names come only from validated version IDs in the snapshot. Staged
// uploads, deleted originals, device data and TLS keys never enter the archive.
async function copyOriginals(source:string,target:string) {
  const rows=inspect(target)
  mkdirSync(target+'.media',{mode:0o700})
  for (const row of rows) {
    if (!/^[a-f0-9-]{36}$/.test(String(row.id))) throw Error('Invalid version ID.')
    const name=row.id+'.audio'
    const from=join(source+'.media',name),to=join(target+'.media',name)
    const file=lstatSync(from)
    if (!file.isFile() || file.size!==row.bytes) throw Error('Missing or incomplete original '+row.id)
    copyFileSync(from,to,constants.COPYFILE_EXCL)
    if (await checksum(to)!==row.sha256) throw Error('Original verification failed for '+row.id)
  }
  return rows.length
}

export async function backupLibrary(source:string,folder:string) {
  // Reserve a new folder exclusively. A failed run has no completion marker.
  const db=new DatabaseSync(source,{readOnly:true})
  const target=join(folder,filename)
  try {
    mkdirSync(folder,{mode:0o700})
    await backup(db,target)
  } finally {db.close()}
  const snapshot=new DatabaseSync(target)
  try {
    snapshot.exec('PRAGMA journal_mode=DELETE; DELETE FROM session; DELETE FROM login_attempt; VACUUM')
  } finally {snapshot.close()}
  const versions=await copyOriginals(source,target)
  const manifest={format:1,created:new Date().toISOString(),versions,sha256:await checksum(target)}
  writeFileSync(join(folder,marker),JSON.stringify(manifest),{flag:'wx',mode:0o600})
  return manifest
}

export async function restoreLibrary(archive:string,folder:string) {
  const manifest=JSON.parse(readFileSync(join(archive,marker),'utf8'))
  const source=join(archive,filename)
  if (manifest.format!==1 || await checksum(source)!==manifest.sha256) throw Error('Backup database verification failed.')
  mkdirSync(folder,{mode:0o700})
  const target=join(folder,filename)
  copyFileSync(source,target,constants.COPYFILE_EXCL)
  if (await checksum(target)!==manifest.sha256) throw Error('Restored database verification failed.')
  const versions=await copyOriginals(source,target)
  if (versions!==manifest.versions) throw Error('Incomplete backup.')
  return {versions,database:target}
}

async function main() {
  const [action,...args]=process.argv.slice(2)
  if (action==='backup' && args.length===1) {
    const result=await backupLibrary(libraryTarget(false).database,resolve(args[0]))
    console.log('Backup verified.',result.versions,'versions in',resolve(args[0]))
  } else if (action==='restore' && args.length===2) {
    const result=await restoreLibrary(resolve(args[0]),resolve(args[1]))
    console.log('Restore verified.',result.versions,'versions at',result.database)
  } else throw Error('Supply a new backup folder or both a backup folder and a new restore folder.')
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  main().catch(error=>{console.error('Incomplete. Leave the live library unchanged.',error.message);process.exitCode=1})
}
