import { existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { hashPassword } from 'better-auth/crypto'
import { getMigrations } from 'better-auth/db/migration'

export type Role = 'artist' | 'listener'
export const roles = ['artist','listener'] as const
// An older phone installation keeps its existing database, accounts and HTTPS origin.
// A fresh trial is isolated from both the existing and regular libraries.
export function libraryTarget(trial:boolean, root=resolve(import.meta.dirname,'../.local')) {
  if (trial) return {database:resolve(root,'trial/test.sqlite'),previous:false}
  const regular=resolve(root,'library.sqlite')
  const original=resolve(root,'s03/test.sqlite')
  function hasAccounts(file:string) {
    if (!existsSync(file)) return false
    const db=new DatabaseSync(file,{readOnly:true})
    try {
      return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_role'").get() && configured(db)
    } finally {db.close()}
  }
  const previous=existsSync(original) && !hasAccounts(regular) && hasAccounts(original)
  return {database:previous?original:regular,previous}
}

export const newPassword = () => randomBytes(18).toString('base64url')

export async function openLibrary(path:string) {
  mkdirSync(dirname(path),{ recursive:true })
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON')
    const schema = await getMigrations({database:db,telemetry:{enabled:false}})
    await schema.runMigrations()
    db.exec(`
      CREATE TABLE IF NOT EXISTS library_role (
        role TEXT PRIMARY KEY NOT NULL CHECK(role IN ('artist','listener')),
        userId TEXT UNIQUE NOT NULL REFERENCES user(id) ON DELETE CASCADE,
        generation INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS library_secret (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS login_attempt (bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, until INTEGER NOT NULL);
    `)
    db.prepare('INSERT OR IGNORE INTO library_secret VALUES(1,?)').run(randomBytes(48).toString('hex'))
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function authentication(db:DatabaseSync,origin:string) {
  const secret = db.prepare('SELECT value FROM library_secret WHERE id=1').get()!.value as string
  return betterAuth({
    database:db, baseURL:origin, secret, telemetry:{enabled:false},
    emailAndPassword:{enabled:true,disableSignUp:true,minPasswordLength:12,maxPasswordLength:128},
    session:{expiresIn:60*60*12,disableSessionRefresh:true,cookieCache:{enabled:false}},
    advanced:{
      useSecureCookies:true, cookiePrefix:'leerycs-'+new URL(origin).port,
      defaultCookieAttributes:{httpOnly:true,secure:true,sameSite:'strict',path:'/api/'},
    },
    logger:{disabled:true},
  })
}

function transaction(db:DatabaseSync, work:()=>void) {
  db.exec('BEGIN IMMEDIATE')
  try { work(); db.exec('COMMIT') }
  catch (error) { db.exec('ROLLBACK'); throw error }
}

export function configured(db:DatabaseSync) {
  return db.prepare('SELECT COUNT(*) AS n FROM library_role').get()!.n === 2
}

export type Credentials = Record<Role,{email:string,password:string}>
// Only the owner CLI calls these writes. No signup or reset route exists.
// Use the Better Auth credential format and commit the two roles as a single unit.
export async function provision(db:DatabaseSync, pair:Credentials) {
  if (configured(db)) throw Error('Accounts already exist. Use owner recovery.')
  const rows: {role:Role,address:string,id:string,hash:string}[] = []
  for (const role of roles) {
    const {email,password} = pair[role]
    const address = email.trim().toLowerCase()
    if (address.length>254 || !/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(address)) {
      throw Error('Enter a valid '+role+' email address.')
    }
    if (password.length<12 || password.length>128) throw Error('Use 12 to 128 characters.')
    rows.push({role,address,id:randomUUID(),hash:await hashPassword(password)})
  }
  if (rows[0].address===rows[1].address) throw Error('Use different email addresses.')
  transaction(db,()=>{
    if (db.prepare('SELECT 1 FROM user LIMIT 1').get()) throw Error('Existing accounts cannot be replaced.')
    for (const row of rows) {
      const time=new Date().toISOString()
      db.prepare('INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,0,?,?)')
        .run(row.id,row.role,row.address,time,time)
      db.prepare('INSERT INTO account(id,userId,accountId,providerId,password,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)')
        .run(randomUUID(),row.id,row.id,'credential',row.hash,time,time)
      db.prepare('INSERT INTO library_role(role,userId) VALUES(?,?)').run(row.role,row.id)
    }
  })
}

export function accountFor(db:DatabaseSync, email:string) {
  return db.prepare('SELECT role,userId,generation FROM library_role JOIN user ON user.id=userId WHERE email=?')
    .get(email) as {role:Role,userId:string,generation:number} | undefined
}

export async function recover(db:DatabaseSync, role:Role, password:string) {
  const [email]=await replacePasswords(db,[{role,password}])
  return email
}

// Prepare hashes before taking the write lock. A two-role reset either revokes
// both sets of sessions and changes both passwords, or changes neither.
export async function replacePasswords(db:DatabaseSync, updates:{role:Role,password:string}[]) {
  const rows=await Promise.all(updates.map(async({role,password})=>{
    if (password.length<12 || password.length>128) throw Error('Use 12 to 128 characters.')
    const row=db.prepare('SELECT userId,email FROM library_role JOIN user ON user.id=userId WHERE role=?').get(role)
    if (!row) throw Error('Set up both accounts first.')
    return {role,userId:row.userId,email:String(row.email),hash:await hashPassword(password)}
  }))
  transaction(db,()=>{
    for (const row of rows) {
      const changed=db.prepare("UPDATE account SET password=?,updatedAt=? WHERE userId=? AND providerId='credential'")
        .run(row.hash,new Date().toISOString(),row.userId)
      if (changed.changes!==1) throw Error('No unique password account found.')
      db.prepare('UPDATE library_role SET generation=generation+1 WHERE role=?').run(row.role)
      db.prepare('DELETE FROM session WHERE userId=?').run(row.userId)
      db.prepare('DELETE FROM login_attempt WHERE bucket=?').run(accountBucket(row.email))
    }
  })
  return rows.map(row=>row.email)
}

function accountBucket(email:string) {
  return 'account:'+createHash('sha256').update(email).digest('hex')
}

// Better Auth server API calls do not use the HTTP rate limiter. Reserve a slot
// before hashing, including for unknown emails. Never trust forwarded IP headers.
export function reserveAttempt(db:DatabaseSync, email:string, address:string, now=Date.now()) {
  let retry=0
  const buckets = [[accountBucket(email),5],['ip:'+address,20],['library',60]] as const
  transaction(db,()=>{
    db.prepare('DELETE FROM login_attempt WHERE until<=?').run(now)
    for (const [bucket,limit] of buckets) {
      const row=db.prepare('SELECT until FROM login_attempt WHERE bucket=? AND attempts>=?').get(bucket,limit)
      if (row) retry=Math.max(retry,Math.ceil((Number(row.until)-now)/1000))
    }
    if (retry) return
    for (const [bucket] of buckets) {
      db.prepare('INSERT INTO login_attempt VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1')
        .run(bucket,now+60_000)
    }
  })
  return retry
}

export function successfulLogin(db:DatabaseSync,email:string) {
  db.prepare('DELETE FROM login_attempt WHERE bucket=?').run(accountBucket(email))
}
