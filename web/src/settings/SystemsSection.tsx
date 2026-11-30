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
  // busy is a read in flight; again is a read asked for meanwhile.
  busy: boolean
  again: boolean
  alive: boolean
  controller: AbortController | null
}

// useSystems reads both lists on mount, after each action, and whenever a
// server frame moves the store's systemsRevision. A burst of frames (every
// server reporting while its diagnostics land) costs one read in flight and
// one trailing read, never a read per frame (Ruling R11). A read that fails
// keeps what the page shows.
function useSystems({ services }: SettingsSectionProps, refresh: number): Lists {
  const revision = useStore(services.store, (state) => state.systemsRevision)
  const [lists, setLists] = useState<Lists>({ lsp: null, mcp: null, failed: false })
  const reader = useRef<Reader>({ busy: false, again: false, alive: true, controller: null })
  const read = useCallback(
    function read() {
      const state = reader.current
      if (state.busy) {
        state.again = true
        return
      }
      state.busy = true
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
            state.again = false
            read()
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
      state.controller?.abort()
    }
  }, [])
  useEffect(() => {
    read()
  }, [read, refresh, revision])
  return lists
}

// ActionButton is one row's control. A control that goes while it holds
// the keyboard hands it back to the dialog, not to the page (Ruling R21):
// only when the focus is still nowhere, and only while the dialog stands.
function ActionButton({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  const node = useRef<HTMLButtonElement>(null)
  useFocusLeave(node, (held) => {
    if (!held) {
      return
    }
    queueMicrotask(() => {
      const focus = document.activeElement
      if (focus !== null && focus !== document.body) {
        return
      }
      if (topDialog() === null) {
        return
      }
      land(null)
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
    // needs no browser. The address is never repeated in a toast.
    perform(mcpRefusal, async () => {
      const answer = await services.api.mcpAction(server.name, 'auth')
      if (answer.url !== undefined && answer.url !== '' && !openSignInPage(answer.url)) {
        services.toasts.push(
          'error',
          'The MCP server did not answer a web address. Open the sign-in from the terminal.',
        )
      }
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
              server.state,
              plural(server.tools, 'tool', 'tools'),
              plural(server.prompts, 'prompt', 'prompts'),
              ...(server.disabled ? ['disabled for this repository'] : []),
              ...(server.channel ? ['channel'] : []),
            ].join(' · ')}
            error={server.error === '' ? null : server.error}
          >
            {mcpActions(server).map((action) => (
              <ActionButton
                key={action}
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
