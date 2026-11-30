import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import FileTree from './FileTree'
import { buildSearchTree } from './searchTree'
import { visibleRows } from './rows'
import type { Level } from './tree'

const levels: Record<string, Level> = {
  '': {
    state: 'ready',
    entries: [
      { name: 'internal', type: 'directory', size: 0, ignored: false },
      { name: 'docs', type: 'directory', size: 0, ignored: false },
      { name: 'elsewhere', type: 'other', size: 0, ignored: false },
      { name: 'README.md', type: 'file', size: 9, ignored: false },
    ],
    truncated: false,
  },
  internal: { state: 'ready', entries: [{ name: 'parser.go', type: 'file', size: 15, ignored: false }], truncated: false },
  docs: { state: 'error', message: 'This folder no longer exists.' },
}

// refused is the root of the R13 case: names the gateway refuses, at the
// top of the tree and under a directory.
const refused: Record<string, Level> = {
  '': {
    state: 'ready',
    entries: [
      { name: 'internal', type: 'directory', size: 0, ignored: false },
      { name: 'notes\\draft.md', type: 'file', size: 3, ignored: false },
      { name: 'C:notes.txt', type: 'file', size: 3, ignored: false },
      { name: 'C:links', type: 'directory', size: 0, ignored: false },
      { name: 'README.md', type: 'file', size: 9, ignored: false },
    ],
    truncated: false,
  },
  internal: {
    state: 'ready',
    entries: [
      { name: 'parser.go', type: 'file', size: 15, ignored: false },
      { name: 'D:notes.txt', type: 'file', size: 3, ignored: false },
    ],
    truncated: false,
  },
}

function handlers() {
  return {
    canServeFocus: () => true,
    onFocusRequestSettled: vi.fn(),
    onToggle: vi.fn(),
    onOpen: vi.fn(),
    onRetry: vi.fn(),
  }
}

function tree(shown: Record<string, Level>, expanded: string[], own = handlers()) {
  return (
    <FileTree
      rows={visibleRows({ levels: shown, expanded })}
      label="Workspace files"
      selectedPath="README.md"
      {...own}
    />
  )
}

function renderTree(expanded: string[] = ['internal', 'docs'], shown: Record<string, Level> = levels) {
  const own = handlers()
  const view = render(tree(shown, expanded, own))
  return { ...own, ...view, own }
}

function item(name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return screen.getByRole('treeitem', { name: new RegExp(`^${escaped}`) })
}

