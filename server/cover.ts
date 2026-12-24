import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { coverSide, invalidDimensions, maxPhotoBytes, maxPhotoPixels, oversizedPhoto,
  photoKind, unreadablePhoto, validDimensions } from '../shared/cover.ts'

export class CoverError extends Error {}

export async function prepareCover(input:Uint8Array) {
  if (input.length>maxPhotoBytes) throw new CoverError(oversizedPhoto)
  const kind=photoKind(input)
  if (!kind || kind==='heic') throw new CoverError(unreadablePhoto)
  try {
    const image=sharp(input,{limitInputPixels:maxPhotoPixels,failOn:'warning'})
    const info=await image.metadata()
    if (info.format!==kind || (info.pages??1)!==1) throw new CoverError('Choose a single, still photo.')
    if (!validDimensions(info.width,info.height)) throw new CoverError(invalidDimensions)
    // Apply the camera orientation before cropping. Re-encoding without
    // keepMetadata drops GPS, EXIF, XMP and any trailing input bytes.
    const side=Math.min(coverSide,info.width,info.height)
    return await image.autoOrient().resize(side,side,{fit:'cover',position:'centre'})
      .webp({quality:88}).toBuffer()
  } catch (error) {
    if (error instanceof CoverError) throw error
    if (error instanceof Error && error.message.includes('pixel limit')) throw new CoverError(invalidDimensions)
    throw new CoverError(unreadablePhoto)
  }
}

// The caller already holds the track write transaction. Each version has
// at most one cover, and a replacement invalidates the previous image URL.
export function saveCover(db:DatabaseSync,versionId:string,cover:Buffer|null|undefined) {
  if (cover===undefined) return
  if (cover===null) {
    db.prepare('DELETE FROM track_covers WHERE versionId=?').run(versionId)
    return
  }
  db.prepare(`INSERT INTO track_covers(versionId,id,webp) VALUES (?,?,?)
    ON CONFLICT(versionId) DO UPDATE SET id=excluded.id,webp=excluded.webp`)
    .run(versionId,randomUUID(),cover)
}
