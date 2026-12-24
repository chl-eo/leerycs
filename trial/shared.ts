export const chunkSize = 4_000_000
export const revision = 'tones1'
export type Sample = {
  id: string
  label: string
  size: number
  mime: string
  seconds: number
  original?: string
}
