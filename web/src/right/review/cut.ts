// cut.ts parses the unified text of a diff the gateway cut at 1 MiB. The
// cut lands on a line break, so the last hunk can arrive with fewer rows
// than its header declares; jsdiff refuses the whole text then, and a tab
// that called it would draw "No changes" over a diff it holds most of. The
// short last hunk is kept with its header rewritten to the rows that
// arrived, so a reader sees every row the gateway sent; a last hunk the cut
// left with no rows at all, and a hunk holding a row the format does not
// allow, are dropped. Either way the caller is told the text was cut.
import { diffFromPatch, type DiffLine } from '../../tools/diff'

export interface CutDiff {
  lines: DiffLine[]
  // cut reports that a hunk was short of its own counts, or held a row the
  // format does not allow: the text the gateway sent is missing its tail.
  cut: boolean
}

// hunkHeader is a hunk's `@@ -a,b +c,d @@` line, with the optional
// function context a diff may carry after it. A count left out is 1, the
// format's default.
const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

interface Counts {
  old: number
  added: number
  valid: boolean
}

// counted reads how many old and new lines a hunk's rows hold, and whether
// every row is one the format allows.
function counted(rows: readonly string[]): Counts {
  let old = 0
  let added = 0
  for (const row of rows) {
    const mark = row.charAt(0)
    if (mark === '\\') {
      // The no-newline marker describes the row above it.
      continue
    }
    if (mark !== ' ' && mark !== '-' && mark !== '+') {
      return { old, added, valid: false }
    }
    if (mark !== '+') {
      old += 1
    }
    if (mark !== '-') {
      added += 1
    }
  }
  return { old, added, valid: true }
}

interface Head {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
}

function head(header: string): Head | null {
  const match = hunkHeader.exec(header)
  if (match === null) {
    return null
  }
  return {
    oldStart: Number(match[1]),
    oldCount: match[2] === undefined ? 1 : Number(match[2]),
    newStart: Number(match[3]),
    newCount: match[4] === undefined ? 1 : Number(match[4]),
  }
}

export function diffFromCutPatch(unified: string): CutDiff {
  const rows = unified.split('\n')
  // A text that ends at a line break splits into a last empty row, which
  // is not one of the diff's rows.
  while (rows.length > 0 && rows[rows.length - 1] === '') {
    rows.pop()
  }
  // The header stands before the first hunk; a hunk starts at its own @@
  // line, and no row of a body this format allows starts with one.
  const header: string[] = []
  const hunks: string[][] = []
  for (const row of rows) {
    if (row.startsWith('@@')) {
      hunks.push([row])
    } else if (hunks.length === 0) {
      header.push(row)
    } else {
      hunks[hunks.length - 1].push(row)
    }
  }
  const kept: string[][] = []
  let cut = false
  for (const hunk of hunks) {
    const counts = counted(hunk.slice(1))
    const declared = head(hunk[0])
    if (!counts.valid || declared === null) {
      // A row the format does not allow, or a header that is not one:
      // this hunk and everything after it cannot be trusted.
      cut = true
      break
    }
    if (counts.old === declared.oldCount && counts.added === declared.newCount) {
      kept.push(hunk)
      continue
    }
    // The cut landed right after this hunk's header, so none of its rows
    // arrived: a header rewritten to zero counts is a hunk jsdiff refuses,
    // and an empty one draws nothing. The hunk is dropped, and nothing
    // follows a cut.
    if (counts.old === 0 && counts.added === 0) {
      cut = true
      break
    }
    // The cut landed inside this hunk: its header is rewritten to the rows
    // that arrived, so the part is drawn instead of the whole text being
    // refused. Nothing follows a cut hunk.
    kept.push([`@@ -${declared.oldStart},${counts.old} +${declared.newStart},${counts.added} @@`, ...hunk.slice(1)])
    cut = true
    break
  }
  return { lines: diffFromPatch([...header, ...kept.flat()].join('\n')), cut }
}
