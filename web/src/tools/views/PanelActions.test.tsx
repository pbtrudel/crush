import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { ToolCallPart, ToolResultPart } from '../../chat/parts'
import { RightPanelContext, type RightPanelControl } from '../../right/control'
import { editView, writeView } from './FileViews'
import PanelActions from './PanelActions'

function withPanel(children: ReactNode, workingDir = '/repo') {
  const control: RightPanelControl = {
    isOpen: false,
    workingDir,
    toggle: vi.fn(),
    open: vi.fn(),
  }
  render(<RightPanelContext.Provider value={control}>{children}</RightPanelContext.Provider>)
  return control
}

function call(name: string, input: Record<string, unknown>): ToolCallPart {
  return { id: 'tc-1', name, input: JSON.stringify(input), finished: true }
}

function result(metadata: Record<string, unknown>): ToolResultPart {
  return {
    toolCallId: 'tc-1',
    name: '',
    content: '',
    mimeType: '',
    metadata: JSON.stringify(metadata),
    isError: false,
  }
}

// EditRow draws an edit body the way the chat does, so a test can show
// which actions a row at that state offers.
function EditRow({ path, answer }: { path: string; answer: ToolResultPart | undefined }) {
  const input = { file_path: path, old_string: 'old()', new_string: 'new()' }
  return (
    <editView.Body
      call={call('edit', input)}
      input={input}
      result={answer}
      status="done"
      messageId="m1"
      depth={0}
    />
  )
}

function WriteRow({ path, answer }: { path: string; answer: ToolResultPart | undefined }) {
  const input = { file_path: path, content: 'notes\n' }
  return (
    <writeView.Body
      call={call('write', input)}
      input={input}
      result={answer}
      status="done"
      messageId="m1"
      depth={0}
    />
  )
}

describe('PanelActions', () => {
  // Ruling R6: there is no side panel without a session, and the actions
  // are what reaches it.
  it('offers nothing without a side panel', () => {
    const { container } = render(<PanelActions path="/repo/a.go" review />)
    expect(container).toBeEmptyDOMElement()
  })

  // Ruling R13: the gateway refuses a path outside the working directory,
  // so the row offers nothing to open.
  it('offers nothing for a path outside the working directory', () => {
    withPanel(<PanelActions path="/etc/passwd" review />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  // Ruling R13/R18: the gateway refuses these names on every platform, so
  // no action opens one, as the tree lists such a name without opening it.
  it('offers nothing for a name the gateway refuses', () => {
    withPanel(
      <>
        <PanelActions path="notes\\draft.md" review />
        <PanelActions path="C:notes.txt" review />
        <PanelActions path="/repo/C:notes.txt" review />
        <PanelActions path="" review />
      </>,
    )
    expect(screen.queryByRole('button')).toBeNull()
  })

  // The bootstrap names the working directory, and a review's target is a
  // history path built on it: before it arrives there is nothing to
  // measure a tool path against, so the row offers nothing.
  it('offers nothing before the working directory is known', () => {
    withPanel(<PanelActions path="docs/guide.md" review />, '')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('opens the file and its review', async () => {
    const control = withPanel(<PanelActions path="/repo/internal/parser.go" review />)
    await userEvent.click(screen.getByRole('button', { name: 'Open in the side panel: parser.go' }))
    expect(control.open).toHaveBeenCalledWith('preview', 'internal/parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Review the changes: parser.go' }))
    expect(control.open).toHaveBeenCalledWith('review', '/repo/internal/parser.go')
  })

  it('takes a relative path as relative to the working directory, and offers no review for a read', async () => {
    const control = withPanel(<PanelActions path="docs/guide.md" />)
    expect(screen.queryByRole('button', { name: /^Review/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Open in the side panel: guide.md' }))
    expect(control.open).toHaveBeenCalledWith('preview', 'docs/guide.md')
  })

  // Two buttons that read the same in a list of twenty rows say nothing
  // about which file they open: each name carries its own file's name
  // after the text the row shows (WCAG 2.5.3 holds either way).
  it('names each action after its file', () => {
    withPanel(
      <>
        <PanelActions path="/repo/a.go" review />
        <PanelActions path="/repo/docs/b.md" review />
      </>,
    )
    const open = screen.getByRole('button', { name: 'Open in the side panel: a.go' })
    expect(open).toBeInTheDocument()
    expect(open).toHaveTextContent('Open in the side panel')
    expect(open).toHaveAttribute('type', 'button')
    const again = screen.getByRole('button', { name: 'Review the changes: b.md' })
    expect(again).toHaveTextContent('Review the changes')
    expect(again).toHaveAttribute('type', 'button')
    expect(screen.getByRole('button', { name: 'Review the changes: a.go' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open in the side panel: b.md' })).toBeInTheDocument()
  })

  // The composer keeps its keys: the actions are buttons, so the keyboard
  // reaches them by Tab and activates them with Enter, and no handler of
  // the row's own listens for a key.
  it('opens from the keyboard', async () => {
    const control = withPanel(<PanelActions path="/repo/a.go" />)
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Open in the side panel: a.go' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(control.open).toHaveBeenCalledWith('preview', 'a.go')
  })

  it('draws one pair of actions under StrictMode', () => {
    withPanel(
      <StrictMode>
        <PanelActions path="/repo/a.go" review />
      </StrictMode>,
    )
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })

  // Task 13 carry: an action needs a change that landed. Neither action is
  // offered for an edit whose result has not arrived — one still waiting on
  // its permission — and a denied one renders no action at all.
  it('offers nothing for an edit whose result has not arrived', () => {
    withPanel(<EditRow path="/repo/internal/parser.go" answer={undefined} />)
    expect(screen.queryByRole('button', { name: /^(Open in the side panel|Review the changes): / })).toBeNull()
  })

  it('offers no review, and nothing openable, for a denied edit', () => {
    withPanel(
      <EditRow
        path="/repo/internal/parser.go"
        answer={{ ...result({}), content: 'permission denied', isError: true }}
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers the review once the edit has a result', () => {
    withPanel(
      <EditRow
        path="/repo/internal/parser.go"
        answer={result({ additions: 1, removals: 1, old_content: 'old()\n', new_content: 'new()\n' })}
      />,
    )
    expect(screen.getByRole('button', { name: 'Review the changes: parser.go' })).toBeInTheDocument()
  })

  // The write body follows the same rule: a write the person has not
  // approved yet offers neither action.
  it('offers nothing for a write still waiting on its permission', () => {
    withPanel(<WriteRow path="/repo/notes.txt" answer={undefined} />)
    expect(screen.queryByRole('button', { name: /^(Open in the side panel|Review the changes): / })).toBeNull()
  })
})
