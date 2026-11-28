// fenceLine matches a line that opens or closes a fenced code block. Only
// the marker matters for counting; the info string after it is ignored.
const fenceLine = /^ {0,3}(?:`{3,}|~{3,})/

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
  let open = false
  let cut = -1
  let lineStart = 0
  while (lineStart <= cap) {
    const newline = source.indexOf('\n', lineStart)
    const lineEnd = newline < 0 ? source.length : newline
    if (fenceLine.test(source.slice(lineStart, lineEnd))) {
      open = !open
    }
    // A break is the newline that ends a line followed by an empty line.
    if (!open && newline >= 0 && newline <= cap && source[newline + 1] === '\n') {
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
