export const maxPhotoBytes=20_000_000
export const maxPhotoPixels=50_000_000
export const coverSide=1024
export const unreadablePhoto='Choose a readable JPEG, PNG or WebP photo.'
export const oversizedPhoto='Choose a photo up to 20 MB.'
export const invalidDimensions='Choose a photo up to 50 megapixels and 10,000 pixels per side.'

export function validDimensions(width:number,height:number) {
  return width>0 && height>0 && width<=10_000 && height<=10_000 && width*height<=maxPhotoPixels
}

// A quick filter before handing bytes to a decoder. Never trust a file extension.
export function photoKind(header:Uint8Array) {
  if (header[0]===255 && header[1]===216 && header[2]===255) return 'jpeg'
  if ([137,80,78,71,13,10,26,10].every((byte,i)=>header[i]===byte)) return 'png'
  const tag=(offset:number)=>String.fromCharCode(...header.subarray(offset,offset+4))
  if (tag(0)==='RIFF' && tag(8)==='WEBP') return 'webp'
  if (tag(4)==='ftyp' && ['heic','heix','mif1','hevc','hevx'].includes(tag(8))) return 'heic'
  return null
}
