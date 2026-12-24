import { createServer, type RequestListener } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { readFileSync, readdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { openLibrary } from './accounts.ts'
import { accountRoutes } from './api.ts'
import { createMediaStore } from './media.ts'

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
}

// Only files in the compiled UI are addressable. Requests never become paths.
function loadBundle(folder: string) {
  const files = new Map<string, { type: string; body: Buffer }>()
  for (const name of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
    const type = mime[extname(name)]
    if (type) files.set('/' + name.replaceAll('\\', '/'), { type, body: readFileSync(join(folder, name)) })
  }
  const index = files.get('/index.html')
  if (!index) throw new Error('Missing UI. Run npm.cmd run build first.')
  files.set('/', index)
  return files
}

export async function startService(options: { bundle: string; database: string; port: number; starter?: string
  tls?:{ip:string,key:Buffer,cert:Buffer} }) {
  const host=options.tls?.ip ?? '127.0.0.1'
  const scheme=options.tls?'https':'http'
  const files = loadBundle(options.bundle)
  const database=await openLibrary(options.database)
  let media:ReturnType<typeof createMediaStore>
  try { media=createMediaStore(database,options.database+'.media',options.starter) }
  catch (error) { database.close(); throw error }
  let api:ReturnType<typeof accountRoutes> | undefined
  const handle: RequestListener = (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    if (req.headers.host !== host + ':' + req.socket.localPort) {
      res.writeHead(403).end()
      return
    }
    if (req.url?.startsWith('/api/') && req.url!=='/api/health') {
      api ??= accountRoutes(database,scheme+'://'+req.headers.host,media)
      void api(req,res).catch(()=>{
        if (!res.headersSent) res.writeHead(503)
        res.end()
      })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    const path = req.url?.split('?')[0] ?? ''
    if (path === '/api/health') {
      // The local HTML shortcut has an opaque origin. This probe contains no user data.
      if (req.headers.origin === 'null') res.setHeader('Access-Control-Allow-Origin', 'null')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ service: 'leerycs' }))
      return
    }

    const file = files.get(path)
    if (!file) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': file.type })
    res.end(file.body)
  }
  const server=options.tls ? createSecureServer({key:options.tls.key,cert:options.tls.cert,minVersion:'TLSv1.2'},handle)
    : createServer(handle)

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => { database.close(); reject(error) }
    server.once('error', onError)
    server.listen(options.port, host, () => {
      server.off('error', onError)
      resolve()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a local TCP address')
  let closing: Promise<void> | undefined
  return {
    origin: scheme + '://' + host + ':' + address.port,
    close: () => closing ??= new Promise<void>((resolve, reject) => {
      media.cancel()
      server.close(error => {
        if (database.isOpen) database.close()
        if (error) reject(error)
        else resolve()
      })
      server.closeAllConnections()
    }),
  }
}
