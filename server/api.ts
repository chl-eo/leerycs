import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { MediaStore } from './media.ts'
import { accountFor, authentication, configured, reserveAttempt, successfulLogin } from './accounts.ts'

async function credentials(req:IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return
  const buffers:Buffer[]=[]
  let size=0
  for await (const chunk of req) {
    size+=chunk.length
    if (size>4096) return
    buffers.push(chunk)
  }
  try {
    const body=JSON.parse(Buffer.concat(buffers).toString('utf8'))
    if (typeof body?.email!=='string' || typeof body.password!=='string' ||
        body.email.length>254 || body.password.length>128 || !body.password) return
    return {email:body.email.trim().toLowerCase(),password:body.password}
  } catch {return}
}

export function accountRoutes(db:DatabaseSync,origin:string,media:MediaStore) {
  const auth=authentication(db,origin)
  let hashing=0
  return async function route(req:IncomingMessage,res:ServerResponse) {
    const path=req.url
    function send(status:number,data:object={}) {
      res.writeHead(status,{'Content-Type':'application/json'})
      res.end(JSON.stringify(data))
    }
    const mediaRequest=/^\/api\/artist\/(uploads|tracks|notes|search)(?:[/?]|$)/.test(path??'')
    const listenerRequest=/^\/api\/listener\/shared(?:[/?]|$)/.test(path??'')
    if (!mediaRequest && !listenerRequest && !['/api/login','/api/logout','/api/session','/api/artist/sync'].includes(path!)) return send(404)
    const write=req.method!=='GET' && req.method!=='HEAD'
    if (!mediaRequest && !listenerRequest && req.method!==((path==='/api/login' || path==='/api/logout')?'POST':'GET')) return send(405)
    if ((write || req.headers.origin) && req.headers.origin!==origin) return send(403)
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin') return send(403)
    const headers=new Headers({cookie:req.headers.cookie??'',origin})
    const session=await auth.api.getSession({headers})
    if (path==='/api/logout') {
      if (session) media.cancel(session.session.id)
      const response=await auth.api.signOut({headers,asResponse:true})
      if (!response.ok) return send(503)
      res.setHeader('Set-Cookie',response.headers.getSetCookie())
      return send(200,{user:null})
    }
    const member=session && accountFor(db,session.user.email)
    const user=member && member.userId===session?.user.id
      ? {id:member.userId,email:session.user.email,role:member.role} : null
    if (path==='/api/session') return send(200,{configured:configured(db),user})
    if (path==='/api/login') {
      if (user) return send(409)
      const input=await credentials(req)
      if (!input) return send(400)
      const {email,password}=input
      const wait=hashing>=3 ? 3 : reserveAttempt(db,email,req.socket.remoteAddress??'unknown')
      if (wait) {
        res.setHeader('Retry-After',wait)
        return send(429,{wait})
      }
      const before=accountFor(db,email)
      hashing++
      try {
        const result=await auth.api.signInEmail({body:{email,password},headers,asResponse:true})
        if (!result.ok) return send(result.status>=500?503:401)
        const current=accountFor(db,email)
        const {user:signedIn,token}=await result.json()
        if (!before || current?.generation!==before.generation || current.userId!==signedIn.id) {
          db.prepare('DELETE FROM session WHERE token=?').run(token)
          return send(401)
        }
        successfulLogin(db,email)
        res.setHeader('Set-Cookie',result.headers.getSetCookie())
        return send(200,{user:{id:current.userId,role:current.role,email}})
      } finally {hashing--}
    }
    if (!user) return send(401)
    if (mediaRequest) {
      if (user.role!=='artist') return send(403)
      if (path?.endsWith('/repair') && !origin.startsWith('http://127.0.0.1:')) return send(403)
      return media.route(req,res,{id:user.id,session:session!.session.id},send)
    }
    if (path==='/api/artist/sync') return user.role==='artist'
      ? media.route(req,res,{id:user.id,session:session!.session.id},send) : send(403)
    return user.role==='listener' ? media.listener(req,res,user.id,send) : send(403)
  }
}
