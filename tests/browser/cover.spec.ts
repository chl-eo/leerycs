import { test,expect } from '@playwright/test'
import { mkdtempSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { openLibrary,provision,newPassword } from '../../server/accounts.ts'
import { startService } from '../../server/service.ts'
import { fixtures } from '../../trial/samples.ts'

test('A05 · choose, preview, cancel, replace and restore default artwork',async({page},info)=>{
  test.setTimeout(60000)
  const folder=mkdtempSync(join(tmpdir(),'s06-browser-'))
  const database=join(folder,'private.sqlite')
  const artist={email:'artist@example.com',password:newPassword()}
  const db=await openLibrary(database)
  await provision(db,{artist,listener:{email:'listener@example.com',password:newPassword()}})
  const tls=process.env.S04_WIFI==='1'?(await import('../../server/phone.ts')).phoneTLS():undefined
  const service=await startService({bundle:resolve('dist'),database,port:0,tls})
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  try {
    const photo=async(background:string)=>({name:'photo.jpg',mimeType:'image/jpeg',
      buffer:await sharp({create:{width:500,height:320,channels:3,background}}).jpeg().toBuffer()})
    const first=await photo('#ed996b')
    const second=await photo('#5541b9')
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    const dialog=page.getByRole('dialog')
    const thumbnail=page.locator('.recording img')
    const preview=dialog.locator('img')
    const edit=async()=>{
      await page.getByText('Daylight',{exact:true}).click()
      await button('Edit details').click()
    }
    const choose=async(name:string,file:typeof first)=>{
      const picker=page.waitForEvent('filechooser')
      await button(name).click()
      await (await picker).setFiles(file)
    }
    await page.goto(service.origin)
    await page.getByLabel('Email address').fill(artist.email)
    await page.getByLabel('Password',{exact:true}).fill(artist.password)
    await button('Sign in').click()
    await button('Import audio').click()
    await dialog.getByLabel('Audio file').setInputFiles({name:'test.m4a',mimeType:'audio/mp4',buffer:fixtures().chunk('m4a',0)!})
    await dialog.getByRole('button',{name:'Import audio'}).click()
    await button('Finish upload').click({timeout:15000})
    await dialog.getByLabel('Track title').fill('Daylight')
    await expect(preview).toHaveAttribute('src','/stillwater.svg')
    await choose('Choose photo',{...first,buffer:Buffer.from('fake')})
    await expect(dialog.getByRole('alert')).toContainText('readable')
    await choose('Choose photo',first)
    await expect(preview).toHaveAttribute('src',/^blob:/)
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(button('Save track')).toBeInViewport({ratio:1})
    await page.screenshot({path:info.outputPath('cover-import.png')})
    await button('Save track').click()
    await expect(thumbnail).toHaveAttribute('src',/\/cover\//)
    const original=(await thumbnail.getAttribute('src'))!
    await page.reload()
    await page.setViewportSize({width:375,height:812})
    await edit()
    await expect(preview).toHaveAttribute('src',original)
    await expect(preview).toHaveJSProperty('naturalWidth',320)
    await choose('Replace photo',second)
    await expect(preview).toHaveAttribute('src',/^blob:/)
    await expect(thumbnail).toHaveAttribute('src',original)
    await page.screenshot({path:info.outputPath('cover-phone.png')})
    await button('Cancel').click()
    await page.reload()
    await expect(thumbnail).toHaveAttribute('src',original)
    await button('Use Evergreen dark mode').click()
    await edit()
    await choose('Replace photo',second)
    await expect(preview).toHaveAttribute('src',/^blob:/)
    await button('Save changes').click()
    await expect(thumbnail).not.toHaveAttribute('src',original)
    const updated=(await thumbnail.getAttribute('src'))!
    expect(updated).toContain('/cover/')
    await page.reload()
    await edit()
    await expect(preview).toHaveAttribute('src',updated)
    await button('Remove cover').click()
    await expect(preview).toHaveAttribute('src','/stillwater.svg')
    await button('Undo removal').click()
    await expect(preview).toHaveAttribute('src',updated)
    await button('Remove cover').click()
    await page.setViewportSize({width:320,height:640})
    await button('Save changes').scrollIntoViewIfNeeded()
    expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true)
    await page.screenshot({path:info.outputPath('cover-default.png')})
    await button('Save changes').click()
    await expect(thumbnail).toHaveAttribute('src','/stillwater.svg')
    await page.reload()
    await expect(thumbnail).toHaveAttribute('src','/stillwater.svg')
    expect(db.prepare('SELECT * FROM track_covers').all()).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await service.close()
    db.close()
    rmSync(folder,{recursive:true,force:true,maxRetries:4})
  }
})
