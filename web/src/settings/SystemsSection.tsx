import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { errorText } from '../app/toasts'
import { land, topDialog, useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { lspStateText, type LspServer, type McpAction, type McpList, type McpServer } from './api'
import { SettingRow, SettingsGroup } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

// diagnosticsText counts one server's problems. It names a count only when
// it is above zero, so a quiet server reads "No diagnostics" rather than
// four zeroes.
export function diagnosticsText(diagnostics: LspServer['diagnostics']): string {
  const parts = [
    ...(diagnostics.error > 0 ? [plural(diagnostics.error, 'error', 'errors')] : []),
    ...(diagnostics.warning > 0 ? [plural(diagnostics.warning, 'warning', 'warnings')] : []),
    ...(diagnostics.information > 0 ? [plural(diagnostics.information, 'note', 'notes')] : []),
    ...(diagnostics.hint > 0 ? [plural(diagnostics.hint, 'hint', 'hints')] : []),
  ]
  return parts.length === 0 ? 'No diagnostics' : parts.join(', ')
}

// mcpActions answers what a server offers in its state, the terminal's
// systems dialog's choices: a disabled server only comes back; one that
// waits for a sign-in signs in; a connected one refreshes its tools; any
// other starts.
export function mcpActions(server: McpServer): McpAction[] {
  if (server.disabled) {
    return ['enable']
  }
  if (server.needs_auth) {
    return ['auth', 'disable']
  }
  if (server.state === 'connected') {
    return ['refresh', 'disable']
  }
  return ['start', 'disable']
}

const actionText: Record<McpAction, string> = {
  start: 'Start',
  refresh: 'Refresh',
  enable: 'Enable',
  disable: 'Disable',
  auth: 'Sign in',
  auth_cancel: 'Cancel sign-in',
}

// The section's own sentences for a refused action: the gateway's message
// follows as a detail, never alone (Ruling R24).
export const mcpRefusal = 'The MCP server could not be changed.'
export const startRefusal = 'The language servers could not be started.'
export const stopRefusal = 'The language servers could not be stopped.'
export const dockerRefusal = 'The Docker MCP setting could not be changed.'

// signInOpening is what a sign-in press says once it asked the browser for
// the page: with noopener a blocked window cannot be told from an opened
// one, so the press always says what it did (Ruling R25). The address is
// never part of it.
export const signInOpening = 'Opening the sign-in page. If no window opened, sign in from the terminal.'

const noWebAddress = 'The MCP server did not answer a web address. Open the sign-in from the terminal.'

// systemsError words a refusal the section's way: its own sentence first,
// then the gateway's, capitalised and closed with a period when the
// gateway's had no punctuation of its own. A request that never answered
// borrows errorText's reachability sentence as the detail.
export function systemsError(sentence: string, cause: unknown): string {
  const detail = errorText(cause)
  if (detail === '') {
    return sentence
  }
  const cased = detail.charAt(0).toUpperCase() + detail.slice(1)
  return `${sentence} ${/[.!?]$/.test(cased) ? cased : `${cased}.`}`
}

// openSignInPage opens an MCP sign-in page in a new window. Only a web
// address opens: the gateway refuses every other scheme, and the tab checks
// again rather than trust the answer.
export function openSignInPage(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false
  }
  window.open(parsed.href, '_blank', 'noopener,noreferrer')
  return true
}

interface Lists {
  lsp: LspServer[] | null
  mcp: McpList | null
  failed: boolean
}

interface Reader {
  // busy is a read in flight; again is a read asked for meanwhile, and
  // againFloored whether every request behind it was a server frame's.
  busy: boolean
  again: boolean
  againFloored: boolean
  alive: boolean
  controller: AbortController | null
  // startedAt is when the last read began and timer the trailing read it
  // holds back (Ruling R11's throttle).
  startedAt: number
  timer: ReturnType<typeof setTimeout> | null
}

// readFloorMs is the least time between two read starts. A server that
// reports every few milliseconds would otherwise cost one read per frame:
// with the floor a sustained burst costs about one read a second, and the
// last state always lands.
export const readFloorMs = 1000

