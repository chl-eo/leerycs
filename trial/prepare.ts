import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { credentials, issue, localAddress } from './certs.ts'

const { ip, dir } = localAddress(process.argv[2])
if (!existsSync(join(dir,'leerycs-S02.cer'))) await issue(dir, ip)
const { root, path } = credentials(dir, ip)
console.log('Computer Wi-Fi address', ip, '\nTrust only this public certificate', path,
  '\nName', root.subject, '\nSHA-256', root.fingerprint256, '\nExpires', root.validTo,
  '\nAfter checking the address and fingerprint, run in PowerShell on this computer',
  "\nImport-Certificate -CertStoreLocation Cert:\\CurrentUser\\Root -FilePath '" + path.replaceAll("'", "''") + "'",
  '\nKeep server.key private. See Phone setup in README.md. After trusting the certificate, run npm.cmd run leerycs:phone.')
