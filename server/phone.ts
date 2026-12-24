import { credentials, localAddress, systemTrust } from '../trial/certs.ts'

export function phoneTLS(requested?:string) {
  const {ip,dir}=localAddress(requested)
  const {key,cert,root}=credentials(dir,ip)
  if (!systemTrust(root)) throw Error('Check the certificate on the host and phone. See Phone setup in README.md.')
  return {key,cert,ip}
}
