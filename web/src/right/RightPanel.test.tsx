import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import type { TabBodies, TabBodyProps } from './bodies'
import { initialLayout, openTab, setOpen, splitPane, type DockLayout } from './dock'
import { createRightLayouts } from './layouts'
import RightPanel, { rightPanelMarker } from './RightPanel'
import { rightServices } from './testing'

function FakeBody({ tab, open, retarget }: TabBodyProps) {
  return (
    <div>
      <p>
        Body of {tab.kind}:{tab.target}
      </p>
      <button type="button" onClick={() => open('preview', 'docs/a.md')}>
        Open a.md
      </button>
      <button type="button" onClick={() => retarget('picked')}>
        Retarget
      </button>
    </div>
  )
}

const bodies: TabBodies = { files: FakeBody, review: FakeBody, preview: FakeBody }

function renderPanel(
  layout: DockLayout = setOpen(initialLayout(), true),
  options: { focusPending?: boolean; only?: TabBodies } = {},
) {
  const layouts = createRightLayouts(memoryStorage())
  layouts.update('s1', () => layout)
  const onCollapse = vi.fn()
  const onFocused = vi.fn()
  const view = render(
    <RightPanel
      sessionId="s1"
      layouts={layouts}
      services={rightServices()}
      focusPending={options.focusPending ?? false}
      onFocused={onFocused}
      onCollapse={onCollapse}
      bodies={options.only ?? bodies}
    />,
  )
  return { ...view, layouts, onCollapse, onFocused }
}

// quiet stops jsdom reporting a body's own throw to the console, and
// silences React's dev-mode log of it; a test of a boundary has to let the
// error happen.
function quiet() {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const prevent = (event: Event) => event.preventDefault()
  window.addEventListener('error', prevent)
  return () => {
    window.removeEventListener('error', prevent)
    logged.mockRestore()
  }
}

