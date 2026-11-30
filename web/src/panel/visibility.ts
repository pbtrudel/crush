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
  // chunk last reported it.
  content: boolean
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
  reportContent(has: boolean): void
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
  const store = createStore<PanelView>({ docked: readDocked(storage), overlay: null, fits: false, content: false })
  return Object.assign(store, {
    toggle: (sessionId: string) => {
      const view = store.get()
      // A panel with nothing to show, or a body with no room, is answered
      // with the overlay; only a panel that has something to dock touches
      // the saved preference (Ruling R17).
      if (!view.fits || (view.docked && !view.content)) {
        store.set({ overlay: view.overlay === sessionId ? null : sessionId })
        return
      }
      writeDocked(storage, !view.docked)
      store.set({ docked: !view.docked, overlay: null })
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
    reportContent: (has: boolean) => store.set({ content: has }),
  })
}
