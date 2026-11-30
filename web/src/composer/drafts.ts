import {
  chipPartFrom,
  isDraftEmpty,
  normalizeDraft,
  type Draft,
  type DraftPart,
} from './draft'

export const draftsKey = 'crush.drafts'

// newSessionKey holds the draft written before any session exists. A
// session id never starts with "~", so it cannot collide.
export const newSessionKey = '~new'

// maxDraftUnits bounds one stored draft, counted in UTF-16 code units:
// the unit a JavaScript string's length and localStorage's quota use. A
// draft past it is not written: the editor keeps it, and the last one
// that fit stays in storage.
export const maxDraftUnits = 64 * 1024

// maxStoredUnits bounds the whole serialized map, also in UTF-16 code
// units. The oldest-updated entries are evicted before a write that would
// pass it.
export const maxStoredUnits = 1024 * 1024

// maxStoredDrafts bounds the number of sessions too, so tiny drafts cannot
// grow the map without limit. The oldest write goes first.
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
  if (part.kind === 'text') {
    return typeof part.text === 'string' ? { kind: 'text', text: part.text } : null
  }
  return chipPartFrom(value)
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

// storedUnits is the size localStorage meters: the serialized map in
// UTF-16 code units.
function storedUnits(drafts: Stored): number {
  return JSON.stringify(drafts).length
}

// trimToUnits evicts the oldest-updated entries until the serialized map
// fits. saveDraft deletes and re-inserts the key it writes, so the map's
// key order is the update order and the first key is the oldest. The key
// just written is never evicted here.
function trimToUnits(drafts: Stored, keep: string): boolean {
  while (storedUnits(drafts) > maxStoredUnits) {
    const oldest = Object.keys(drafts).find((key) => key !== keep)
    if (oldest === undefined) {
      return false
    }
    delete drafts[oldest]
  }
  return true
}

// writeBounded trims the map and writes it. If the browser still refuses
// the write (a lower quota, or another tab taking the room), it gives up
// the next-oldest entry and retries once.
function writeBounded(storage: Storage, drafts: Stored, keep: string): boolean {
  if (!trimToUnits(drafts, keep)) {
    return false
  }
  if (writeAll(storage, drafts)) {
    return true
  }
  const oldest = Object.keys(drafts).find((candidate) => candidate !== keep)
  if (oldest !== undefined) {
    delete drafts[oldest]
  }
  return writeAll(storage, drafts)
}

export function loadDraft(storage: Storage, sessionId: string | null): Draft {
  return normalizeDraft(readAll(storage)[keyFor(sessionId)] ?? [])
}

// saveDraft writes one session's draft, or forgets it once it is empty.
// It reports false when the draft was not written.
export function saveDraft(storage: Storage, sessionId: string | null, draft: Draft): boolean {
  const drafts = readAll(storage)
  const key = keyFor(sessionId)
  if (isDraftEmpty(draft)) {
    delete drafts[key]
    return writeBounded(storage, drafts, key)
  }
  if (JSON.stringify(draft.parts).length > maxDraftUnits) {
    return false
  }
  // Re-insert the key so the map's order is the update order, which is
  // what the eviction reads.
  delete drafts[key]
  drafts[key] = draft.parts
  const keys = Object.keys(drafts)
  for (const stale of keys.slice(0, Math.max(0, keys.length - maxStoredDrafts))) {
    delete drafts[stale]
  }
  return writeBounded(storage, drafts, key)
}

// pruneDrafts forgets the drafts of sessions the gateway no longer lists,
// so the map does not grow with every session the workspace ever had.
// clearDrafts forgets every saved draft, Settings' "Clear saved drafts".
// The draft in an open composer stays on screen until it is sent or
// cleared, and saves again on its next edit.
export function clearDrafts(storage: Storage): boolean {
  try {
    storage.removeItem(draftsKey)
    return true
  } catch {
    return false
  }
}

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
  writeBounded(storage, drafts, newSessionKey)
}
