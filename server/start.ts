import { resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { startService } from './service.ts'
import { libraryTarget } from './accounts.ts'
import { setup } from './owner.ts'

const root = resolve(import.meta.dirname, '..')
const trial = process.argv.includes('--trial')
const phone = process.argv.includes('--phone')
try {
  const {database,previous} = libraryTarget(trial)
  const port = trial ? 4736 : phone ? (previous ? 4735 : 4734) : 4731
  const tls = phone ? (await import('./phone.ts')).phoneTLS(process.argv[process.argv.indexOf('--phone')+1]) : undefined
  await setup(trial, true)
  const service = await startService({
    bundle: resolve(root, 'dist'),
    database, port, tls,
    starter: trial || previous ? undefined : resolve(root, 'starter'),
  })
  console.log('leerycs is ready at ' + service.origin)
  if (!phone && trial) console.log('Computer only. Wi-Fi and internet can stay off.')
  if (!phone && process.platform==='win32' && process.argv.includes('--open')) {
    execFile(resolve(process.env.SystemRoot || 'C:\\Windows','explorer.exe'),[service.origin+'/'],{windowsHide:true},()=>{
      // The printed URL also works if Windows cannot open a browser automatically.
    })
  }
  if (!phone && !trial) console.log('Open "Open leerycs.html".')
  if (phone) console.log('Use this address on trusted Wi-Fi only. Stop at any certificate warning.')
  console.log('Keep this window open. Press Ctrl+C to stop.')
  const stop = () => { void service.close() }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error('Port '+(error as NodeJS.ErrnoException & {port:number}).port+' is in use. Stop the previous service with Ctrl+C.')
  } else {
    console.error('leerycs could not start.', error)
  }
  process.exitCode = 1
}
