import { clsx } from 'clsx'
import { useLayoutEffect, useMemo, useRef } from 'react'

import { isAtEnd } from '../conversation/scroll'
import { parseAnsi } from './ansi'
import { clipChars, lineAlignWindow, maxOutputChars, thousands } from './clip'
import { useReveal } from './reveal'
import styles from './Terminal.module.css'

export interface TerminalProps {
  command?: string
  output: string
  maxLines?: number
  // revealKey names the revealed state in the environment, the same way an
  // OutputBlock does, so "Show all" survives the log remounting the row.
  revealKey?: string
  // follow reads a running command from its newest line: the window is the
  // tail of the output, the view stays at the bottom while the person has
  // not scrolled up, and "Show all" is gone, because a live card parses the
  // window it shows and never the whole run. A finished row keeps the head
  // of its output and its reveal.
  follow?: boolean
}

interface Clipped {
  text: string
  // earlier counts the run's lines the window leaves out. Head mode says its
  // clip through the "Show all" label instead and answers zero.
  earlier: number
  lines: number
  clipped: boolean
  charClipped: boolean
}

// countLines counts a document's lines without letting a final newline add
// an empty one.
function countLines(text: string): number {
  const end = text.endsWith('\n') ? text.length - 1 : text.length
  let lines = 1
  for (let index = 0; index < end; index += 1) {
    if (text.charCodeAt(index) === 10) {
      lines += 1
    }
  }
  return lines
}

// trimEnd drops the one newline a command leaves behind. A terminal shows
// the cursor on the next row, not a row of its own, and a card must not end
// in a blank line or call a full maxLines of output clipped.
function trimEnd(text: string): string {
  return text.endsWith('\n') ? text.slice(0, -1) : text
}

// clipLines cuts output to maxLines lines and maxOutputChars characters
// before it is parsed. Parsing is a regular expression over the whole
// string and a tool result can be megabytes, so the scan stops at the
// limit: only the text a reader can see is parsed, and the reveal parses
// the rest once.
function clipLines(text: string, maxLines: number): Clipped {
  let end = text.length
  let shown = 1
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) {
      shown += 1
      if (shown > maxLines) {
        end = index
        break
      }
    }
  }
  const lineClipped = shown > maxLines
  let visible = text.slice(0, end)
  let charClipped = false
  if (visible.length > maxOutputChars) {
    visible = clipChars(visible, maxOutputChars)
    charClipped = true
  }
  const clipped = lineClipped || charClipped
  return { text: visible, earlier: 0, lines: clipped ? countLines(text) : shown, clipped, charClipped }
}

// clipTail cuts output to its last maxLines lines and its last maxOutputChars
// characters, ahead of the parse. A run holds its last 256 KiB, so a chunk
// costs a scan of that window and a parse of the visible tail alone: the
// whole output is never handed to the escapes.
//
// A character cut that lands inside a line starts at the next line instead,
// when that line begins within lineAlignWindow of the cut: half a line reads
// as a glitch, and half an escape sequence reads as its own bytes. A line
// longer than the window is kept from the raw cut: its only newline is too
// far to align to, and aligning there would empty the pre.
function clipTail(text: string, maxLines: number): Clipped {
  const total = countLines(text)
  let start = 0
  let line = 1
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (text.charCodeAt(index) !== 10) {
      continue
    }
    line += 1
    if (line > maxLines) {
      start = index + 1
      break
    }
  }
  let visible = text.slice(start)
  if (visible.length > maxOutputChars) {
    let cut = visible.length - maxOutputChars
    // The window starts on a whole character: half a surrogate pair renders
    // as a replacement glyph.
    const unit = visible.charCodeAt(cut)
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      cut += 1
    }
    const newline = visible.indexOf('\n', cut)
    if (newline >= 0 && newline - cut <= lineAlignWindow) {
      cut = newline + 1
    }
    visible = visible.slice(cut)
  }
  const earlier = Math.max(0, total - countLines(visible))
  return { text: visible, earlier, lines: total, clipped: earlier > 0, charClipped: false }
}

// unclipped is the whole document, for a row the person revealed.
function unclipped(text: string): Clipped {
  return { text, earlier: 0, lines: 0, clipped: false, charClipped: false }
}

// Terminal is a command and its output, coloured from the ANSI escapes.
// The escapes become classes only: the CSP forbids inline style, and no
// control sequence ever reaches the DOM.
export default function Terminal({
  command = '',
  output,
  maxLines = 200,
  revealKey,
  follow = false,
}: TerminalProps) {
  const { all, reveal } = useReveal(revealKey)
  // The clip is memoised by the output, and the parse by the clipped text,
  // so a re-render costs neither scan nor regex.
  const text = useMemo(() => trimEnd(output), [output])
  const shown = useMemo(
    () => (follow ? clipTail(text, maxLines) : all ? unclipped(text) : clipLines(text, maxLines)),
    [all, follow, text, maxLines],
  )
  const lines = useMemo(() => parseAnsi(shown.text), [shown.text])
  // The label names the limit that cut the text. The character cap runs
  // last, so where both apply it is the one to say.
  const showAll = shown.charClipped
    ? `Show all (${thousands(text.length)} K characters)`
    : `Show all ${shown.lines} lines`

  // The followed view stays at the bottom while the person has not scrolled
  // up. Scrolling up is a request to read, so the stream leaves the view
  // where it was put until the person returns to the end; the log's own
  // slack decides what counts as the end.
  const outputNode = useRef<HTMLPreElement>(null)
  const pinned = useRef(true)
  useLayoutEffect(() => {
    const node = outputNode.current
    if (!follow || node === null || !pinned.current) {
      return
    }
    node.scrollTop = node.scrollHeight
  }, [follow, shown.text])
  return (
    <div className={styles.terminal}>
      {command !== '' ? (
        <div className={styles.command}>
          <span className={styles.prompt} aria-hidden="true">
            $
          </span>
          <span>{command}</span>
        </div>
      ) : null}
      {shown.earlier > 0 ? <div className={styles.earlier}>… {shown.earlier} earlier lines</div> : null}
      {output !== '' ? (
        <pre
          ref={outputNode}
          // A capped output scrolls, so the keyboard has to reach it: a
          // scrollable region that is not focusable is a WCAG 2.1.1 failure
          // (axe's scrollable-region-focusable). A role lets the label
          // stand: aria-label is prohibited on a bare pre.
          role="group"
          tabIndex={0}
          aria-label="Command output"
          className={clsx(styles.output, follow && styles.outputFollow)}
          onScroll={(event) => {
            if (follow) {
              pinned.current = isAtEnd(event.currentTarget)
            }
          }}
        >
          {lines.map((line, index) => (
            <span key={index} className={styles.line}>
              {line.map((span, position) =>
                span.classes.length === 0 ? (
                  span.text
                ) : (
                  <span key={position} className={clsx(span.classes.map((name) => styles[name]))}>
                    {span.text}
                  </span>
                ),
              )}
            </span>
          ))}
        </pre>
      ) : null}
      {!follow && shown.clipped ? (
        <button type="button" className={styles.more} onClick={reveal}>
          {showAll}
        </button>
      ) : null}
    </div>
  )
}
