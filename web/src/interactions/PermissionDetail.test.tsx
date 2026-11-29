import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { PermissionRequest } from '../api/wire'
import PermissionDetail, { detailOf, maxGenericChars } from './PermissionDetail'

function request(tool: string, params: unknown, extra: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    id: 'p1',
    session_id: 's1',
    tool_call_id: 'tc1',
    tool_name: tool,
    description: '',
    action: 'execute',
    path: '/repo',
    danger: '',
    root_session_id: 's1',
    params,
    ...extra,
  }
}

describe('detailOf', () => {
  it('reads each tool the way the terminal dialog does', () => {
    expect(detailOf(request('bash', { command: 'go test ./...', working_dir: '/repo/sub' }))).toEqual({
      kind: 'command',
      command: 'go test ./...',
      workingDir: '/repo/sub',
    })
    for (const tool of ['edit', 'write', 'multiedit', 'apply_patch', 'lsp_replace_symbol']) {
      expect(detailOf(request(tool, { file_path: 'a.go', old_content: 'a', new_content: 'b' })), tool).toEqual({
        kind: 'diff',
        path: 'a.go',
        before: 'a',
        after: 'b',
      })
    }
    expect(detailOf(request('view', { file_path: 'b.go' }))).toEqual({ kind: 'path', path: 'b.go' })
    expect(detailOf(request('ls', { path: 'internal' }))).toEqual({ kind: 'path', path: 'internal' })
    expect(detailOf(request('download', { url: 'https://x.test/a', file_path: 'a.bin' }))).toEqual({
      kind: 'url',
      url: 'https://x.test/a',
      note: 'Saves to a.bin',
    })
    expect(detailOf(request('agentic_fetch', { url: 'https://x.test', prompt: 'Find the docs' }))).toEqual({
      kind: 'url',
      url: 'https://x.test',
      note: 'Find the docs',
    })
    expect(detailOf(request('agentic_fetch', { prompt: 'Find the docs' }))).toEqual({
      kind: 'url',
      url: '',
      note: 'Find the docs',
    })
    expect(detailOf(request('mcp_fs_write', { path: 'x' }))).toEqual({ kind: 'generic', text: '{\n  "path": "x"\n}' })
  })

  it('pretty-prints the parameters an MCP tool sends as a JSON string', () => {
    expect(detailOf(request('mcp_fs_write', '{"path":"x"}'))).toEqual({
      kind: 'generic',
      text: '{\n  "path": "x"\n}',
    })
    expect(detailOf(request('custom', 'not json'))).toEqual({ kind: 'generic', text: 'not json' })
  })

  it('falls back to the request path, and clips huge parameters', () => {
    expect(detailOf(request('edit', null))).toEqual({ kind: 'diff', path: '/repo', before: '', after: '' })
    const text = (detailOf(request('custom', { blob: 'x'.repeat(maxGenericChars * 2) })) as { text: string }).text
    expect(text.length).toBeLessThanOrEqual(maxGenericChars + 1)
    expect(text.endsWith('…')).toBe(true)
  })
})

describe('PermissionDetail', () => {
  it('draws an edit as a diff', () => {
    const { container } = render(
      <PermissionDetail request={request('edit', { file_path: 'a.go', old_content: 'one\n', new_content: 'two\n' })} />,
    )
    expect(screen.getByText('a.go')).toBeInTheDocument()
    expect(container.querySelector('[data-kind="add"]')).not.toBeNull()
    expect(container.querySelector('[data-kind="del"]')).not.toBeNull()
  })

  it('shows an address as text, never as a link it could follow', () => {
    render(<PermissionDetail request={request('fetch', { url: 'javascript:alert(1)' })} />)
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('drops an empty address line', () => {
    const { container } = render(<PermissionDetail request={request('agentic_fetch', { prompt: 'Find the docs' })} />)
    expect(container.querySelectorAll('p')).toHaveLength(1)
    expect(container.querySelector('p')).toHaveTextContent('Find the docs')
  })
})
