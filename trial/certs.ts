import 'reflect-metadata'
import * as x509 from '@peculiar/x509'
import { createPrivateKey, randomBytes, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { getCACertificates } from 'node:tls'

export function localAddress(requested?: string) {
  const candidates = Object.values(networkInterfaces()).flat()
    .filter(n => n && !n.internal && n.family === 'IPv4' &&
      /^(192\.168|10\.\d+|172\.(1[6-9]|2\d|3[01]))\./.test(n.address))
    .map(n => n!.address)
  const ip = requested ?? candidates.find(v => v.startsWith('192.168.')) ?? candidates[0]
  if (!ip || !candidates.includes(ip)) throw Error('Choose an active private IPv4 address from ' + candidates.join(', '))
  return { ip, dir: resolve('.local/s02', ip), url: `https://${ip}:4732/` }
}

// Issue one IP certificate. The signing key is never extractable or written to disk.
export async function issue(dir: string, ip: string) {
  mkdirSync(dir, { recursive: true })
  const alg = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
  const validity = {
    notBefore: new Date(Date.now() - 60_000),
    notAfter: new Date(Date.now() + 60 * 86400_000),
    signingAlgorithm: alg,
  }
  const keys = await crypto.subtle.generateKey(alg, false, ['sign', 'verify'])
  const root = await x509.X509CertificateGenerator.createSelfSigned({
    ...validity, name: 'CN=leerycs S02 ' + randomBytes(5).toString('hex'), keys,
    serialNumber: randomBytes(16).toString('hex'),
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
    ],
  })
  const leaf = await crypto.subtle.generateKey(alg, true, ['sign', 'verify'])
  const cert = await x509.X509CertificateGenerator.create({
    ...validity, subject: 'CN=' + ip, issuer: root.subject,
    serialNumber: randomBytes(16).toString('hex'),
    publicKey: leaf.publicKey, signingKey: keys.privateKey,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension(['1.3.6.1.5.5.7.3.1']),
      new x509.SubjectAlternativeNameExtension([{ type: 'ip', value: ip }]),
      await x509.AuthorityKeyIdentifierExtension.create(keys.publicKey),
    ],
  })
  const key = createPrivateKey({
    key: Buffer.from(await crypto.subtle.exportKey('pkcs8', leaf.privateKey)),
    format: 'der', type: 'pkcs8',
  })
  writeFileSync(join(dir,'server.key'), key.export({ format:'pem', type:'pkcs8' }), { mode:0o600, flag:'wx' })
  writeFileSync(join(dir,'server.pem'), cert.toString('pem'), { flag:'wx' })
  writeFileSync(join(dir,'leerycs-S02.cer'), Buffer.from(root.rawData), { flag:'wx' })
}

export function credentials(dir: string, ip: string) {
  const path = join(dir,'leerycs-S02.cer')
  if (!existsSync(path)) throw Error('Run npm.cmd run phone:setup first for ' + ip)
  const root = new X509Certificate(readFileSync(path))
  const cert = readFileSync(join(dir,'server.pem'))
  const leaf = new X509Certificate(cert)
  const key = readFileSync(join(dir,'server.key'))
  if (!leaf.checkIP(ip) || !leaf.verify(root.publicKey) || !leaf.checkPrivateKey(createPrivateKey(key)) ||
      Date.parse(leaf.validTo) <= Date.now()) throw Error('Invalid or expired trial certificate. See Phone setup in README.md for renewal.')
  return { key, cert, path, root }
}

export function systemTrust(root: X509Certificate) {
  return getCACertificates('system').some(c => new X509Certificate(c).fingerprint256 === root.fingerprint256)
}
