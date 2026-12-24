import { build } from 'vite'
import { PNG } from 'pngjs'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { output } from './server.ts'

await build({ root:'trial/client', configFile:false, publicDir:false, build:{
  outDir:output, emptyOutDir:true, target:'es2022',
} })
const icons = [192,512].map(size => {
  const png = new PNG({ width:size, height:size })
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const col = x/size*10-5
    const peak = [1,2,3,1.6,0.9][Math.round(col)+2]
    const active = Math.abs(col-Math.round(col)) < 0.29 && Math.abs(y/size*10-5) < peak
    png.data.set(active ? [189,250,188,255] : [21,92,65,255], (y*size+x)*4)
  }
  const src = '/icon-'+size+'.png'
  writeFileSync(join(output,src),PNG.sync.write(png))
  return { src, sizes:size+'x'+size, type:'image/png' }
})
writeFileSync(join(output,'trial.webmanifest'),JSON.stringify({
  name:'leerycs · Device trial',short_name:'S02 trial',start_url:'/',scope:'/',
  display:'standalone',background_color:'#f4f6f0',theme_color:'#155c41',icons,
}))
const worker = readFileSync('trial/offline.js','utf8')
const hash = createHash('sha256').update(worker)
const files = readdirSync(output,{ recursive:true, encoding:'utf8', withFileTypes:true })
  .filter(f => f.isFile()).map(f => {
    const path = join(f.parentPath,f.name)
    hash.update(readFileSync(path))
    return path.slice(output.length).replaceAll('\\','/')
  })
writeFileSync(join(output,'sw.js'), worker.replace('__VERSION__',hash.digest('hex'))
  .replace('__FILES__',JSON.stringify([...files,'/catalog'])))
