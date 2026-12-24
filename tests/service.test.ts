import { afterEach, beforeEach, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { request } from 'node:http'
import { startService } from '../server/service.ts'

let directory: string
let service: Awaited<ReturnType<typeof startService>>
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'leerycs-unit-'))
  writeFileSync(join(directory, 'index.html'), '<main>test library</main>')
  service = await startService({ bundle: directory, database: join(directory, 'test.sqlite'), port: 0 })
})
afterEach(async () => {
  await service.close()
  rmSync(directory, { recursive: true, force: true })
})

it('serves a local UI with empty, separate Better Auth tables and no public Better Auth router', async () => {
  expect(new URL(service.origin).hostname).toBe('127.0.0.1')
  const db = new DatabaseSync(join(directory, 'test.sqlite'), { readOnly: true })
  try {
    expect(db.prepare('SELECT count(*) AS count FROM user').get()).toMatchObject({ count: 0 })
    expect(db.prepare('SELECT count(*) AS count FROM session').get()).toMatchObject({ count: 0 })
  } finally {
    db.close()
  }
  expect(await (await fetch(service.origin)).text()).toContain('test library')
  for (const path of ['/api/auth/session', '/test.sqlite', '/.local/library.sqlite', '/server/start.ts']) {
    expect((await fetch(service.origin + path)).status).toBe(404)
  }
  expect((await fetch(service.origin, { method: 'POST' })).status).toBe(405)
})

it('limits the shortcut to the health probe and checks Host', async () => {
  const headers = { Origin: 'null' }
  const probe = await fetch(service.origin + '/api/health', { headers })
  expect(probe.headers.get('access-control-allow-origin')).toBe('null')
  expect(await probe.json()).toEqual({ service: 'leerycs' })
  expect((await fetch(service.origin, { headers })).headers.has('access-control-allow-origin')).toBe(false)
  const code = await new Promise((resolve, reject) => {
    request(service.origin, { headers: { Host: 'other.invalid' } }, response => {
      response.resume()
      resolve(response.statusCode)
    }).on('error', reject).end()
  })
  expect(code).toBe(403)
})