// useSystems reads both lists on mount, after each action, and whenever a
// server frame moves the store's systemsRevision. A burst of frames (every
// server reporting while its diagnostics land) costs one read in flight and
// one trailing read, never a read per frame (Ruling R11). A read that fails
// keeps what the page shows.
function useSystems({ services }: SettingsSectionProps, refresh: number): Lists {
  const revision = useStore(services.store, (state) => state.systemsRevision)
  const [lists, setLists] = useState<Lists>({ lsp: null, mcp: null, failed: false })
  const reader = useRef<Reader>({
    busy: false,
    again: false,
    againFloored: false,
    alive: true,
    controller: null,
    startedAt: 0,
    timer: null,
  })
  const read = useCallback(
    function read(floored: boolean) {
      const state = reader.current
      // note records a request that has to wait: the trailing read is
      // floored only when every request behind it was.
      const note = () => {
        state.againFloored = state.again ? state.againFloored && floored : floored
        state.again = true
      }
      if (state.busy) {
        note()
        return
      }
      if (state.timer !== null) {
        if (floored) {
          note()
          return
        }
        // Ruling R26: a read the person's own action asks for does not wait
        // for the floor a server frame's read is held by.
        clearTimeout(state.timer)
        state.timer = null
      }
      const wait = floored ? Math.max(0, readFloorMs - (Date.now() - state.startedAt)) : 0
      if (wait > 0) {
        state.timer = setTimeout(() => {
          state.timer = null
          read(true)
        }, wait)
        return
      }
      state.again = false
      state.againFloored = false
      state.busy = true
      state.startedAt = Date.now()
      const controller = new AbortController()
      state.controller = controller
      Promise.all([services.api.lspServers(controller.signal), services.api.mcpServers(controller.signal)])
        .then(([lsp, mcp]) => {
          if (state.alive) {
            setLists({ lsp, mcp, failed: false })
          }
        })
        .catch(() => {
          if (state.alive && !controller.signal.aborted) {
            setLists((current) => ({ ...current, failed: true }))
          }
        })
        .finally(() => {
          state.busy = false
          state.controller = null
          if (state.alive && state.again) {
            const next = state.againFloored
            state.again = false
            state.againFloored = false
            read(next)
          }
        })
    },
    [services.api],
  )
  // The reader lives as long as the section: an unmount aborts the read in
  // flight and drops a trailing one (StrictMode's remount revives it).
  useEffect(() => {
    const state = reader.current
    state.alive = true
    return () => {
      state.alive = false
      state.again = false
      state.againFloored = false
      state.controller?.abort()
      if (state.timer !== null) {
        clearTimeout(state.timer)
        state.timer = null
      }
    }
  }, [])
  // The mount and an action's own refresh read at once; only a frame's
  // read waits for the floor (Ruling R26).
  useEffect(() => {
    read(false)
  }, [read, refresh])
  // The revision the mount already read is not a frame: StrictMode's second
  // effect run finds it unchanged and reads nothing.
  const seenRevision = useRef(revision)
  useEffect(() => {
    if (seenRevision.current === revision) {
      return
    }
    seenRevision.current = revision
    read(true)
  }, [read, revision])
  return lists
}

// actionTargets lists where the keyboard goes when a control goes: the
// rest of its own row, then the next rows of its group, then the group's
// heading. It is read while the row still stands, and the hand-back takes
// the first entry still on the page, so a row whose actions changed keeps
// the keyboard and a row that went passes it on (Ruling R21).
function actionTargets(from: HTMLElement): HTMLElement[] {
  const targets: HTMLElement[] = []
  const row = from.closest<HTMLElement>('[role="group"]')
  const section = from.closest<HTMLElement>('section')
  if (row !== null) {
    for (const button of row.querySelectorAll<HTMLElement>('button')) {
      if (button !== from) {
        targets.push(button)
      }
    }
  }
  if (row !== null && section !== null) {
    const rows = [...section.querySelectorAll<HTMLElement>('[role="group"]')]
    for (const next of rows.slice(rows.indexOf(row) + 1)) {
      const button = next.querySelector<HTMLElement>('button')
      if (button !== null) {
        targets.push(button)
      }
    }
    const heading = section.querySelector<HTMLElement>('h4')
    if (heading !== null) {
      targets.push(heading)
    }
  }
  return targets
}

