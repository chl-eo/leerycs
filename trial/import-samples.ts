import { closeSync, mkdirSync, openSync, writeFileSync, writeSync, ftruncateSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fixtures } from './samples.ts'

const folder=resolve('.local','s04-samples')
mkdirSync(folder,{recursive:true})
const samples=fixtures()
for (const ext of ['mp3','m4a']) {
  writeFileSync(join(folder,'Eight seconds.'+ext),samples.chunk(ext,0)!)
}
const wav=openSync(join(folder,'Long recording.wav'),'w')
try {
  for (let index=0;index<25;index++) writeFileSync(wav,samples.chunk('wav1',index)!)
} finally {closeSync(wav)}
const large=openSync(join(folder,'Too large.mp3'),'w')
try {
  writeSync(large,samples.chunk('mp3',0)!)
  ftruncateSync(large,25_000_001)
} finally {closeSync(large)}
writeFileSync(join(folder,'Wrong extension.wav'),samples.chunk('m4a',0)!)
console.log('S04 synthetic recordings and rejection examples are in',folder)
