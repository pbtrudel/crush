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
}

export type Presentation = 'docked' | 'overlay' | 'hidden'

export interface PanelVisibility extends Store<PanelView> {
  // toggle flips the preference when the body has room, and opens or
  // closes the session's overlay when it does not.
  toggle(sessionId: string): void
  closeOverlay(sessionId: string): void
  reportFit(fits: boolean): void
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
  if (view.fits) {
    return view.docked ? 'docked' : 'hidden'
  }
  return view.overlay === sessionId ? 'overlay' : 'hidden'
}

export function createPanelVisibility(storage: Storage): PanelVisibility {
  const store = createStore<PanelView>({ docked: readDocked(storage), overlay: null, fits: false })
  return Object.assign(store, {
    toggle: (sessionId: string) => {
      const view = store.get()
      if (view.fits) {
        writeDocked(storage, !view.docked)
        store.set({ docked: !view.docked, overlay: null })
        return
      }
      store.set({ overlay: view.overlay === sessionId ? null : sessionId })
    },
    closeOverlay: (sessionId: string) => {
      if (store.get().overlay === sessionId) {
        store.set({ overlay: null })
      }
    },
    // A body that gains room closes the overlay: the docked preference
    // decides from there, as in DSH.
    reportFit: (fits: boolean) => store.set(fits ? { fits, overlay: null } : { fits }),
  })
}
