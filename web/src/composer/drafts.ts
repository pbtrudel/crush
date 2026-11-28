import { normalizeDraft, type Draft, type DraftPart } from './draft'

export const draftsKey = 'crush.drafts'

// newSessionKey holds the draft written before any session exists. A
// session id never starts with "~", so it cannot collide.
export const newSessionKey = '~new'

// maxDraftBytes bounds one stored draft. A draft past it is not written:
// the editor keeps it, and the last one that fit stays in storage.
export const maxDraftBytes = 64 * 1024

// maxStoredDrafts bounds the whole map too, so a workspace that never
// prunes cannot grow the value without limit. The oldest write goes first.
export const maxStoredDrafts = 100

type Stored = Record<string, DraftPart[]>

function keyFor(sessionId: string | null): string {
  return sessionId ?? newSessionKey
}

function validPart(value: unknown): DraftPart | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const part = value as Record<string, unknown>
  switch (part.kind) {
    case 'text':
      return typeof part.text === 'string' ? { kind: 'text', text: part.text } : null
    case 'mention':
      return typeof part.path === 'string' ? { kind: 'mention', path: part.path } : null
    case 'skill':
      return typeof part.name === 'string' ? { kind: 'skill', name: part.name } : null
    case 'command':
      return typeof part.id === 'string' && typeof part.label === 'string'
        ? { kind: 'command', id: part.id, label: part.label }
        : null
    default:
      return null
  }
}

// readAll answers every stored draft, dropping what does not parse: one
// broken entry must not cost the other sessions their drafts.
function readAll(storage: Storage): Stored {
  let raw: unknown
  try {
    raw = JSON.parse(storage.getItem(draftsKey) ?? '{}')
  } catch {
    return {}
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {}
  }
  const out: Stored = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) {
      continue
    }
    out[key] = value.flatMap((entry) => {
      const part = validPart(entry)
      return part === null ? [] : [part]
    })
  }
  return out
}

function writeAll(storage: Storage, drafts: Stored): boolean {
  try {
    storage.setItem(draftsKey, JSON.stringify(drafts))
    return true
  } catch {
    // A full or blocked storage keeps the draft in the editor only.
    return false
  }
}

export function loadDraft(storage: Storage, sessionId: string | null): Draft {
  return normalizeDraft(readAll(storage)[keyFor(sessionId)] ?? [])
}

// saveDraft writes one session's draft, or forgets it once it is empty.
// It reports false when the draft was not written.
export function saveDraft(storage: Storage, sessionId: string | null, draft: Draft): boolean {
  const drafts = readAll(storage)
  const key = keyFor(sessionId)
  const empty = draft.parts.every((part) => part.kind === 'text' && part.text.trim() === '')
  if (empty) {
    delete drafts[key]
    return writeAll(storage, drafts)
  }
  if (JSON.stringify(draft.parts).length > maxDraftBytes) {
    return false
  }
  // Re-insert the key so the map's order is the write order, which is
  // what the cap below evicts from.
  delete drafts[key]
  drafts[key] = draft.parts
  const keys = Object.keys(drafts)
  for (const stale of keys.slice(0, Math.max(0, keys.length - maxStoredDrafts))) {
    delete drafts[stale]
  }
  return writeAll(storage, drafts)
}

// pruneDrafts forgets the drafts of sessions the gateway no longer lists,
// so the map does not grow with every session the workspace ever had.
export function pruneDrafts(storage: Storage, liveIds: readonly string[]): void {
  const drafts = readAll(storage)
  const live = new Set([...liveIds, newSessionKey])
  const stale = Object.keys(drafts).filter((key) => !live.has(key))
  if (stale.length === 0) {
    return
  }
  for (const key of stale) {
    delete drafts[key]
  }
  writeAll(storage, drafts)
}
