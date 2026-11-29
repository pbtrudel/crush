import { useMemo } from 'react'

import type { PermissionRequest } from '../api/wire'
import { diffVersions } from '../tools/diff'
import DiffView from '../tools/DiffView'
import styles from './ApprovalCard.module.css'

export type Detail =
  | { kind: 'command'; command: string; workingDir: string }
  | { kind: 'diff'; path: string; before: string; after: string }
  | { kind: 'path'; path: string }
  | { kind: 'url'; url: string; note: string }
  | { kind: 'generic'; text: string }

// maxGenericChars bounds the parameters an unknown tool shows: a request
// carrying a whole file must not stretch the card past the screen.
export const maxGenericChars = 4000

// field reads one string parameter, or '' when the tool sent another type.
function field(params: unknown, key: string): string {
  if (typeof params !== 'object' || params === null) {
    return ''
  }
  const value = (params as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : ''
}

function genericText(params: unknown): string {
  if (params === undefined || params === null) {
    return ''
  }
  let text: string
  if (typeof params === 'string') {
    // An MCP tool sends its arguments as a JSON string (mcp-tools.go), so
    // they are pretty-printed like any other tool's parameters.
    try {
      text = JSON.stringify(JSON.parse(params), null, 2)
    } catch {
      text = params
    }
  } else {
    text = JSON.stringify(params, null, 2)
  }
  return text.length > maxGenericChars ? `${text.slice(0, maxGenericChars)}…` : text
}

// detailOf reads a request per tool, the way the terminal's permission
// dialog does (internal/ui/dialog/permissions.go renderContent).
export function detailOf(request: PermissionRequest): Detail {
  const params = request.params
  switch (request.tool_name) {
    case 'bash':
      return { kind: 'command', command: field(params, 'command'), workingDir: field(params, 'working_dir') }
    case 'edit':
    case 'write':
    case 'multiedit':
    case 'apply_patch':
    case 'lsp_replace_symbol':
      return {
        kind: 'diff',
        path: field(params, 'file_path') || request.path,
        before: field(params, 'old_content'),
        after: field(params, 'new_content'),
      }
    case 'view':
      return { kind: 'path', path: field(params, 'file_path') || request.path }
    case 'ls':
      return { kind: 'path', path: field(params, 'path') || request.path }
    case 'download': {
      const target = field(params, 'file_path')
      return { kind: 'url', url: field(params, 'url'), note: target === '' ? '' : `Saves to ${target}` }
    }
    case 'fetch':
      return { kind: 'url', url: field(params, 'url'), note: '' }
    case 'agentic_fetch':
      return { kind: 'url', url: field(params, 'url'), note: field(params, 'prompt') }
  }
  return { kind: 'generic', text: genericText(params) }
}

function DiffDetail({ path, before, after }: { path: string; before: string; after: string }) {
  const diff = useMemo(() => diffVersions(before, after), [before, after])
  return (
    <>
      <p className={styles.path}>{path}</p>
      {before === '' && after === '' ? null : diff.tooLarge ? (
        <p className={styles.note}>The change is too large to show here.</p>
      ) : (
        <DiffView lines={diff.lines} />
      )}
    </>
  )
}

// PermissionDetail draws what the request would do. Every value is text: an
// address is never a link the card could follow, and nothing is markup.
export default function PermissionDetail({ request }: { request: PermissionRequest }) {
  const detail = detailOf(request)
  switch (detail.kind) {
    case 'command':
      return (
        <>
          <pre className={styles.command}>
            <code>{`$ ${detail.command}`}</code>
          </pre>
          {detail.workingDir === '' ? null : <p className={styles.note}>in {detail.workingDir}</p>}
        </>
      )
    case 'diff':
      return <DiffDetail path={detail.path} before={detail.before} after={detail.after} />
    case 'path':
      return <p className={styles.path}>{detail.path}</p>
    case 'url':
      return (
        <>
          {detail.url === '' ? null : <p className={styles.path}>{detail.url}</p>}
          {detail.note === '' ? null : <p className={styles.note}>{detail.note}</p>}
        </>
      )
    case 'generic':
      return detail.text === '' ? null : (
        <pre className={styles.command}>
          <code>{detail.text}</code>
        </pre>
      )
  }
}
