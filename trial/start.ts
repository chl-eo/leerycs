import { createServer } from 'node:https'
import { credentials, localAddress, systemTrust } from './certs.ts'
import { fixtures } from './samples.ts'
import { handler } from './server.ts'

const { ip, url, dir } = localAddress(process.argv[2])
const { key, cert, root } = credentials(dir,ip)
const trusted = systemTrust(root)
const server = createServer({ key, cert, minVersion:'TLSv1.2' }, handler(ip+':4732', fixtures(), trusted))
server.listen(4732,ip,() => {
  console.log('S02 synthetic trial ready at', url)
  console.log(trusted ? 'Computer certificate installed. Check both browsers for warnings.' :
    'Computer trust missing. Recording locked. See Phone setup in README.md, then restart.')
  console.log('Keep this window open during sync. Ctrl+C stops the trial.')
})
