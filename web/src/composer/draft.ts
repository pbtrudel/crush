// DraftPart is one piece of what the person is writing: text, or a chip.
// A mention names a workspace file, a skill a skill to attach, and a
// command the Crush action a leading chip dispatches to.
export type DraftPart =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; path: string }
  | { kind: 'skill'; name: string }
  | { kind: 'command'; id: string; label: string }

export interface Draft {
  parts: DraftPart[]
}

export const emptyDraft: Draft = { parts: [] }

// ChipPart is a part that draws a chip; text never does.
export type ChipPart = Exclude<DraftPart, { kind: 'text' }>

// chipPartFrom reads a chip part from typed, pasted or stored data. A
// chip with a blank label, path, name or id cannot be opened, sent or
// announced, so it is not a chip at all.
export function chipPartFrom(value: unknown): ChipPart | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const part = value as Record<string, unknown>
  switch (part.kind) {
    case 'mention':
      return typeof part.path === 'string' && part.path.trim() !== ''
        ? { kind: 'mention', path: part.path }
        : null
    case 'skill':
      return typeof part.name === 'string' && part.name.trim() !== ''
        ? { kind: 'skill', name: part.name }
        : null
    case 'command':
      return typeof part.id === 'string' &&
        part.id.trim() !== '' &&
        typeof part.label === 'string' &&
        part.label.trim() !== ''
        ? { kind: 'command', id: part.id, label: part.label }
        : null
    default:
      return null
  }
}

// placeholderChars are the characters that stand for a chip in the
// editor's text projection (U+FFFC, as in DSH's detect projection) and
// DSH's legacy reference placeholders (U+E100 to U+E11D). A literal one
// in typed, pasted or stored text could forge a chip's offset, so
// external text never keeps one.
const placeholderChars = /[\uE100-\uE11D\uFFFC]/gu

export function sanitizeText(text: string): string {
  return text.replace(placeholderChars, '')
}

// normalizeDraft merges neighbouring text, drops empty text and strips
// placeholders, so two drafts that read the same compare equal. A chip
// whose label, path, name or id is blank cannot be drawn or sent, so it
// is dropped here rather than failing the whole draft.
export function normalizeDraft(parts: readonly DraftPart[]): Draft {
  const out: DraftPart[] = []
  for (const part of parts) {
    if (part.kind !== 'text') {
      const chip = chipPartFrom(part)
      if (chip !== null) {
        out.push(chip)
      }
      continue
    }
    const text = sanitizeText(part.text)
    if (text === '') {
      continue
    }
    const last = out.at(-1)
    if (last?.kind === 'text') {
      out[out.length - 1] = { kind: 'text', text: last.text + text }
    } else {
      out.push({ kind: 'text', text })
    }
  }
  return { parts: out }
}

export function textDraft(text: string): Draft {
  return normalizeDraft([{ kind: 'text', text }])
}

export function isDraftEmpty(draft: Draft): boolean {
  return draft.parts.every((part) => part.kind === 'text' && part.text.trim() === '')
}

// remainderAfter returns the part of full that follows sent, when sent is
// a prefix of it. Only the last sent text may have grown, since text typed
// during a send appends at the caret; an edit inside the sent text or a
// different chip order is not a prefix, and then the whole full draft is
// the remainder.
export function remainderAfter(full: Draft, sent: Draft): Draft {
  let at = 0
  for (let index = 0; index < sent.parts.length; index += 1) {
    const part = sent.parts[index]
    const next = full.parts[at]
    if (next === undefined) {
      return full
    }
    if (part.kind === 'text' && next.kind === 'text' && next.text.startsWith(part.text)) {
      if (next.text !== part.text) {
        return index === sent.parts.length - 1
          ? normalizeDraft([
              { kind: 'text', text: next.text.slice(part.text.length) },
              ...full.parts.slice(at + 1),
            ])
          : full
      }
    } else if (part.kind === 'text' || JSON.stringify(part) !== JSON.stringify(next)) {
      return full
    }
    at += 1
  }
  return normalizeDraft(full.parts.slice(at))
}

// chipLabel is the text a chip shows and copies as.
export function chipLabel(part: DraftPart): string {
  switch (part.kind) {
    case 'text':
      return part.text
    case 'mention':
      return `@${part.path}`
    case 'skill':
      return `/${part.name}`
    case 'command':
      return part.label
  }
}

// draftText is the prompt text the agent reads: the text, with each
// mention written as the @path the person saw. A skill travels as an
// attachment and a command chip as the route it picks, so neither is
// text.
export function draftText(draft: Draft): string {
  return draft.parts
    .map((part) => (part.kind === 'text' || part.kind === 'mention' ? chipLabel(part) : ''))
    .join('')
    .trim()
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

export function draftMentions(draft: Draft): string[] {
  return unique(draft.parts.flatMap((part) => (part.kind === 'mention' ? [part.path] : [])))
}

export function draftSkills(draft: Draft): string[] {
  return unique(draft.parts.flatMap((part) => (part.kind === 'skill' ? [part.name] : [])))
}

// leadingCommand answers the command chip the draft starts with, blanks
// before it aside, or null.
export function leadingCommand(draft: Draft): { id: string; label: string } | null {
  for (const part of draft.parts) {
    if (part.kind === 'text' && part.text.trim() === '') {
      continue
    }
    return part.kind === 'command' ? { id: part.id, label: part.label } : null
  }
  return null
}

// shellWord writes one path as a POSIX shell word. Single quotes keep a
// space, a $ and every other character literal; the one character they
// cannot hold, the single quote itself, leaves the quoted run and rejoins
// it as \' ('it'\''s' reads back as it's).
function shellWord(path: string): string {
  return `'${path.replaceAll("'", "'\\''")}'`
}

// shellCommandOf answers the command a draft that starts with ! runs, the
// TUI's bang mode: blanks before the ! are ignored, a mention gives its
// path as a single-quoted shell word (a shell has no use for the @ label,
// and a path with a space, a quote or a $ must reach it intact), and a
// skill chip is left out (the composer refuses to send one). A lone !
// answers ''; any other draft answers null.
export function shellCommandOf(draft: Draft): string | null {
  let command = ''
  let started = false
  for (const part of draft.parts) {
    if (!started) {
      if (part.kind !== 'text') {
        return null
      }
      const text = part.text.replace(/^\s+/, '')
      if (text === '') {
        continue
      }
      if (!text.startsWith('!')) {
        return null
      }
      started = true
      command += text.slice(1)
      continue
    }
    if (part.kind === 'text') {
      command += part.text
    } else if (part.kind === 'mention') {
      command += shellWord(part.path)
    }
  }
  return started ? command.trim() : null
}
