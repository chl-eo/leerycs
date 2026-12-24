import { afterAll, describe, expect, test } from 'vitest'
import { createServer, get } from 'node:https'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { credentials, issue } from '../trial/certs.ts'
import { fixtures } from '../trial/samples.ts'
import { handler } from '../trial/server.ts'

describe('S02 isolated fixtures',()=>{
  const temp = mkdtempSync(join(tmpdir(),'s02-certs-'))
  afterAll(()=>rmSync(temp,{recursive:true,force:true}))
  const samples = fixtures()
  test('50 distinct tones with exact WAV bounds and valid copy headers',()=>{
    const wavs=samples.catalog.filter(s=>s.id.startsWith('wav'))
    expect(wavs.reduce((n,s)=>n+s.size,0)).toBe(5_000_000_000)
    // Compare a loud passage. The first samples round to silence during the fade-in.
    expect(new Set(wavs.map(s=>samples.chunk(s.id,0)!.subarray(88244,88500).toString('hex'))).size).toBe(50)
    expect(samples.chunk('wav1',0)!.readUInt32LE(40)).toBe(99_999_956)
    expect(samples.chunk('wav1',24)?.length).toBe(4_000_000)
    expect(samples.chunk('wav1',25)).toBeUndefined()
    expect(samples.chunk('wav1',-1)).toBeUndefined()
    for (const id of ['mp3','m4a','wv']) {
      const copy=samples.chunk(id+'-copy',0)!
      expect(copy.readUInt32LE(4)).toBe(copy.length-8)
      expect(copy.readUInt32LE(copy.indexOf('data')+4)/88200).toBeCloseTo(8,0)
    }
  })
  test('HTTPS requires the issuing root and serves only the trial',async()=>{
    const ip='127.0.0.1'
    await issue(temp,ip)
    const {key,cert,root}=credentials(temp,ip)
    expect(()=>credentials(temp,'127.0.0.2')).toThrow()
    const server=createServer({key,cert})
    server.listen(0,ip)
    await once(server,'listening')
    try {
      const address=server.address()
      if (!address || typeof address==='string') throw Error('Expected local test address')
      const host=ip+':'+address.port
      const bundle=join(temp,'bundle')
      mkdirSync(bundle)
      server.on('request',handler(host,samples,false,bundle))
      function fetchTrial(path:string,ca?:string) {
        return new Promise<{status?:number,digest?:string|string[],body:Buffer}>((resolve,reject)=>{
          get('https://'+host+path,{ca,agent:false},res=>{
            const chunks:Buffer[]=[]
            res.on('data',data=>chunks.push(data))
            res.on('end',()=>resolve({status:res.statusCode,digest:res.headers['x-digest'],body:Buffer.concat(chunks)}))
          }).on('error',reject)
        })
      }
      await expect(fetchTrial('/probe')).rejects.toThrow()
      const ca=root.toString()
      expect(JSON.parse((await fetchTrial('/probe',ca)).body.toString()).computerTrusted).toBe(false)
      expect((await fetchTrial('/server.key',ca)).status).toBe(404)
      expect((await fetchTrial('/library.sqlite',ca)).status).toBe(404)
      const res=await fetchTrial('/chunk/wav1/0',ca)
      expect(res.body.length).toBe(4_000_000)
      expect(res.digest).toBe(createHash('sha256').update(res.body).digest('hex'))
    } finally {server.close()}
  })
})
