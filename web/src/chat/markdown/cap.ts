// fenceAt matches the marker that opens a line's code fence: up to three
// spaces of indent, then three or more backticks or tildes. The info string
// after the marker is ignored.
const fenceAt = /^ {0,3}(`{3,}|~{3,})/

// Fence is the code block a source has open at the cap: the marker
// character and how many of it opened the block.
interface Fence {
  char: string
  length: number
}

// closesFence says the line closes the open fence: up to three spaces of
// indent, the same marker character at least as many times as it opened
// with, and nothing but spaces or tabs after it.
function closesFence(line: string, open: Fence): boolean {
  const marker = /^ {0,3}(`+|~+)[ \t]*$/.exec(line)
  return marker !== null && marker[1][0] === open.char && marker[1].length >= open.length
}

// splitAtCap cuts a source that is longer than cap into a head that still
// renders as Markdown and a tail that renders as text. The cut is the last
// blank-line paragraph break at or before cap that is not inside a code
// fence, so a streamed reply that grows past the cap keeps the same head:
// the break it chose stays the last one before the cap. With no such break
// the whole source is tail.
export function splitAtCap(source: string, cap: number): { head: string; tail: string } {
  if (source.length <= cap) {
    return { head: source, tail: '' }
  }
  let open: Fence | null = null
  let cut = -1
  let lineStart = 0
  while (lineStart <= cap) {
    const newline = source.indexOf('\n', lineStart)
    const lineEnd = newline < 0 ? source.length : newline
    const line = source.slice(lineStart, lineEnd)
    if (open === null) {
      const marker = fenceAt.exec(line)
      if (marker !== null) {
        open = { char: marker[1][0], length: marker[1].length }
      }
    } else if (closesFence(line, open)) {
      open = null
    }
    // A break is the newline that ends a line followed by an empty line.
    if (open === null && newline >= 0 && newline <= cap && source[newline + 1] === '\n') {
      cut = newline
    }
    if (newline < 0) {
      break
    }
    lineStart = newline + 1
  }
  if (cut < 0) {
    return { head: '', tail: source }
  }
  return { head: source.slice(0, cut), tail: source.slice(cut) }
}
