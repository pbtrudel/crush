import { createStore, type Store } from '../store/store'

// panelKey holds the docking preference: "docked" or "hidden". The panel
// docks unless the saved value is "hidden", as DSH's does (Ruling R6).
export const panelKey = 'crush.panel'

// dockWidth is the conversation body width that holds the docked panel:
// the conversation's 400 px minimum beside the panel's 320 px, its 20 px
// clearance and its 8 px edge.
export const dockWidth = 748

export interface PanelView {
  // docked is the saved preference, one for every session.
  docked: boolean
  // overlay is the one session whose panel lays over the transcript.
  overlay: string | null
  // fits is whether the body on screen has room to dock.
  fits: boolean
  // content is whether any section has something to show, as the panel's
  // chunk last reported it, and contentSession is the session that report
  // belongs to. The aside resets it when it unmounts, but only its own
  // report: a session switch mounts the next session's aside before the
  // last one's cleanup runs, and that cleanup must not clear the new
  // session's. So it is always false while the preference is hidden: a
  // restore of a session that does have content therefore mounts as an
  // overlay for one frame, until the chunk's first report hands it over to
  // the dock (Ruling R17b).
  content: boolean
  contentSession: string | null
}

export type Presentation = 'docked' | 'overlay' | 'hidden'

export interface PanelVisibility extends Store<PanelView> {
  // toggle flips the preference when the body has room, and opens or
  // closes the session's overlay when it does not.
  toggle(sessionId: string): void
  closeOverlay(sessionId: string): void
  reportFit(fits: boolean): void
  // reportContent says whether any section has something to show: a press
  // on a panel with nothing to dock is answered with the overlay instead of
  // saving a preference that would hide nothing (Ruling R17).
  reportContent(sessionId: string, has: boolean): void
  // clearContent forgets a session's report as its aside unmounts, and only
  // that session's: the aside of the session switched to reports first.
  clearContent(sessionId: string): void
}

// readDocked reads a missing, corrupt or unreadable value as the default,
// docked.
function readDocked(storage: Storage): boolean {
  try {
    return storage.getItem(panelKey) !== 'hidden'
  } catch {
    return true
  }
}

function writeDocked(storage: Storage, docked: boolean): void {
  try {
    storage.setItem(panelKey, docked ? 'docked' : 'hidden')
  } catch {
    // A blocked storage keeps the preference for the page only.
  }
}

export function presentationOf(view: PanelView, sessionId: string): Presentation {
  // An overlay the person opened is what they asked to see, so it wins over
  // the dock: that is how an empty panel's one line shows on a wide body
  // (Ruling R17). The dock's own hiding of an empty panel is the chunk's
  // report, not a presentation (see `content`).
  if (view.overlay === sessionId) {
    return 'overlay'
  }
  if (view.fits) {
    return view.docked ? 'docked' : 'hidden'
  }
  return 'hidden'
}

export function createPanelVisibility(storage: Storage): PanelVisibility {
  const store = createStore<PanelView>({
    docked: readDocked(storage),
    overlay: null,
    fits: false,
    content: false,
    contentSession: null,
  })
  return Object.assign(store, {
    toggle: (sessionId: string) => {
      const view = store.get()
      // An open overlay is what the press answers: it closes, and the saved
      // preference is left alone (Ruling R17b).
      if (view.overlay === sessionId) {
        store.set({ overlay: null })
        return
      }
      // No room, or nothing to dock: the press opens this session's own
      // overlay. An empty panel never writes the preference (Ruling R17).
      if (!view.fits || (view.docked && !view.content)) {
        store.set({ overlay: sessionId })
        return
      }
      // Docking a panel with something to show is a preference change, and
      // so is restoring a hidden one: a restore on an empty session also
      // opens the overlay line, so the press always answers something
      // (Ruling R17b).
      const restore = !view.docked
      writeDocked(storage, restore)
      store.set({ docked: restore, overlay: restore && !view.content ? sessionId : null })
    },
    closeOverlay: (sessionId: string) => {
      if (store.get().overlay === sessionId) {
        store.set({ overlay: null })
      }
    },
    // A body that gains room closes an overlay opened for want of it: the
    // docked preference decides from there, as in DSH. An overlay opened
    // over an empty panel keeps its place through a report of room the body
    // already had (Ruling R17).
    reportFit: (fits: boolean) =>
      store.set(fits && !store.get().fits ? { fits, overlay: null } : { fits }),
    // Content that arrives under a wide, docked body hands an empty panel's
    // overlay line over to the dock (Ruling R17b). A body without room keeps
    // its overlay, and so does a hidden preference: neither can dock.
    reportContent: (sessionId: string, has: boolean) => {
      const view = store.get()
      const handsOver = has && view.fits && view.docked && view.overlay !== null
      const report = { content: has, contentSession: has ? sessionId : null }
      store.set(handsOver ? { ...report, overlay: null } : report)
    },
    clearContent: (sessionId: string) => {
      store.set((view) =>
        view.contentSession === sessionId ? { content: false, contentSession: null } : {},
      )
    },
  })
}
