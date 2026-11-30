import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { ApiClient } from './api/http'
import ConnectionStatus from './app/ConnectionStatus'
import { safeStorage } from './app/storage'
import Toaster from './app/Toaster'
import { ToastContext, createToasts, forwardGlobalErrors, type Toasts } from './app/toasts'
import Unauthorized from './app/Unauthorized'
import Unreachable from './app/Unreachable'
import { useGateway } from './app/useGateway'
import { AgentViewerContext, createAgentViewer } from './conversation/agentViewer'
import ConversationContainer from './conversation/ConversationContainer'
import { createInteractionApi } from './interactions/api'
import { forwardInteractionNotices } from './interactions/notices'
import SecurePromptDialog from './interactions/SecurePromptDialog'
import SignInDialog from './interactions/signin/SignInDialog'
import SignInWatch from './interactions/signin/SignInWatch'
import { SignInContext, createSignInLauncher } from './interactions/signin/launcher'
import AppFrame from './layout/AppFrame'
import { createPanelApi } from './panel/api'
import { SessionPanelContext, type SessionPanelServices } from './panel/control'
import { createPanelVisibility } from './panel/visibility'
import { createRightApi } from './right/api'
import { RightPanelContext, type RightDismissReason, type RightPanelControl } from './right/control'
import { openTab, setOpen } from './right/dock'
import { createFileTree } from './right/files/tree'
import { createRightLayouts, layoutOf } from './right/layouts'
import RightColumn from './right/RightColumn'
import type { RightServices } from './right/services'
import { createSettingsApi } from './settings/api'
import { SettingsContext, createSettingsLauncher } from './settings/launcher'
import SettingsHost from './settings/SettingsHost'
import type { SettingsServices } from './settings/services'
import SettingsTrigger from './settings/SettingsTrigger'
import { createShortcutsLauncher } from './shortcuts/launcher'
import ShortcutsHost, { useShortcutKeys } from './shortcuts/ShortcutsHost'
import SidebarContainer from './sidebar/SidebarContainer'
import { createFontStore, useApplyFonts } from './theme/fonts'
import { createThemeStore } from './theme/preference'
import { permissionCount, questionFor, secureDialogPrompt, type AppState, type AppStore } from './store/app'
import { useStore, type Store } from './store/store'

export default function App() {
  const gateway = useGateway()
  const [toasts] = useState(createToasts)
  const [storage] = useState(() => safeStorage('local'))
  // The store outlives StrictMode's double effect, so the second subscribe
  // simply replaces the first.
  useEffect(() => forwardGlobalErrors(gateway.store, toasts), [gateway.store, toasts])

  if (gateway.state === 'authenticating') {
    return <p>Connecting to Crush…</p>
  }
  if (gateway.state === 'unreachable') {
    return <Unreachable message={gateway.error} />
  }
  if (gateway.state === 'unauthorized') {
    return <Unauthorized />
  }
  return (
    <ToastContext.Provider value={toasts}>
      <Shell client={gateway.client} store={gateway.store} storage={storage} toasts={toasts} />
    </ToastContext.Provider>
  )
}

interface ShellProps {
  client: ApiClient
  store: Store<AppState> & AppStore
  storage: Storage
  toasts: Toasts
}

