// cut.ts parses the unified text of a diff the gateway cut at 1 MiB. The
// cut lands on a line break, so the last hunk can arrive with fewer rows
// than its header declares; jsdiff refuses the whole text then, and a tab
// that called it would draw "No changes" over a diff it holds most of. The
// complete hunks are parsed instead, and the caller is told one was
// dropped.
import { diffFromPatch, type DiffLine } from '../../tools/diff'

export interface CutDiff {
  lines: DiffLine[]
  // cut reports that a hunk arrived short of its own counts and was
  // dropped: the text the gateway sent is missing its tail.
  cut: boolean
}

// hunkHeader is a hunk's `@@ -a,b +c,d @@` line, with the optional
// function context a diff may carry after it. A count left out is 1, the
// format's default.
const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

// complete reports a hunk whose rows hold exactly the lines its header
// declares, read the way the format counts them.
function complete(header: string, rows: readonly string[]): boolean {
  const match = hunkHeader.exec(header)
  if (match === null) {
    return false
  }
  const wantOld = match[2] === undefined ? 1 : Number(match[2])
  const wantNew = match[4] === undefined ? 1 : Number(match[4])
  let old = 0
  let added = 0
  for (const row of rows) {
    const mark = row.charAt(0)
    if (mark === '\\') {
      // The no-newline marker describes the row above it.
      continue
    }
    if (mark !== ' ' && mark !== '-' && mark !== '+') {
      return false
    }
    if (mark !== '+') {
      old += 1
    }
    if (mark !== '-') {
      added += 1
    }
  }
  return old === wantOld && added === wantNew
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
    if (!complete(hunk[0], hunk.slice(1))) {
      cut = true
      break
    }
    kept.push(hunk)
  }
  return { lines: diffFromPatch([...header, ...kept.flat()].join('\n')), cut }
}
