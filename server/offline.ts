import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'

const icons=[192,512].map(size=>{
  const png=new PNG({width:size,height:size})
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const col=x/size*10-5
    const peak=[1,2,3,1.6,0.9][Math.round(col)+2]
    const ink=Math.abs(col-Math.round(col))<0.29 && Math.abs(y/size*10-5)<peak
    png.data.set(ink?[206,255,221,255]:[21,92,65,255],(y*size+x)*4)
  }
  const src='/library-'+size+'.png'
  writeFileSync('dist'+src,PNG.sync.write(png))
  return {src,sizes:size+'x'+size,type:'image/png'}
})
writeFileSync('dist/library.webmanifest',JSON.stringify({
  name:'leerycs',short_name:'leerycs',start_url:'/',scope:'/',display:'standalone',
  theme_color:'#155c41',background_color:'#f4f6f0',icons,
}))

// Cache only the public shell. Authentication and all data requests always use the host.
const worker=readFileSync('server/worker.js','utf8')
const hash=createHash('sha256').update(worker)
const files=readdirSync('dist',{recursive:true,encoding:'utf8'}).filter(name=>
  /\.(?:css|js|html|png|svg|webmanifest)$/.test(name) && name!=='sw.js'
).map(name=>{
  hash.update(readFileSync('dist/'+name))
  return '/'+name.replaceAll('\\','/')
})
writeFileSync('dist/sw.js',worker.replace('__VERSION__',hash.digest('hex')).replace('__FILES__',JSON.stringify(files)))
