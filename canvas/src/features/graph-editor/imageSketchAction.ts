import type { openImageSketch } from './ImageSketchReview'

export const imageSketchCommand = '/canvas.project @image @canvas #canvas #sketch'
export function isImageSketchCommand(input: string) {
  return input.trim().replace(/\s+/g, ' ') === imageSketchCommand
}
export async function reviewImageSketch(input: Parameters<typeof openImageSketch>[0] = {}) {
  const { openImageSketch } = await import('./ImageSketchReview')
  openImageSketch(input)
}
