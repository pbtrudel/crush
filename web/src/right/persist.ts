import { z } from 'zod'

// The wire module turns zod's jitless mode on; see right/api.ts.
import '../api/wire'
import { maxSplit, maxTabs, minSplit, type DockLayout } from './dock'
import { workspaceRelative } from './paths'
import { isSingleton, tabKinds, type TabRecord } from './tabs'

// rightLayoutsKey holds every session's side panel layout, the spec's
// "right-sidebar layout per session". It holds tab kinds and paths only:
// no file content, no diff, no token.
export const rightLayoutsKey = 'crush.right'
// maxSavedLayouts bounds the sessions kept; the newest written win.
export const maxSavedLayouts = 64
// maxStoredChars bounds the value readLayouts will parse. The schema's
// worst case, 64 layouts of 20 tabs naming 4096-character paths, is past
// the ~5 MB a browser gives one page, so nothing the dock writes comes
// near; a bigger value is dropped unparsed rather than walked.
export const maxStoredChars = 1024 * 1024

const tabSchema = z.object({
  id: z.string().regex(/^t[1-9][0-9]*$/),
  kind: z.enum(tabKinds),
  target: z.string().max(4096),
})
const layoutSchema = z.object({
  open: z.boolean(),
  panes: z
    .array(z.object({ tabs: z.array(z.string()).min(1), active: z.string() }))
    .min(1)
    .max(2),
  focused: z.number().int().min(0).max(1),
  split: z.number().min(minSplit).max(maxSplit),
  tabs: z.record(z.string(), tabSchema),
  minted: z.number().int().nonnegative(),
})
const envelopeSchema = z.object({ v: z.literal(1), bySession: z.record(z.string(), z.unknown()) })

// referencesHold checks what a schema cannot: every pane's tabs exist,
// each sits in one pane, each pane's active tab is its own, no id is
// past the mint, no tab is unplaced, a singleton kind is open once, and a
// preview path is open once.
function referencesHold(layout: DockLayout): boolean {
  if (layout.focused >= layout.panes.length) {
    return false
  }
  const placed = new Set<string>()
  for (const pane of layout.panes) {
    if (!pane.tabs.includes(pane.active)) {
      return false
    }
    for (const id of pane.tabs) {
      const tab = layout.tabs[id]
      if (tab === undefined || tab.id !== id || placed.has(id) || Number(id.slice(1)) > layout.minted) {
        return false
      }
      placed.add(id)
    }
  }
  if (placed.size !== Object.keys(layout.tabs).length || placed.size > maxTabs) {
    return false
  }
  const kinds = Object.values(layout.tabs).map((tab) => tab.kind)
  if (!kinds.every((kind, index) => !isSingleton(kind) || kinds.indexOf(kind) === index)) {
    return false
  }
  // One preview per path: openTab would have activated an open one, so two
  // are a layout the dock cannot produce.
  const previews = new Set<string>()
  for (const tab of Object.values(layout.tabs)) {
    if (tab.kind !== 'preview') {
      continue
    }
    if (previews.has(tab.target)) {
      return false
    }
    previews.add(tab.target)
  }
  return true
}

// targetHolds checks a saved tab's target through paths.ts. The guide and
// the file tree carry none; a preview names a workspace-relative path, so
// a Windows spelling or one that climbs out fails it (R9); a review names
// the history path of the edited file, or '' before it has one. That path
// is only compared with the session's changed files and never opened as a
// path of its own, so any spelling the schema accepts holds: refusing one
// would drop the whole layout around it.
function targetHolds(tab: TabRecord): boolean {
  switch (tab.kind) {
    case 'preview':
      return workspaceRelative(tab.target, '') === tab.target
    case 'review':
      return true
    default:
      return tab.target === ''
  }
}

// parseLayout answers a saved layout that passes every check, or null.
export function parseLayout(value: unknown): DockLayout | null {
  const parsed = layoutSchema.safeParse(value)
  if (!parsed.success) {
    return null
  }
  const layout = parsed.data as DockLayout
  if (!referencesHold(layout) || !Object.values(layout.tabs).every(targetHolds)) {
    return null
  }
  return layout
}

// readLayouts reads every saved layout that passes its checks, the newest
// maxSavedLayouts only. A blocked storage, a broken or oversized value or
// a foreign version reads as nothing saved.
export function readLayouts(storage: Storage): Record<string, DockLayout> {
  let raw: string | null
  try {
    raw = storage.getItem(rightLayoutsKey)
  } catch {
    return {}
  }
  if (!raw || raw.length > maxStoredChars) {
    return {}
  }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  const envelope = envelopeSchema.safeParse(value)
  if (!envelope.success) {
    return {}
  }
  const out: Record<string, DockLayout> = {}
  for (const [sessionId, entry] of Object.entries(envelope.data.bySession)) {
    const layout = parseLayout(entry)
    if (layout !== null) {
      out[sessionId] = layout
    }
  }
  const keys = Object.keys(out)
  for (const old of keys.slice(0, Math.max(0, keys.length - maxSavedLayouts))) {
    delete out[old]
  }
  return out
}

// writeLayouts saves every layout and answers whether storage took it. A
// full or blocked storage keeps the layouts for the page only, and the
// caller hears so through the answer.
export function writeLayouts(storage: Storage, bySession: Record<string, DockLayout>): boolean {
  try {
    storage.setItem(rightLayoutsKey, JSON.stringify({ v: 1, bySession }))
    return true
  } catch {
    // The page keeps its layouts; the next write tries again.
    return false
  }
}