// three is a layout with the file tree and two previews, b.md active.
function three(): DockLayout {
  return openTab(openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a.md'), 'preview', 'b.md')
}

describe('RightPanel', () => {
  it('carries the lazy chunk marker', () => {
    const { container } = renderPanel()
    expect(container.querySelector(`[data-lazy="${rightPanelMarker}"]`)).not.toBeNull()
  })

  it('opens a kind from the guide in the guide’s place and focuses its tab', async () => {
    renderPanel()
    await userEvent.click(screen.getByRole('button', { name: /^Files/ }))
    const tab = screen.getByRole('tab', { name: 'Files' })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    expect(document.activeElement).toBe(tab)
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Body of files:')
    expect(screen.queryByRole('tab', { name: 'New tab' })).toBeNull()
  })

  it('moves between tabs with the arrow keys, Home and End', () => {
    renderPanel(three())
    const b = screen.getByRole('tab', { name: 'b.md' })
    b.focus()
    fireEvent.keyDown(b, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'a.md' }))
    expect(screen.getByRole('tab', { name: 'a.md' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Files' }))
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(document.activeElement, 'the arrows wrap').toBe(screen.getByRole('tab', { name: 'b.md' }))
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'b.md' }))
  })

  // Ruling R8: a held key or an IME commit never moves, activates or
  // closes a tab.
  it('leaves a held or IME key to the tab it belongs to', () => {
    renderPanel(three())
    const b = screen.getByRole('tab', { name: 'b.md' })
    b.focus()
    fireEvent.keyDown(b, { key: 'ArrowLeft', repeat: true })
    expect(document.activeElement).toBe(b)
    fireEvent.keyDown(b, { key: 'Home', isComposing: true })
    fireEvent.keyDown(b, { key: 'Home', keyCode: 229 })
    expect(document.activeElement).toBe(b)
    fireEvent.keyDown(b, { key: 'Delete', repeat: true })
    fireEvent.keyDown(b, { key: 'Delete', isComposing: true })
    expect(screen.getByRole('tab', { name: 'b.md' })).toBeInTheDocument()
  })

  it('closes a tab with Delete and hands the focus on', () => {
    renderPanel(three())
    const a = screen.getByRole('tab', { name: 'a.md' })
    a.focus()
    fireEvent.keyDown(a, { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'b.md' }), { key: 'Delete' })
    expect(screen.queryByRole('tab', { name: 'b.md' })).toBeNull()
    expect(document.activeElement, 'the left neighbour takes the focus').toBe(screen.getByRole('tab', { name: 'a.md' }))
    expect(screen.getByRole('tab', { name: 'a.md' })).toHaveAttribute('aria-keyshortcuts', 'Delete')
  })

  it('closes a tab from its mark with the pointer', () => {
    const { container } = renderPanel(three())
    const marks = container.querySelectorAll<HTMLElement>('[data-close]')
    expect(marks).toHaveLength(3)
    expect(marks[1].getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(marks[1])
    expect(screen.queryByRole('tab', { name: 'a.md' })).toBeNull()
  })

  // A pointer close still hands the focus on when the tab it closed was the
  // one in use, or held the keyboard: its chip is gone either way.
  it('hands the focus to the new active tab when the pointer closes the active tab', () => {
    const { container } = renderPanel(three())
    screen.getByRole('tab', { name: 'b.md' }).focus()
    fireEvent.click(container.querySelectorAll<HTMLElement>('[data-close]')[2])
    expect(screen.queryByRole('tab', { name: 'b.md' })).toBeNull()
    expect(document.activeElement, 'the neighbour takes the focus').toBe(screen.getByRole('tab', { name: 'a.md' }))
  })

  it('hands the focus on when the pointer closes the focused tab', () => {
    const { container } = renderPanel(three())
    // A tab other than the active one can hold the keyboard.
    screen.getByRole('tab', { name: 'a.md' }).focus()
    fireEvent.click(container.querySelectorAll<HTMLElement>('[data-close]')[1])
    expect(screen.queryByRole('tab', { name: 'a.md' })).toBeNull()
    expect(document.activeElement, 'the tab in use takes it back').toBe(screen.getByRole('tab', { name: 'b.md' }))
  })

  it('leaves the focus alone when the pointer closes an idle tab', () => {
    const { container } = renderPanel(three())
    screen.getByRole('tab', { name: 'b.md' }).focus()
    fireEvent.click(container.querySelectorAll<HTMLElement>('[data-close]')[0])
    expect(screen.queryByRole('tab', { name: 'Files' })).toBeNull()
    expect(document.activeElement, 'the focused tab keeps it').toBe(screen.getByRole('tab', { name: 'b.md' }))
  })

  it('never closes the quiet guide', () => {
    const { container } = renderPanel()
    const guide = screen.getByRole('tab', { name: 'New tab' })
    fireEvent.keyDown(guide, { key: 'Delete' })
    expect(screen.getByRole('tab', { name: 'New tab' })).toBeInTheDocument()
    expect(container.querySelector('[data-close]')).toBeNull()
    expect(guide.hasAttribute('aria-keyshortcuts')).toBe(false)
  })

  it('splits, moves a tab across and closes the other pane, handing the focus on', async () => {
    renderPanel(openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a.md'))
    await userEvent.click(screen.getByRole('button', { name: 'Split the side panel' }))
    expect(screen.getByRole('tablist', { name: 'Left pane tabs' })).toBeInTheDocument()
    const right = screen.getByRole('tablist', { name: 'Right pane tabs' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'New tab' }))
    expect(right).toContainElement(screen.getByRole('tab', { name: 'New tab' }))

    await userEvent.click(screen.getByRole('tab', { name: 'a.md' }))
    await userEvent.click(screen.getAllByRole('button', { name: 'Move the tab to the other pane' })[0])
    expect(screen.getByRole('tablist', { name: 'Right pane tabs' })).toContainElement(
      screen.getByRole('tab', { name: 'a.md' }),
    )
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'a.md' }))

    await userEvent.click(screen.getAllByRole('button', { name: 'Close this pane' })[1])
    expect(screen.getByRole('tablist', { name: 'Tabs' })).toContainElement(screen.getByRole('tab', { name: 'a.md' }))
    expect(screen.queryByRole('tab', { name: 'New tab' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Files' }))
  })

  it('opens from a body in the other pane when there are two', async () => {
    renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    await userEvent.click(screen.getByRole('tab', { name: 'Files' }))
    await userEvent.click(screen.getByRole('button', { name: 'Open a.md' }))
    expect(screen.getByRole('tablist', { name: 'Right pane tabs' })).toContainElement(
      screen.getByRole('tab', { name: 'a.md' }),
    )
    expect(screen.getByRole('tablist', { name: 'Left pane tabs' })).toContainElement(
      screen.getByRole('tab', { name: 'Files' }),
    )
  })

  // Ruling R19: a body that opens the tab now in its pane hands the focus
  // to it, so the keyboard never falls to the body.
  it('hands the focus to the tab a body opens in the pane that held it', async () => {
    renderPanel(openTab(initialLayout(), 'files', ''))
    await userEvent.click(screen.getByRole('tab', { name: 'Files' }))
    const opener = screen.getByRole('button', { name: 'Open a.md' })
    opener.focus()
    await userEvent.click(opener)
    expect(screen.getByRole('tab', { name: 'a.md' })).toHaveAttribute('aria-selected', 'true')
    expect(document.activeElement, 'the opened tab takes the focus').toBe(
      screen.getByRole('tab', { name: 'a.md' }),
    )
  })

  it('leaves the focus in the tree when the tab opens in the other pane', async () => {
    renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    await userEvent.click(screen.getByRole('tab', { name: 'Files' }))
    const opener = screen.getByRole('button', { name: 'Open a.md' })
    opener.focus()
    await userEvent.click(opener)
    expect(screen.getByRole('tablist', { name: 'Right pane tabs' })).toContainElement(
      screen.getByRole('tab', { name: 'a.md' }),
    )
    expect(document.activeElement, 'the tree keeps the keyboard').toBe(opener)
  })

  it('retargets a tab in place', async () => {
    const { layouts } = renderPanel(openTab(initialLayout(), 'review', ''))
    await userEvent.click(screen.getByRole('button', { name: 'Retarget' }))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Body of review:picked')
    expect(Object.values(layouts.layoutFor('s1').tabs).map((tab) => tab.target)).toEqual(['picked'])
  })

  it('collapses from the last pane only', async () => {
    const { onCollapse } = renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    expect(screen.getAllByRole('button', { name: 'Collapse the side panel' })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the side panel' }))
    expect(onCollapse).toHaveBeenCalledTimes(1)
    // No MouseEvent reaches the shell's dismissal reason.
    expect(onCollapse.mock.calls[0]).toEqual([])
  })

  it('focuses the active tab when asked, once', () => {
    const { onFocused } = renderPanel(three(), { focusPending: true })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'b.md' }))
    expect(onFocused).toHaveBeenCalled()
  })

  // Ruling R13: the drag keeps its share in local state and writes the
  // layout once, when the pointer is up.
  it('drags the split, keeping the share local until the pointer is up', () => {
    const { container, layouts } = renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    const panes = container.querySelector<HTMLElement>('[data-split="true"]')
    if (panes === null) {
      throw new Error('no split panes')
    }
    vi.spyOn(panes, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 400 } as DOMRect)
    const divider = screen.getByRole('separator', { name: 'Resize panes' })
    fireEvent(divider, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 300 }))
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 260 }))
    })
    expect(panes.style.getPropertyValue('--dock-split')).toBe('40%')
    expect(layouts.layoutFor('s1').split, 'a move writes nothing').toBe(0.5)
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 120 }))
    })
    expect(panes.style.getPropertyValue('--dock-split')).toBe('25%')
    expect(layouts.layoutFor('s1').split).toBe(0.5)
    fireEvent(window, new MouseEvent('pointerup'))
    expect(layouts.layoutFor('s1').split, 'the pointerup commits once').toBe(0.25)
    expect(panes.style.getPropertyValue('--dock-split')).toBe('25%')
  })

  it('commits a cancelled drag at its last share, inside the bounds', () => {
    const { container, layouts } = renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    const panes = container.querySelector<HTMLElement>('[data-split="true"]')
    if (panes === null) {
      throw new Error('no split panes')
    }
    vi.spyOn(panes, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 400 } as DOMRect)
    const divider = screen.getByRole('separator', { name: 'Resize panes' })
    fireEvent(divider, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 300 }))
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 2000 }))
    })
    expect(panes.style.getPropertyValue('--dock-split'), 'the share stops at its bound').toBe('75%')
    expect(layouts.layoutFor('s1').split).toBe(0.5)
    fireEvent(window, new MouseEvent('pointercancel'))
    expect(layouts.layoutFor('s1').split).toBe(0.75)
  })

  // A strip whose tabs overflow starts at its left edge, so the panel
  // brings the active tab back into view when it mounts.
  it('brings the active tab into view when the strip mounts', () => {
    const original = Element.prototype.scrollIntoView
    const seen: Element[] = []
    const scrollIntoView = vi.fn(function (this: Element) {
      seen.push(this)
    })
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    try {
      renderPanel(three())
      expect(seen, 'the active tab is the one brought into view').toEqual([
        screen.getByRole('tab', { name: 'b.md' }),
      ])
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
    } finally {
      if (original === undefined) {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
      } else {
        Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: original })
      }
    }
  })

  it('says a saved tab of a kind with no body cannot be shown', () => {
    renderPanel(openTab(initialLayout(), 'review', ''), { only: { files: FakeBody } })
    expect(screen.getByRole('tabpanel')).toHaveTextContent('This tab cannot be shown.')
  })

  // A tab a body opens without focusing it is still brought into view.
  it('brings a tab that becomes active into view', async () => {
    const original = Element.prototype.scrollIntoView
    const seen: Element[] = []
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(function (this: Element) {
        seen.push(this)
      }),
    })
    try {
      renderPanel(three())
      await userEvent.click(screen.getByRole('tab', { name: 'Files' }))
      expect(seen.at(-1), 'the tab now in use is the one brought into view').toBe(
        screen.getByRole('tab', { name: 'Files' }),
      )
    } finally {
      if (original === undefined) {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
      } else {
        Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: original })
      }
    }
  })

  // Every body renders inside its own boundary: a body that throws reads
  // as that tab failing, not as the panel failing to load.
  it('keeps a body that throws inside its own boundary', () => {
    function ThrowingBody(): never {
      throw new Error('a body bug')
    }
    const restore = quiet()
    try {
      renderPanel(openTab(initialLayout(), 'files', ''), { only: { files: ThrowingBody } })
      expect(screen.getByRole('tabpanel')).toHaveTextContent('This tab could not be shown.')
      expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true')
    } finally {
      restore()
    }
  })

  it('starts its body boundary over when another tab takes the place', async () => {
    function SometimesBody({ tab }: TabBodyProps) {
      if (tab.target === 'boom.md') {
        throw new Error('a body bug')
      }
      return <p>Body of {tab.kind}:{tab.target}</p>
    }
    const restore = quiet()
    try {
      renderPanel(openTab(openTab(initialLayout(), 'preview', 'boom.md'), 'preview', 'ok.md'), {
        only: { preview: SometimesBody },
      })
      expect(screen.getByRole('tabpanel')).toHaveTextContent('Body of preview:ok.md')
      await userEvent.click(screen.getByRole('tab', { name: 'boom.md' }))
      expect(screen.getByRole('tabpanel')).toHaveTextContent('This tab could not be shown.')
      await userEvent.click(screen.getByRole('tab', { name: 'ok.md' }))
      expect(screen.getByRole('tabpanel')).toHaveTextContent('Body of preview:ok.md')
    } finally {
      restore()
    }
  })
})