// ActionButton is one row's control. A control that goes while it holds
// the keyboard hands it back into the section, not to the page (Ruling
// R21): only when the focus is still nowhere, and only while the dialog
// stands.
function ActionButton({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  const node = useRef<HTMLButtonElement>(null)
  useFocusLeave(node, (held) => {
    if (!held) {
      return
    }
    const from = node.current
    const targets = from === null ? [] : actionTargets(from)
    queueMicrotask(() => {
      const focus = document.activeElement
      if (focus !== null && focus !== document.body) {
        return
      }
      if (topDialog() === null) {
        return
      }
      land(targets.find((target) => target.isConnected) ?? null)
    })
  })
  return (
    <button ref={node} type="button" className={styles.button} aria-label={label} onClick={onClick}>
      {children}
    </button>
  )
}

function SystemsBody(props: SettingsSectionProps) {
  const { services } = props
  const [refresh, setRefresh] = useState(0)
  const { lsp, mcp, failed } = useSystems(props, refresh)
  // perform runs one action, says it is done when it is, words a refusal
  // its own way, and reads the lists again either way.
  const perform = (refusal: string, run: () => Promise<unknown>, done?: string) => {
    run()
      .then(() => {
        if (done !== undefined) {
          services.toasts.push('info', done)
        }
      })
      .catch((cause: unknown) => services.toasts.push('error', systemsError(refusal, cause)))
      .finally(() => setRefresh((count) => count + 1))
  }
  const mcpAct = (server: McpServer, action: McpAction) => {
    if (action !== 'auth') {
      perform(mcpRefusal, () => services.api.mcpAction(server.name, action))
      return
    }
    // A sign-in answers the page to open, or nothing at all when the flow
    // needs no browser.
    perform(mcpRefusal, async () => {
      const answer = await services.api.mcpAction(server.name, 'auth')
      const url = answer.url
      if (url === undefined || url === '') {
        return
      }
      if (openSignInPage(url)) {
        services.toasts.push('info', signInOpening)
        return
      }
      services.toasts.push('error', noWebAddress)
    })
  }
  if (lsp === null || mcp === null) {
    return (
      <p className={styles.note}>{failed ? 'The server lists could not be read.' : 'Reading the servers…'}</p>
    )
  }
  return (
    <>
      {failed ? <p className={styles.note}>The server list could not be refreshed.</p> : null}
      <SettingsGroup title="Language servers">
        {lsp.length === 0 ? <p className={styles.note}>No language servers are configured.</p> : null}
        {lsp.map((server) => (
          <SettingRow
            key={server.name}
            title={server.name}
            description={`${lspStateText(server.state)} · ${diagnosticsText(server.diagnostics)}`}
            error={server.error === '' ? null : server.error}
          />
        ))}
        <SettingRow
          title="All language servers"
          description="Start the servers for the working directory, or stop every one."
        >
          <ActionButton
            label="Start the language servers"
            onClick={() =>
              perform(startRefusal, () => services.api.startLsp(), 'Starting the language servers.')
            }
          >
            Start
          </ActionButton>
          <ActionButton
            label="Stop every language server"
            onClick={() => perform(stopRefusal, () => services.api.stopLsp(), 'Stopped the language servers.')}
          >
            Stop all
          </ActionButton>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="MCP servers">
        {mcp.servers.length === 0 ? <p className={styles.note}>No MCP servers are configured.</p> : null}
        {mcp.servers.map((server) => (
          <SettingRow
            key={server.name}
            title={server.name}
            description={[
              // The gateway sets disabled for the config and the repository
              // alike, so the row says one word for both.
              server.disabled ? 'Disabled' : server.state,
              plural(server.tools, 'tool', 'tools'),
              plural(server.prompts, 'prompt', 'prompts'),
              ...(server.channel ? ['channel'] : []),
            ].join(' · ')}
            error={server.error === '' ? null : server.error}
          >
            {mcpActions(server).map((action, slot) => (
              <ActionButton
                // Keyed by slot, not by action: a state change rewrites the
                // buttons in place, so the one that holds the keyboard keeps
                // it and only its label and action change.
                key={slot}
                label={
                  action === 'auth' ? `Sign in to ${server.name}` : `${actionText[action]} ${server.name}`
                }
                onClick={() => mcpAct(server, action)}
              >
                {actionText[action]}
              </ActionButton>
            ))}
          </SettingRow>
        ))}
        <SettingRow
          title="Docker MCP catalog"
          description={
            mcp.docker.available
              ? mcp.docker.enabled
                ? 'The Docker MCP server is in the config.'
                : 'Adds the Docker MCP server to the config.'
              : "Docker MCP is not available. Make sure Docker is installed and 'docker mcp version' works."
          }
        >
          {mcp.docker.available ? (
            <ActionButton
              label={mcp.docker.enabled ? 'Disable Docker MCP' : 'Enable Docker MCP'}
              onClick={() => perform(dockerRefusal, () => services.api.setDockerMcp(!mcp.docker.enabled))}
            >
              {mcp.docker.enabled ? 'Disable' : 'Enable'}
            </ActionButton>
          ) : undefined}
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export const systemsSection: SettingsSectionDef = { id: 'systems', label: 'Systems', Body: SystemsBody }