describe('FileTree', () => {
  it('draws an ARIA tree with one row in the tab order', () => {
    renderTree()
    expect(screen.getByRole('tree', { name: 'Workspace files' })).toBeInTheDocument()
    const rows = screen.getAllByRole('treeitem')
    expect(rows.filter((row) => row.tabIndex === 0)).toHaveLength(1)
    expect(item('internal')).toHaveAttribute('aria-expanded', 'true')
    expect(item('internal')).toHaveAttribute('aria-level', '1')
    expect(item('parser.go')).toHaveAttribute('aria-level', '2')
    expect(item('parser.go').hasAttribute('aria-expanded')).toBe(false)
    expect(item('elsewhere')).toHaveAttribute('aria-disabled', 'true')
    expect(item('README.md')).toHaveAttribute('aria-current', 'true')
    expect(item('README.md')).toHaveAttribute('aria-posinset', '4')
    expect(item('README.md')).toHaveAttribute('aria-setsize', '4')
  })

  it('moves with the arrows, Home and End', () => {
    renderTree()
    const first = item('internal')
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(item('parser.go'))
    expect(item('parser.go').tabIndex).toBe(0)
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(document.activeElement, 'Left on a child goes to its parent').toBe(item('internal'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement, 'Right on an open directory goes to its first child').toBe(item('parser.go'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' })
    expect(document.activeElement).toBe(item('README.md'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' })
    expect(document.activeElement).toBe(item('internal'))
  })

  it('toggles a directory with the arrows and Enter', () => {
    const { onToggle } = renderTree([])
    const internal = item('internal')
    internal.focus()
    fireEvent.keyDown(internal, { key: 'ArrowRight' })
    expect(onToggle).toHaveBeenLastCalledWith('internal')
    fireEvent.keyDown(internal, { key: 'Enter' })
    expect(onToggle).toHaveBeenCalledTimes(2)
  })

  it('closes an open directory with Left', () => {
    const { onToggle } = renderTree()
    fireEvent.keyDown(item('internal'), { key: 'ArrowLeft' })
    expect(onToggle).toHaveBeenCalledWith('internal')
  })

  it('opens a file, retries a refused level, and never opens an other entry', async () => {
    const { onOpen, onRetry } = renderTree()
    fireEvent.keyDown(item('parser.go'), { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledWith('internal/parser.go')
    await userEvent.click(item('This folder no longer exists.'))
    expect(onRetry).toHaveBeenCalledWith('docs')
    fireEvent.keyDown(item('elsewhere'), { key: 'Enter' })
    await userEvent.click(item('elsewhere'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  // Ruling R8: a held key or an IME commit never moves, toggles or opens a
  // row.
  it('leaves a held or IME key to the row it belongs to', () => {
    const { onOpen, onToggle } = renderTree()
    const first = item('internal')
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown', repeat: true })
    expect(document.activeElement, 'a held key does not move').toBe(first)
    fireEvent.keyDown(first, { key: 'ArrowRight', isComposing: true })
    fireEvent.keyDown(first, { key: 'Enter', keyCode: 229 })
    fireEvent.keyDown(item('parser.go'), { key: 'Enter', isComposing: true })
    expect(onToggle).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
  })

  // Ruling R13: a name the gateway refuses renders but offers no preview.
  it('renders a refused name without opening it', async () => {
    const { onOpen } = renderTree(['internal'], refused)
    expect(item('notes\\draft.md')).toHaveAttribute('aria-disabled', 'true')
    expect(item('C:notes.txt')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.keyDown(item('notes\\draft.md'), { key: 'Enter' })
    await userEvent.click(item('notes\\draft.md'))
    fireEvent.keyDown(item('C:notes.txt'), { key: ' ' })
    await userEvent.click(item('C:notes.txt'))
    expect(onOpen).not.toHaveBeenCalled()
    // A refused spelling is refused at the top of the tree only.
    fireEvent.keyDown(item('D:notes.txt'), { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledWith('internal/D:notes.txt')
  })

  // Ruling R18: a directory the gateway refuses is never opened either.
  it('never opens a refused directory', async () => {
    const { onToggle } = renderTree([], refused)
    const dir = item('C:links')
    expect(dir).toHaveAttribute('aria-disabled', 'true')
    expect(dir).toHaveAttribute('aria-expanded', 'false')
    fireEvent.keyDown(dir, { key: 'ArrowRight' })
    fireEvent.keyDown(dir, { key: 'Enter' })
    await userEvent.click(dir)
    expect(onToggle).not.toHaveBeenCalled()
  })

  // A directory that closes while its child holds the focus must not drop
  // the keyboard to the body: its row takes the focus.
  it('keeps the focus on the directory row when its child goes away', () => {
    const own = handlers()
    const { rerender } = render(tree(levels, ['internal', 'docs'], own))
    item('parser.go').focus()
    rerender(tree(levels, ['docs'], own))
    expect(screen.queryByRole('treeitem', { name: /^parser\.go/ })).toBeNull()
    expect(document.activeElement, 'the directory row takes the focus').toBe(item('internal'))
    expect(item('internal').tabIndex).toBe(0)
  })

  // A note belongs to its own directory: when the note goes away, the
  // focus goes there, not to the note's parent.
  it('hands the focus to a note’s own directory when the note goes away', () => {
    const own = handlers()
    const { rerender } = render(tree(levels, ['internal', 'docs'], own))
    item('This folder no longer exists.').focus()
    const read: Record<string, Level> = {
      ...levels,
      docs: {
        state: 'ready',
        entries: [{ name: 'guide.md', type: 'file', size: 1, ignored: false }],
        truncated: false,
      },
    }
    rerender(tree(read, ['internal', 'docs'], own))
    expect(screen.queryByRole('treeitem', { name: /^This folder/ })).toBeNull()
    expect(document.activeElement, 'the note’s directory takes the focus').toBe(item('docs'))
  })

  // Once the focus has left the tree, a later refresh must not pull it back.
  it('forgets the focused row once the focus has left the tree', async () => {
    const own = handlers()
    const { rerender } = render(tree(levels, ['internal', 'docs'], own))
    item('parser.go').focus()
    item('parser.go').blur()
    await Promise.resolve()
    expect(document.activeElement).toBe(document.body)
    rerender(tree(levels, ['docs'], own))
    expect(document.activeElement, 'the focus stays where the person put it').toBe(document.body)
  })

  // A refresh that removes the focused row hands the focus to the nearest
  // row that is still there.
  it('keeps the focus on the nearest row when a refresh removes the focused one', () => {
    const own = handlers()
    const { rerender } = render(tree(levels, ['internal', 'docs'], own))
    item('README.md').focus()
    const fewer: Record<string, Level> = {
      ...levels,
      '': {
        state: 'ready',
        entries: [
          { name: 'internal', type: 'directory', size: 0, ignored: false },
          { name: 'docs', type: 'directory', size: 0, ignored: false },
          { name: 'elsewhere', type: 'other', size: 0, ignored: false },
        ],
        truncated: false,
      },
    }
    rerender(tree(fewer, ['internal', 'docs'], own))
    expect(document.activeElement, 'the nearest row takes the focus').toBe(item('elsewhere'))
  })

  // A search answer redraws the rows under the keyboard: a row the new
  // answer still names keeps the focus, so a person is never dropped to
  // the body by a result that arrived while they looked.
  it('keeps the focus on a row the next rows still name', () => {
    const own = handlers()
    const { rerender } = render(tree(levels, ['internal', 'docs'], own))
    item('README.md').focus()
    rerender(tree(levels, ['docs'], own))
    expect(screen.queryByRole('treeitem', { name: /^parser\.go/ })).toBeNull()
    expect(document.activeElement, 'the same row keeps the focus').toBe(item('README.md'))
  })

  // The part of a name a search matched is React text inside a mark: never
  // markup, and the name still reads as itself.
  it('marks the part of a name that matched', () => {
    const { container } = render(
      <FileTree
        rows={visibleRows({ levels, expanded: [] })}
        label="Search results"
        selectedPath={null}
        query="read"
        {...handlers()}
      />,
    )
    expect([...container.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['READ'])
    expect(item('README.md')).toHaveTextContent('README.md')
  })

  // A query that matches nothing leaves the name as it is.
  it('draws a name the query does not match without a mark', () => {
    const { container } = render(
      <FileTree
        rows={visibleRows({ levels, expanded: [] })}
        label="Search results"
        selectedPath={null}
        query="zzz"
        {...handlers()}
      />,
    )
    expect(container.querySelectorAll('mark')).toHaveLength(0)
  })

  // Ruling R20: in the search results the arrows only move. Left goes to
  // the parent row, Right to the first child, and only Enter, Space or a
  // click reveals a folder, so a stray arrow never clears the search.
  it('only moves with the arrows in the search results', () => {
    const own = handlers()
    const results = visibleRows(
      buildSearchTree([
        { path: 'internal/pkg', type: 'directory' },
        { path: 'internal/pkg/file.go', type: 'file' },
        { path: 'build', type: 'directory' },
      ]),
    )
    render(<FileTree rows={results} label="Search results" selectedPath={null} query="pkg" results {...own} />)

    const build = item('build')
    build.focus()
    fireEvent.keyDown(build, { key: 'ArrowRight' })
    expect(own.onToggle, 'a closed result folder is not revealed by an arrow').not.toHaveBeenCalled()
    expect(document.activeElement).toBe(build)
    fireEvent.keyDown(build, { key: 'ArrowLeft' })
    expect(document.activeElement, 'Left leaves a top-level row where it is').toBe(build)

    const dir = item('pkg')
    dir.focus()
    fireEvent.keyDown(dir, { key: 'ArrowLeft' })
    expect(own.onToggle, 'Left never closes a result folder').not.toHaveBeenCalled()
    expect(document.activeElement, 'Left goes to the parent row').toBe(item('internal'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement, 'Right goes to the first child').toBe(dir)

    fireEvent.keyDown(dir, { key: 'Enter' })
    expect(own.onToggle, 'act reveals it').toHaveBeenLastCalledWith('internal/pkg')
  })

  // A mark follows the row it belongs to: with a query holding a slash the
  // gateway matched the path, so the name is marked where the path matched.
  it('marks a name a path query matched', () => {
    const results = visibleRows(buildSearchTree([{ path: 'parser/parser.go', type: 'file' }]))
    const { container } = render(
      <FileTree
        rows={results}
        label="Search results"
        selectedPath={null}
        query="parser/pars"
        {...handlers()}
      />,
    )
    expect([...container.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['pars'])
  })

  it('moves the focus to a requested row once it is drawn', () => {
    const props = handlers()
    const request = { path: 'internal/parser.go', id: 1 }
    const { rerender } = render(
      <FileTree
        rows={visibleRows({ levels, expanded: [] })}
        label="Workspace files"
        selectedPath={null}
        focusRequest={request}
        {...props}
      />,
    )
    expect(document.activeElement).toBe(document.body)
    expect(props.onFocusRequestSettled).not.toHaveBeenCalled()
    rerender(
      <FileTree
        rows={visibleRows({ levels, expanded: ['internal'] })}
        label="Workspace files"
        selectedPath={null}
        focusRequest={request}
        {...props}
      />,
    )
    expect(document.activeElement).toBe(item('parser.go'))
    expect(props.onFocusRequestSettled, 'the owner is told the request is spent').toHaveBeenCalledTimes(1)
    // The owner clears the request: nothing pulls the focus back later.
    item('README.md').focus()
    rerender(
      <FileTree
        rows={visibleRows({ levels, expanded: ['internal'] })}
        label="Workspace files"
        selectedPath={null}
        focusRequest={null}
        {...props}
      />,
    )
    expect(document.activeElement, 'a spent request never moves the focus').toBe(item('README.md'))
  })

  // Ruling R20: a request never takes the keyboard from somewhere the person
  // put it; it is dropped instead of served.
  it('drops a requested row the keyboard has left', () => {
    const props = { ...handlers(), canServeFocus: () => false }
    render(
      <FileTree
        rows={visibleRows({ levels, expanded: ['internal'] })}
        label="Workspace files"
        selectedPath={null}
        focusRequest={{ path: 'internal/parser.go', id: 1 }}
        {...props}
      />,
    )
    expect(document.activeElement).toBe(document.body)
    expect(props.onFocusRequestSettled, 'the request is spent, not served').toHaveBeenCalledTimes(1)
  })
})