// Shell is the ready tab. The sidebar and the conversation share the frame:
// the sidebar belongs to the shell, the conversation reads the selected
// session from the same store. A session's own error is the conversation
// log's last row, so the frame has no row of its own for it. The toaster is
// the tab's one notification stack, and it stays outside the frame: a modal
// makes the frame inert, and only the frame, so the toasts' region keeps
// speaking while a dialog is open. A secure prompt is that dialog: the key
// or PIN it asks for blocks the terminal, so the tab cannot be used around
// it. The sign-in dialog is the other one, opened from the model picker; a
// secure prompt that arrives while it stands sits over it and makes it
// inert.
function Shell({ client, store, storage, toasts }: ShellProps) {
  const interactions = useMemo(() => createInteractionApi(client), [client])
  const [agentViewer] = useState(createAgentViewer)
  const viewing = useSyncExternalStore(agentViewer.subscribe, agentViewer.get, agentViewer.get)
  const [launcher] = useState(createSignInLauncher)
  const signInRequest = useSyncExternalStore(launcher.subscribe, launcher.get)
  // The side panel: every session's layout, saved in storage; the
  // workspace client and the one file tree its tabs read through; and the
  // control the header toggle and the chat reach it by.
  const [layouts] = useState(() => createRightLayouts(storage))
  const rightApi = useMemo(() => createRightApi(client), [client])
  // The tree is the shell's: there is one working directory, so closing the
  // Files tab or changing session keeps the levels read and the directories
  // open.
  const files = useMemo(() => createFileTree(rightApi), [rightApi])
  const services = useMemo<RightServices>(() => ({ api: rightApi, store, files }), [files, rightApi, store])
  // The session panel: its client, the docking preference every session
  // shares, and the services its toggle, host and sections read.
  const panelApi = useMemo(() => createPanelApi(client), [client])
  const [panelVisibility] = useState(() => createPanelVisibility(storage))
  const sessionId = useStore(store, (state) => state.selectedSessionId)
  const panelServices = useMemo<SessionPanelServices | null>(
    () =>
      sessionId === null ? null : { sessionId, store, api: panelApi, visibility: panelVisibility, toasts },
    [panelApi, panelVisibility, sessionId, store, toasts],
  )
  const workingDir = useStore(store, (state) => state.bootstrap?.working_dir ?? '')
  const rightOpen = useStore(layouts, (state) => sessionId !== null && layoutOf(state, sessionId).open)
  // focusPending moves the keyboard to what a button just opened; the
  // panel clears it once it has.
  const [focusPending, setFocusPending] = useState(false)
  const onFocused = useCallback(() => setFocusPending(false), [])
  // dismissal is what closed the panel last: the column reads it once as it
  // goes, so only a card arrival sends the focus into the card (R17).
  const dismissal = useRef<RightDismissReason>(null)
  const collapse = useCallback(
    (reason?: RightDismissReason) => {
      dismissal.current = reason ?? null
      if (sessionId !== null) {
        layouts.update(sessionId, (layout) => setOpen(layout, false))
      }
    },
    [layouts, sessionId],
  )
  const control = useMemo<RightPanelControl | null>(() => {
    if (sessionId === null) {
      return null
    }
    return {
      isOpen: rightOpen,
      workingDir,
      toggle: () => {
        layouts.update(sessionId, (layout) => setOpen(layout, !layout.open))
        setFocusPending(!rightOpen)
      },
      open: (kind, target) => {
        layouts.update(sessionId, (layout) => openTab(layout, kind, target))
        setFocusPending(true)
      },
    }
  }, [layouts, rightOpen, sessionId, workingDir])
  // Ruling R14: a permission or question card arriving for the session on
  // screen dismisses the panel's overlay, which would stand in its way. The
  // frame keys the count by the session, so opening one that already waits
  // for an answer is not an arrival.
  const waiting = useStore(
    store,
    (state) => permissionCount(state, sessionId) + (questionFor(state, sessionId) === null ? 0 : 1),
  )
  const requests = useMemo(() => ({ session: sessionId, count: waiting }), [sessionId, waiting])
  // An empty list means the session list failed to load, not that every
  // session is gone (the M3 draft rule): nothing is pruned then.
  const sessionIds = useStore(store, (state) => state.sessions.map((row) => row.id).join('\n'))
  useEffect(() => {
    if (sessionIds === '') {
      return
    }
    const live = sessionIds.split('\n')
    if (sessionId !== null && !live.includes(sessionId)) {
      live.push(sessionId)
    }
    layouts.prune(live)
  }, [layouts, sessionId, sessionIds])
  // The store and the launcher live as long as the tab, so StrictMode's
  // second subscribe replaces the first: one notice, one toast.
  useEffect(
    () => forwardInteractionNotices(store, toasts, launcher, interactions),
    [store, toasts, launcher, interactions],
  )
  // Settings: its client, its launcher, and the services its dialog and
  // sections read. The trigger and host are first paint; the dialog itself
  // is a chunk of its own.
  // The theme and the font sizes are the browser's own: Settings writes
  // them, the frame paints the theme, and the root carries the sizes.
  const [theme] = useState(() => createThemeStore(storage))
  const [fonts] = useState(() => createFontStore(storage))
  useApplyFonts(fonts)
  const [settingsLauncher] = useState(createSettingsLauncher)
  const settingsRequest = useSyncExternalStore(settingsLauncher.subscribe, settingsLauncher.get)
  // The shortcuts reference: Mod+/ opens it from anywhere, and the Settings
  // section reaches the same launcher.
  const [shortcuts] = useState(createShortcutsLauncher)
  const shortcutsOpen = useSyncExternalStore(shortcuts.subscribe, shortcuts.get)
  useShortcutKeys(shortcuts)
  const settingsApi = useMemo(() => createSettingsApi(client), [client])
  const settings = useMemo<SettingsServices>(
    () => ({
      api: settingsApi,
      store,
      launcher: settingsLauncher,
      signIn: launcher,
      storage,
      toasts,
      theme,
      fonts,
      shortcuts,
    }),
    [fonts, launcher, settingsApi, settingsLauncher, shortcuts, storage, store, theme, toasts],
  )
  const securePrompt = useStore(store, secureDialogPrompt)
  const modal =
    securePrompt !== null || signInRequest !== null || settingsRequest !== null || shortcutsOpen !== null
  // The agent viewer stands over the shell too: its dialog is portalled
  // outside the shell, so the shell can be inert under it.
  const underViewer = modal || viewing !== null
  // React 18 does not know the inert attribute, so it goes through as an
  // unknown string attribute: any value other than undefined means inert.
  const inert = underViewer ? { inert: '' } : {}
  const signInInert = securePrompt !== null ? { inert: '' } : {}
  // Settings sits under a sign-in it opened, under a secure prompt, and
  // under the shortcuts reference.
  const settingsInert =
    securePrompt !== null || signInRequest !== null || shortcutsOpen !== null ? { inert: '' } : {}
  // The reference sits over Settings, under a sign-in and a secure prompt.
  const shortcutsInert = securePrompt !== null || signInRequest !== null ? { inert: '' } : {}
  return (
    <SignInContext.Provider value={launcher}>
      <SettingsContext.Provider value={settingsLauncher}>
        <RightPanelContext.Provider value={control}>
          <SessionPanelContext.Provider value={panelServices}>
            <AgentViewerContext.Provider value={agentViewer}>
              <div data-shell="" {...inert}>
                <AppFrame
                  covered={modal}
                  theme={theme}
                  sidebar={<SidebarContainer client={client} store={store} />}
                  foot={<SettingsTrigger />}
                  status={<ConnectionStatus store={store} />}
                  requests={requests}
                  right={
                    sessionId !== null && rightOpen ? (
                      <RightColumn
                        key={sessionId}
                        sessionId={sessionId}
                        layouts={layouts}
                        services={services}
                        focusPending={focusPending}
                        onFocused={onFocused}
                        onCollapse={collapse}
                        dismissal={dismissal}
                      />
                    ) : undefined
                  }
                  onRightDismiss={collapse}
                >
                  <ConversationContainer client={client} store={store} storage={storage} />
                </AppFrame>
              </div>
            </AgentViewerContext.Provider>
          </SessionPanelContext.Provider>
        </RightPanelContext.Provider>
      </SettingsContext.Provider>
      <Toaster toasts={toasts} />
      <SignInWatch store={store} />
      {settingsRequest !== null ? (
        <div {...settingsInert}>
          <SettingsHost key={settingsRequest.id} services={settings} request={settingsRequest} />
        </div>
      ) : null}
      {shortcutsOpen !== null ? (
        <div {...shortcutsInert}>
          <ShortcutsHost key={shortcutsOpen} launcher={shortcuts} />
        </div>
      ) : null}
      {signInRequest !== null ? (
        <div {...signInInert}>
          {/* A re-open is a new request: keying on its id starts every
              form over, so a toast action that re-targets the dialog never
              leaves a key check stuck at "Checking…" (Task 12 carry). */}
          <SignInDialog
            key={signInRequest.id}
            api={interactions}
            store={store}
            launcher={launcher}
            request={signInRequest}
          />
        </div>
      ) : null}
      {securePrompt !== null ? (
        <SecurePromptDialog
          key={`${securePrompt.source}:${securePrompt.id}`}
          prompt={securePrompt}
          api={interactions}
          store={store}
        />
      ) : null}
    </SignInContext.Provider>
  )
}
