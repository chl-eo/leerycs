import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import type { RequestListener } from 'node:http'
import { join, resolve } from 'node:path'
import type { fixtures } from './samples.ts'
import { revision } from './shared.ts'

export const output = resolve('.local/s02/dist')
export function handler(host: string, audio: ReturnType<typeof fixtures>, computerTrusted: boolean, bundle = output): RequestListener {
  const types: Record<string,string> = { html:'text/html', css:'text/css', js:'application/javascript',
    webmanifest:'application/manifest+json', png:'image/png' }
  const assets = new Map(readdirSync(bundle,{ recursive:true, encoding:'utf8', withFileTypes:true })
    .filter(f => f.isFile())
    .map(f => {
      const path = join(f.parentPath,f.name)
      return [path.slice(bundle.length).replaceAll('\\','/'), readFileSync(path)]
    }))
  return (req,res) => {
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    res.setHeader('Permissions-Policy','camera=(), microphone=(self), display-capture=(self)')
    if (req.headers.host !== host || req.method !== 'GET' || req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(403).end()
      return
    }
    const url = req.url === '/' ? '/index.html' : req.url!
    if (url === '/probe' || url === '/catalog') {
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(url === '/probe' ? { computerTrusted, revision } : audio.catalog))
      return
    }
    const match = /^\/chunk\/([a-z0-9-]+)\/(\d+)$/.exec(url)
    if (match) {
      const data = audio.chunk(match[1],Number(match[2]))
      if (data) {
        res.setHeader('Content-Type','application/octet-stream')
        res.setHeader('X-Digest',createHash('sha256').update(data).digest('hex'))
        res.end(data)
        return
      }
    }
    const file = assets.get(url)
    if (file) {
      res.setHeader('Content-Type', types[url.split('.').pop()!] ?? 'application/octet-stream')
      res.end(file)
    } else res.writeHead(404).end()
  }
}
