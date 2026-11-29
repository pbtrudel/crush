import { documentFileName, matchedSuffixLength } from './suffix'

// maxPreviewChars and maxPreviewLines bound what a preview hands a
// renderer: a 32 MiB log would stall the tab, and a reader needs the head.
export const maxPreviewChars = 512 * 1024
export const maxPreviewLines = 5000

export type TextView = 'markdown' | 'code'

const markdownSuffixes = ['md', 'markdown', 'mdown', 'mkd']

export function textViewFor(path: string): TextView {
  return matchedSuffixLength(documentFileName(path), markdownSuffixes) > 0 ? 'markdown' : 'code'
}

export interface ClippedText {
  text: string
  clipped: 'size' | 'lines' | null
}

// clipPreview keeps the first maxPreviewChars, cut at the last line break
// before them (or before a surrogate pair's second half when there is no
// break), then the first maxPreviewLines lines.
export function clipPreview(text: string): ClippedText {
  let out = text
  let clipped: ClippedText['clipped'] = null
  if (out.length > maxPreviewChars) {
    const lastBreak = out.lastIndexOf('\n', maxPreviewChars - 1)
    let cut = lastBreak > 0 ? lastBreak + 1 : maxPreviewChars
    const code = out.charCodeAt(cut - 1)
    if (lastBreak <= 0 && code >= 0xd800 && code <= 0xdbff) {
      cut--
    }
    out = out.slice(0, cut)
    clipped = 'size'
  }
  let breaks = 0
  for (let index = out.indexOf('\n'); index !== -1; index = out.indexOf('\n', index + 1)) {
    breaks++
    if (breaks === maxPreviewLines) {
      if (index + 1 < out.length) {
        out = out.slice(0, index + 1)
        clipped = 'lines'
      }
      break
    }
  }
  return { text: out, clipped }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

// clipNote says how much of a cut preview shows. The cap is spelled as a
// whole number: formatSize would read it as 512.0 KiB.
export function clipNote(clipped: 'size' | 'lines', size: number): string {
  if (clipped === 'lines') {
    return `Showing the first ${maxPreviewLines.toLocaleString('en-US')} lines.`
  }
  return `Showing the first ${maxPreviewChars / 1024} KiB of ${formatSize(size)}.`
}
