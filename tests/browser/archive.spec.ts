import {test,expect} from '@playwright/test'
import {DatabaseSync} from 'node:sqlite'
import {join,resolve,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {backupLibrary,restoreLibrary} from '../../server/archive.ts'
import {startService} from '../../server/service.ts'
import {session} from './session'

test('R01 · snapshot, isolated restore, play with feedback, reject damaged or occupied destinations',async({page})=>{
  test.setTimeout(60000)
  const {db,login,add,close,database,listener}=await session(page)
  const folder=dirname(database)
  const archive=join(folder,'backup')
  const restore=join(folder,'restored')
  let host:Awaited<ReturnType<typeof startService>>|undefined
  try {
    const version=add('Safe harbor')
    db.prepare("UPDATE track_versions SET visibility='public' WHERE id=?").run(version)
    db.prepare("INSERT INTO version_access(listenerId,versionId) SELECT userId,? FROM library_role WHERE role='listener'").run(version)
    db.prepare("INSERT INTO feedback(versionId,author,message,created,position) VALUES(?,'Listener','Keep this melody',1,2500)").run(version)
    db.prepare("INSERT INTO version_lyrics(versionId,lyrics) VALUES(?,'Hold the line')").run(version)
    db.prepare("INSERT INTO notes(id,owner,title) SELECT ?,userId,'Private note' FROM library_role WHERE role='artist'").run(randomUUID())
    await login()
    const before=await backupLibrary(database,archive)
    expect(before.versions).toBe(1)
    await expect(backupLibrary(database,archive)).rejects.toThrow(/EEXIST/)
    db.exec("UPDATE tracks SET title='After backup';DELETE FROM feedback")
    const restored=await restoreLibrary(archive,restore)
    await expect(restoreLibrary(archive,restore)).rejects.toThrow(/EEXIST/)
    const snapshot=new DatabaseSync(restored.database,{readOnly:true})
    try {
      expect(snapshot.prepare('SELECT count(*) n FROM session').get()?.n).toBe(0)
      expect(snapshot.prepare('SELECT title FROM notes').get()?.title).toBe('Private note')
      expect(snapshot.prepare('SELECT lyrics FROM version_lyrics').get()?.lyrics).toBe('Hold the line')
    } finally {snapshot.close()}
    host=await startService({database:restored.database,bundle:resolve('dist'),port:0})
    await page.goto(host.origin)
    await page.getByLabel('Email address').fill(listener.email)
    await page.getByLabel('Password',{exact:true}).fill(listener.password)
    await page.getByRole('button',{name:'Sign in',exact:true}).click()
    await expect(page.getByText('Safe harbor').first()).toBeVisible()
    const result=await page.evaluate(async version=>{
      const path='/api/listener/shared/'+version
      const feedback=await (await fetch(path+'/feedback')).json()
      const audio=document.querySelector('audio')!
      audio.src=path+'/audio'
      await audio.play()
      return feedback.messages
    },version)
    expect(result).toMatchObject([{message:'Keep this melody',position:2500}])
    await expect.poll(()=>page.locator('audio').evaluate((a:HTMLAudioElement)=>a.currentTime)).toBeGreaterThan(0)
    expect(db.prepare('SELECT title FROM tracks').get()?.title).toBe('After backup')
    expect(db.prepare('SELECT count(*) n FROM feedback').get()?.n).toBe(0)
    writeFileSync(join(archive,'library.sqlite.media',version+'.audio'),'bad')
    await expect(restoreLibrary(archive,join(folder,'damaged'))).rejects.toThrow(/incomplete original/)
    writeFileSync(join(archive,'library.sqlite'),'bad')
    await expect(restoreLibrary(archive,join(folder,'corrupt'))).rejects.toThrow(/verification failed/)
  } finally {await host?.close();await close()}
})
