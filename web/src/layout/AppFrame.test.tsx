import { act, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode, useRef, useState } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import type { RightDismissReason } from '../right/control'
import { setOpen } from '../right/dock'
import { createRightLayouts } from '../right/layouts'
import RightColumn from '../right/RightColumn'
import { rightServices } from '../right/testing'
import SessionRow from '../sidebar/SessionRow'
import { setMediaQueryMatches } from '../test/mediaQueries'
import { createThemeStore } from '../theme/preference'
import app from '../theme/app.css?raw'
import { contrast, rgbOf, vars } from '../theme/contrast'
import design from '../theme/design-platform.css?raw'
import AppFrame, { useSessionChoice, useSidebarControl, type SidebarControl } from './AppFrame'
import frameCss from './AppFrame.module.css?raw'
import { defaultRightWidth, rightMaxWidth, rightMinWidth } from './rightWidth'

const narrowQuery = '(max-width: 767px)'
const darkQuery = '(prefers-color-scheme: dark)'

// rule reads one property of one rule, so a colour test can pin which token
// a selector spends.
function rule(sheet: string, selector: string, property: string): string | null {
  let found: string | null = null
  const source = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const block of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = block[1].split(',').map((entry) => entry.trim())
    if (!selectors.includes(selector)) {
      continue
    }
    const value = new RegExp(`${property}:\\s*([^;]+);`).exec(block[2])
    if (value) {
      found = value[1].trim()
    }
  }
  return found
}

describe('AppFrame', () => {
  it('draws no preview banner and no theme select', () => {
    render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(screen.queryByText('Preview: the new web UI is incomplete')).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Theme' })).toBeNull()
    expect(document.querySelector('[data-topbar]'), 'a wide window has no top bar').toBeNull()
    expect(screen.getByText('sidebar')).toBeInTheDocument()
    expect(screen.getByText('conversation')).toBeInTheDocument()
  })

  // The narrow top bar is the only thing over the columns, and it is 0px
  // tall above the breakpoint: no banner row is left behind to move the
  // shell when it goes (M6).
  it('starts the drawer and the overlay at the top bar height', () => {
    expect(rule(frameCss, '.topbar', 'height')).toBe('var(--crush-layout-topbar-height)')
    expect(rule(frameCss, '.topbar', 'box-sizing'), 'the border sits inside the height').toBe(
      'border-box',
    )
    expect(rule(frameCss, ".frame[data-drawer='true'] .sidebar", 'inset')).toBe(
      'var(--crush-layout-topbar-height) auto 0 0',
    )
    expect(
      rule(frameCss, ".frame[data-right-overlay='true'] .right", 'inset'),
    ).toBe('var(--crush-layout-topbar-height) 0 0 0')
    expect(rule(app, ':root', '--crush-layout-topbar-height'), 'the narrow top bar').toBe('30px')
    expect(app).toMatch(/--crush-layout-topbar-height:\s*0px/)
    expect(frameCss).not.toMatch(/crush-layout-banner-height/)
    expect(app).not.toMatch(/crush-layout-banner-height/)
  })

  it('renders the connection status row above the columns', () => {
    render(
      <AppFrame sidebar={<p>sidebar</p>} status={<p>Reconnecting…</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const status = screen.getByText('Reconnecting…')
    const frame = screen.getByTestId('app-frame')
    expect(status.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // Below the breakpoint the drawer's own toggle is hidden with the panel,
  // so a bare top bar carries the opener.
  it('keeps the sidebar opener in a narrow top bar', () => {
    setMediaQueryMatches(narrowQuery, true)
    render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const bar = document.querySelector('[data-topbar]')
    expect(bar).not.toBeNull()
    expect(bar).toContainElement(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(bar).toHaveTextContent('»')
  })

  it('lets the content region take focus for a dismissed alert', () => {
    render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const main = screen.getByRole('main')
    expect(main).toHaveAttribute('tabindex', '-1')
    main.focus()
    expect(document.activeElement).toBe(main)
  })

  it('collapses the sidebar to the rail and back', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector('[data-testid="app-frame"]')
    expect(frame?.getAttribute('data-collapsed')).toBe('false')
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(frame?.getAttribute('data-collapsed')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(frame?.getAttribute('data-collapsed')).toBe('false')
  })

  it('folds the sidebar and shows the session list from its control', () => {
    let control: SidebarControl | null = null
    function Probe() {
      control = useSidebarControl()
      return null
    }
    const { container } = render(
      <AppFrame
        sidebar={
          <nav aria-label="Sessions">
            <button type="button">First session</button>
          </nav>
        }
      >
        <Probe />
      </AppFrame>,
    )
    const frame = container.querySelector('[data-testid="app-frame"]')
    act(() => control?.toggleSidebar())
    expect(frame?.getAttribute('data-collapsed')).toBe('true')
    act(() => control?.showSessions())
    expect(frame?.getAttribute('data-collapsed')).toBe('false')
    expect(screen.getByRole('button', { name: 'First session' })).toHaveFocus()
  })

  it('has no sidebar control outside a frame', () => {
    let control: SidebarControl | null | undefined
    function Probe() {
      control = useSidebarControl()
      return null
    }
    render(<Probe />)
    expect(control).toBeNull()
  })

  it('opens the sidebar as a modal drawer below the breakpoint', async () => {
    const user = userEvent.setup()
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      const frame = container.querySelector('[data-testid="app-frame"]')
      expect(frame?.getAttribute('data-drawer')).toBe('false')
      await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
      expect(frame?.getAttribute('data-drawer')).toBe('true')
      expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(frame?.getAttribute('data-drawer')).toBe('false')
    } finally {
      window.matchMedia = original
    }
  })

  it('opens the narrow drawer from a visible opener outside the panel', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const panel = screen.getByTestId('sidebar-panel')
    const opener = screen.getByRole('button', { name: 'Open sidebar' })
    expect(panel.contains(opener)).toBe(false)
    expect(opener.getAttribute('aria-controls')).toBe(panel.id)

    await user.click(opener)
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(opener)
    expect(panel.contains(document.activeElement)).toBe(false)
  })

  it('marks the conversation inert while the modal drawer is open', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const main = container.querySelector('main')
    expect(main?.hasAttribute('inert')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(main?.hasAttribute('inert')).toBe(true)

    await user.keyboard('{Escape}')
    expect(main?.hasAttribute('inert')).toBe(false)
  })

  // Ruling M7: a dialog covers the frame and takes the focus, so the
  // drawer it may hold closes instead of keeping a key trap behind it.
  it('closes the narrow drawer when a dialog covers the frame', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const { rerender } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = screen.getByTestId('app-frame')
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(frame.getAttribute('data-drawer')).toBe('true')
    rerender(
      <AppFrame sidebar={<p>sidebar</p>} covered>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(frame.getAttribute('data-drawer')).toBe('false')
  })

  // A dialog that covers a narrow frame closes the drawer (Ruling M7); when
  // it goes, the keyboard comes home to the button that opens the drawer
  // again, which is where Settings opened from the drawer leaves it
  // (Task 12 carry).
  it('hands the keyboard to the drawer opener when the dialog over it closes', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const frame = (covered: boolean) => (
      <AppFrame sidebar={<p>sidebar</p>} covered={covered}>
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(frame(false))
    const opener = screen.getByRole('button', { name: 'Open sidebar' })
    await user.click(opener)
    rerender(frame(true))
    await act(async () => undefined)
    expect(screen.getByTestId('app-frame').getAttribute('data-drawer')).toBe('false')
    rerender(frame(false))
    await act(async () => undefined)
    expect(opener, 'the keyboard comes home to the drawer').toHaveFocus()
  })

  it('leaves a wide frame\'s keyboard alone when a dialog closes', async () => {
    setMediaQueryMatches(narrowQuery, false)
    const frame = (covered: boolean) => (
      <AppFrame sidebar={<p>sidebar</p>} covered={covered}>
        <button type="button">Watch</button>
      </AppFrame>
    )
    const { rerender } = render(frame(false))
    const watch = screen.getByRole('button', { name: 'Watch' })
    act(() => watch.focus())
    rerender(frame(true))
    await act(async () => undefined)
    rerender(frame(false))
    await act(async () => undefined)
    expect(document.activeElement, 'no drawer was closed').toBe(watch)
  })

  // Ruling R23: the drawer's hand-back is the narrow frame's answer only.
  // A dialog that stood over a drawer the person then widened away leaves
  // the keyboard where the dialog itself put it (the Settings trigger, now
  // in the sidebar), so the frame lands nothing.
  it('leaves the keyboard to the dialog when the window widens under it', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const frame = (covered: boolean) => (
      <AppFrame sidebar={<p>sidebar</p>} foot={<button type="button">Settings</button>} covered={covered}>
        <p role="log" tabIndex={-1}>transcript</p>
      </AppFrame>
    )
    const { rerender } = render(frame(false))
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    const trigger = screen.getByRole('button', { name: 'Settings' })
    act(() => trigger.focus())
    rerender(frame(true))
    await act(async () => undefined)
    act(() => setMediaQueryMatches(narrowQuery, false))
    rerender(frame(false))
    await act(async () => undefined)
    expect(trigger, 'the dialog\'s own landing stands').toHaveFocus()
  })

  // A card waiting in the dock is where the keyboard goes (Ruling R17), so
  // the drawer's opener does not take it instead.
  it('leaves the keyboard to a waiting card when the dialog over the drawer closes', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const frame = (covered: boolean) => (
      <AppFrame sidebar={<p>sidebar</p>} covered={covered}>
        <p role="log">transcript</p>
      </AppFrame>
    )
    const { rerender } = render(frame(false))
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    rerender(frame(true))
    await act(async () => undefined)
    const host = document.createElement('div')
    const card = document.createElement('section')
    host.append(card)
    host.dataset.interactions = ''
    card.tabIndex = -1
    document.body.append(host)
    try {
      act(() => card.focus())
      rerender(frame(false))
      await act(async () => undefined)
      expect(card, 'the card keeps the keyboard').toHaveFocus()
    } finally {
      host.remove()
    }
  })

  it('returns focus to the opener when the drawer close button is used', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector('[data-testid="app-frame"]')
    const opener = screen.getByRole('button', { name: 'Open sidebar' })
    await user.click(opener)
    expect(frame?.getAttribute('data-drawer')).toBe('true')

    await user.click(screen.getByRole('button', { name: 'Close sidebar' }))
    expect(frame?.getAttribute('data-drawer')).toBe('false')
    expect(document.activeElement).toBe(opener)
  })

  it('closes the drawer and drops the key handler when the window widens', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      const frame = container.querySelector('[data-testid="app-frame"]')
      await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
      expect(frame?.getAttribute('data-drawer')).toBe('true')

      const keyHandlers = addSpy.mock.calls
        .filter(([type]) => type === 'keydown')
        .map(([, listener]) => listener)
      expect(keyHandlers).toHaveLength(1)

      act(() => setMediaQueryMatches(narrowQuery, false))
      expect(frame?.getAttribute('data-drawer')).toBe('false')
      expect(removeSpy).toHaveBeenCalledWith('keydown', keyHandlers[0])

      const focusBefore = document.activeElement
      await user.keyboard('{Escape}')
      expect(document.activeElement).toBe(focusBefore)
    } finally {
      addSpy.mockRestore()
      removeSpy.mockRestore()
    }
  })

  it('leaves the drawer open when Escape only cancels a rename', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const { container } = render(
      <AppFrame
        sidebar={
          <SessionRow
            row={{
              id: 's1',
              parent_session_id: '',
              title: 'Port the parser',
              message_count: 2,
              updated_at: 20,
              status: 'idle',
            }}
            selected={false}
            unread={false}
            onSelect={vi.fn()}
            onRename={vi.fn()}
            onDelete={vi.fn()}
            onCopyId={vi.fn()}
            onOpenInTerminal={vi.fn()}
          />
        }
      >
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector('[data-testid="app-frame"]')
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    await user.click(screen.getByLabelText('Rename session'))
    expect(screen.getByLabelText('Session title')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    // The rename box consumed the key: the drawer is still open and the row
    // is back to its title.
    expect(frame?.getAttribute('data-drawer')).toBe('true')
    expect(screen.queryByLabelText('Session title')).toBeNull()

    await user.keyboard('{Escape}')
    expect(frame?.getAttribute('data-drawer')).toBe('false')
  })

  it('closes the drawer and takes focus when the sidebar picks a session', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    // The sidebar reaches the frame through the context, because the frame
    // takes the sidebar as an element.
    function Picker() {
      const choose = useSessionChoice()
      return (
        <button type="button" onClick={choose}>
          pick
        </button>
      )
    }
    const { container } = render(
      <AppFrame sidebar={<Picker />}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector('[data-testid="app-frame"]')
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(frame?.getAttribute('data-drawer')).toBe('true')

    await user.click(screen.getByRole('button', { name: 'pick' }))
    expect(frame?.getAttribute('data-drawer')).toBe('false')
    // The pick revealed the conversation, so the focus goes there instead of
    // back to the opener the person has moved past.
    expect(document.activeElement).toBe(screen.getByRole('main'))
  })

  it('leaves the columns alone when a session is picked in a wide window', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, false)
    function Picker() {
      const choose = useSessionChoice()
      return (
        <button type="button" onClick={choose}>
          pick
        </button>
      )
    }
    const { container } = render(
      <AppFrame sidebar={<Picker />}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector('[data-testid="app-frame"]')
    await user.click(screen.getByRole('button', { name: 'pick' }))
    expect(frame?.getAttribute('data-collapsed')).toBe('false')
    expect(screen.getByText('conversation')).toBeInTheDocument()
  })

  it('traps Tab inside the drawer', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    render(
      <AppFrame
        sidebar={
          <>
            <button type="button">one</button>
            <button type="button">two</button>
          </>
        }
      >
        <p>conversation</p>
      </AppFrame>,
    )
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    const dialog = screen.getByRole('dialog', { name: 'Sessions' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close sidebar' }))
    expect(dialog.contains(document.activeElement)).toBe(true)

    await user.click(screen.getByRole('button', { name: 'two' }))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close sidebar' }))

    await user.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'two' }))
  })

  it('keeps Shift+Tab inside the drawer right after opening', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    render(
      <AppFrame
        sidebar={
          <>
            <button type="button">one</button>
            <button type="button">two</button>
          </>
        }
      >
        <p>conversation</p>
      </AppFrame>,
    )
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    const dialog = screen.getByRole('dialog', { name: 'Sessions' })

    await user.tab({ shift: true })
    expect(dialog.contains(document.activeElement)).toBe(true)

    screen.getByRole('button', { name: 'Open sidebar' }).focus()
    await user.tab()
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('labels the resizer and points the wide toggle at the panel', () => {
    render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const panel = screen.getByTestId('sidebar-panel')
    expect(screen.getByRole('separator', { name: 'Resize sidebar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Collapse sidebar' }).getAttribute('aria-controls')).toBe(
      panel.id,
    )
  })

  it('ignores a drag that does not start with the primary button', () => {
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
    const separator = screen.getByRole('separator')
    fireEvent(separator, new MouseEvent('pointerdown', { bubbles: true, button: 2, clientX: 300 }))
    fireEvent(window, new MouseEvent('pointermove', { clientX: 360 }))
    fireEvent(window, new MouseEvent('pointerup'))
    expect(frame?.style.getPropertyValue('--crush-sidebar-width')).toBe('280px')
  })

  it('drops the drag listeners when the pointer is cancelled', () => {
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
    const separator = screen.getByRole('separator')
    fireEvent(separator, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 300 }))
    fireEvent(window, new MouseEvent('pointermove', { clientX: 330 }))
    expect(frame?.style.getPropertyValue('--crush-sidebar-width')).toBe('310px')

    fireEvent(window, new Event('pointercancel'))
    fireEvent(window, new MouseEvent('pointermove', { clientX: 400 }))
    expect(frame?.style.getPropertyValue('--crush-sidebar-width')).toBe('310px')
  })

  it('sets the sidebar width through a custom property on the frame', () => {
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
    expect(frame?.style.getPropertyValue('--crush-sidebar-width')).toBe('280px')
    expect(frame?.style.width).toBe('')
  })

  // The theme lives in Settings > General now (Ruling R7): the frame paints
  // the preference and keeps the store's copy, with no select of its own.
  it('paints the preference Settings writes and stores it', () => {
    const storage = memoryStorage()
    const theme = createThemeStore(storage)
    render(
      <AppFrame storage={storage} theme={theme} sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(document.documentElement.dataset.dsTheme).toBe('light')
    act(() => theme.set('dark'))
    expect(storage.getItem('crush.theme')).toBe('dark')
    expect(document.documentElement.dataset.dsTheme).toBe('dark')
    act(() => theme.set('light'))
    expect(document.documentElement.dataset.dsTheme).toBe('light')
  })

  it('starts on the stored preference', () => {
    render(
      <AppFrame storage={memoryStorage({ 'crush.theme': 'dark' })} sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(document.documentElement.dataset.dsTheme).toBe('dark')
  })

  it('follows the system theme while the preference is system', () => {
    render(
      <AppFrame storage={memoryStorage()} sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(document.documentElement.dataset.dsTheme).toBe('light')

    setMediaQueryMatches(darkQuery, true)
    expect(document.documentElement.dataset.dsTheme).toBe('dark')

    setMediaQueryMatches(darkQuery, false)
    expect(document.documentElement.dataset.dsTheme).toBe('light')
  })

  it('leaves an explicit preference alone when the system theme changes', () => {
    render(
      <AppFrame storage={memoryStorage({ 'crush.theme': 'light' })} sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(document.documentElement.dataset.dsTheme).toBe('light')

    setMediaQueryMatches(darkQuery, true)
    expect(document.documentElement.dataset.dsTheme).toBe('light')
  })

  it('stops following the system theme when it unmounts', () => {
    const { unmount } = render(
      <AppFrame storage={memoryStorage()} sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    unmount()

    setMediaQueryMatches(darkQuery, true)
    expect(document.documentElement.dataset.dsTheme).toBe('light')
  })
})

describe('the right column', () => {
  it('draws the side panel and its resizer only when given one', () => {
    const { rerender } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
    rerender(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const aside = screen.getByRole('complementary', { name: 'Side panel' })
    expect(aside.id).toBe('crush-right')
    expect(aside).toHaveTextContent('panel')
    expect(aside.dataset.overlay).toBe('false')
    expect(screen.getByRole('separator', { name: 'Resize side panel' })).toBeInTheDocument()
  })

  it('drags the side panel between its bounds', () => {
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
    const aside = screen.getByRole('complementary', { name: 'Side panel' })
    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue({ width: 600 } as DOMRect)
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    try {
      const separator = screen.getByRole('separator', { name: 'Resize side panel' })
      fireEvent(separator, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 800 }))
      fireEvent(window, new MouseEvent('pointermove', { clientX: 700 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('700px')
      fireEvent(window, new MouseEvent('pointermove', { clientX: 0 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('758px')
      fireEvent(window, new MouseEvent('pointermove', { clientX: 2000 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('320px')
      fireEvent(window, new MouseEvent('pointerup'))
      fireEvent(window, new MouseEvent('pointermove', { clientX: 700 }))
      expect(frame?.style.getPropertyValue('--crush-right-width'), 'the drag ended').toBe('320px')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('lays the side panel over a narrow window and closes it on Escape', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(container.querySelector('main')?.hasAttribute('inert')).toBe(true)
    expect(screen.getByRole('complementary', { name: 'Side panel' }).dataset.overlay).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onRightDismiss).toHaveBeenCalledTimes(1)
  })

  it('leaves Escape to a control that handled it', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    render(
      <AppFrame
        sidebar={<p>sidebar</p>}
        right={<input aria-label="Search files" />}
        onRightDismiss={onRightDismiss}
      >
        <p>conversation</p>
      </AppFrame>,
    )
    const field = screen.getByRole('textbox', { name: 'Search files' })
    field.addEventListener('keydown', (event) => event.preventDefault())
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onRightDismiss).not.toHaveBeenCalled()
  })

  it('keeps the conversation live beside the panel in a wide window', () => {
    const onRightDismiss = vi.fn()
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(container.querySelector('main')?.hasAttribute('inert')).toBe(false)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onRightDismiss).not.toHaveBeenCalled()
  })

  // Ruling R8: a held key, an IME commit or a dialog standing over the
  // frame never collapses the panel behind it.
  it('leaves a held, IME or covered Escape to the layer it belongs to', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    const panel = (
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(panel)
    fireEvent.keyDown(window, { key: 'Escape', repeat: true })
    fireEvent.keyDown(window, { key: 'Escape', isComposing: true })
    fireEvent.keyDown(window, { key: 'Escape', keyCode: 229 })
    expect(onRightDismiss).not.toHaveBeenCalled()

    rerender(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} covered onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onRightDismiss, 'a dialog above the frame owns the key').not.toHaveBeenCalled()

    rerender(panel)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onRightDismiss).toHaveBeenCalledTimes(1)
  })

  it('resizes the side panel from the keyboard', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
      const separator = screen.getByRole('separator', { name: 'Resize side panel' })
      expect(separator).toHaveAttribute('tabindex', '0')
      expect(separator.getAttribute('aria-valuemin')).toBe(String(rightMinWidth))
      expect(separator.getAttribute('aria-valuemax')).toBe(String(rightMaxWidth(1440, 280)))
      expect(separator.getAttribute('aria-valuenow')).toBe(String(defaultRightWidth(1440, 280)))

      // Moving the edge left widens the panel, sixteen pixels a press.
      fireEvent.keyDown(separator, { key: 'ArrowLeft' })
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('664px')
      expect(separator.getAttribute('aria-valuenow')).toBe('664')
      fireEvent.keyDown(separator, { key: 'ArrowRight' })
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('648px')

      // A held key and an IME commit do not repeat the move.
      fireEvent.keyDown(separator, { key: 'ArrowLeft', repeat: true })
      fireEvent.keyDown(separator, { key: 'ArrowLeft', isComposing: true })
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('648px')

      // Home and End jump to the bounds, as a split's arrows do.
      fireEvent.keyDown(separator, { key: 'End' })
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('758px')
      expect(separator.getAttribute('aria-valuenow')).toBe('758')
      fireEvent.keyDown(separator, { key: 'Home' })
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('320px')
      expect(separator.getAttribute('aria-valuenow')).toBe('320')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  // Ruling R15: a window too narrow for the columns lays the panel over the
  // conversation, below the drawer breakpoint or above it.
  it('lays the panel over a window too narrow for the columns', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 768 })
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      // 768 px cannot hold 280 + 400 + 320 and the two rules.
      expect(container.querySelector('main')?.hasAttribute('inert')).toBe(true)
      expect(screen.getByRole('complementary', { name: 'Side panel' }).dataset.overlay).toBe('true')
      expect(screen.getByTestId('app-frame').dataset.rightOverlay).toBe('true')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('keeps the columns while the window can hold them', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 })
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      // 1100 px holds 280 + 400 + 320 and the two rules with room spare.
      expect(screen.getByRole('complementary', { name: 'Side panel' }).dataset.overlay).toBe('false')
      expect(container.querySelector('main')?.hasAttribute('inert')).toBe(false)
      const separator = screen.getByRole('separator', { name: 'Resize side panel' })
      expect(Number(separator.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(rightMinWidth)
      expect(separator.getAttribute('aria-valuemax')).toBe(String(rightMaxWidth(1100, 280)))
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('switches back to the columns when the sidebar collapses at a borderline width', async () => {
    const user = userEvent.setup()
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 940 })
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      // 940 px holds the rail's 56 + 400 + 320 and the rules, not the 280.
      expect(screen.getByRole('complementary', { name: 'Side panel' }).dataset.overlay).toBe('true')
      expect(container.querySelector('main')?.hasAttribute('inert')).toBe(true)
      // Ruling R16: only the conversation goes inert; the sidebar keeps
      // its controls, so its collapse still works beside the overlay.
      expect(screen.getByTestId('sidebar-panel').hasAttribute('inert')).toBe(false)

      await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
      expect(screen.getByRole('complementary', { name: 'Side panel' }).dataset.overlay).toBe('false')
      expect(container.querySelector('main')?.hasAttribute('inert')).toBe(false)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('keeps the focus and closes the conversation when the panel becomes an overlay', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 })
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>} right={<button type="button">Files</button>}>
          <p>conversation</p>
        </AppFrame>,
      )
      const files = screen.getByRole('button', { name: 'Files' })
      files.focus()

      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 768 })
      fireEvent(window, new Event('resize'))
      expect(screen.getByRole('complementary', { name: 'Side panel' }).dataset.overlay).toBe('true')
      expect(container.querySelector('main')?.hasAttribute('inert')).toBe(true)
      expect(document.activeElement, 'the panel keeps the focus it had').toBe(files)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('takes the focus into the panel when the conversation goes under it', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 })
    try {
      render(
        <AppFrame sidebar={<p>sidebar</p>} right={<button type="button">Files</button>}>
          <p>conversation</p>
        </AppFrame>,
      )
      screen.getByRole('main').focus()
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 768 })
      fireEvent(window, new Event('resize'))
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Files' }))
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('re-clamps the side panel when the sidebar opens beside it', async () => {
    const user = userEvent.setup()
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
      await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
      // Collapsed to its 56 px rail, the conversation can spare 982 px.
      const separator = screen.getByRole('separator', { name: 'Resize side panel' })
      fireEvent(separator, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 0 }))
      fireEvent(window, new MouseEvent('pointermove', { clientX: -2000 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('982px')
      fireEvent(window, new MouseEvent('pointerup'))

      // Opening the sidebar takes 224 px back, so the panel follows it in.
      await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('758px')
      expect(separator.getAttribute('aria-valuenow')).toBe('758')
      expect(separator.getAttribute('aria-valuemax')).toBe('758')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('clamps the chosen width when the window narrows', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    try {
      const { container } = render(
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
          <p>conversation</p>
        </AppFrame>,
      )
      const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
      // Until the first drag the sheet's clamp sizes the panel, so a
      // resize writes nothing.
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 })
      fireEvent(window, new Event('resize'))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('')

      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
      const separator = screen.getByRole('separator', { name: 'Resize side panel' })
      fireEvent(separator, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 800 }))
      fireEvent(window, new MouseEvent('pointermove', { clientX: 0 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('758px')

      // 1100 px leaves the conversation 400 beside the 280 px sidebar and
      // two rules: 418.
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 })
      fireEvent(window, new Event('resize'))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('418px')
      fireEvent(window, new MouseEvent('pointerup'))
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('takes the focus into the overlay and hands it back to the header toggle', async () => {
    setMediaQueryMatches(narrowQuery, true)
    const layouts = createRightLayouts(memoryStorage())
    layouts.update('s1', (layout) => setOpen(layout, true))
    const services = rightServices()
    const panel = (show: boolean) => (
      <AppFrame
        sidebar={<p>sidebar</p>}
        right={
          show ? (
            <RightColumn
              sessionId="s1"
              layouts={layouts}
              services={services}
              focusPending={false}
              onFocused={vi.fn()}
              onCollapse={vi.fn()}
              dismissal={{ current: null }}
            />
          ) : undefined
        }
        onRightDismiss={vi.fn()}
      >
        <button type="button" data-right-toggle="" aria-label="Side panel">
          ◨
        </button>
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(panel(true))
    const tab = await screen.findByRole('tab', { name: 'New tab' }, { timeout: 5000 })

    // The person tabs on and comes back: the hand-back follows where the
    // focus is when the panel goes, not where it was when the panel opened.
    tab.focus()
    rerender(panel(false))
    await vi.waitFor(() =>
      expect(document.activeElement, 'the hand-back goes to the toggle').toBe(
        screen.getByRole('button', { name: 'Side panel' }),
      ),
    )
  })

  it('leaves a focus outside the panel alone when the panel goes', async () => {
    setMediaQueryMatches(narrowQuery, true)
    const layouts = createRightLayouts(memoryStorage())
    const services = rightServices()
    const panel = (show: boolean) => (
      <AppFrame
        sidebar={<p>sidebar</p>}
        right={
          show ? (
            <RightColumn
              sessionId="s1"
              layouts={layouts}
              services={services}
              focusPending={false}
              onFocused={vi.fn()}
              onCollapse={vi.fn()}
              dismissal={{ current: null }}
            />
          ) : undefined
        }
        onRightDismiss={vi.fn()}
      >
        <button type="button" data-right-toggle="" aria-label="Side panel">
          ◨
        </button>
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(panel(true))
    await screen.findByRole('tab', { name: 'New tab' })
    const opener = screen.getByRole('button', { name: 'Open sidebar' })
    opener.focus()

    rerender(panel(false))
    expect(document.activeElement, 'the panel did not hold the focus').toBe(opener)
  })

  // Ruling R14: the overlay carries a visible Close control of its own,
  // because the conversation it covers is inert; using it hands the focus
  // on to the header toggle.
  it('draws the Close control only while the panel lays over the conversation', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    try {
      render(
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} onRightDismiss={vi.fn()}>
          <p>conversation</p>
        </AppFrame>,
      )
      expect(screen.queryByRole('button', { name: 'Close the side panel' })).toBeNull()
      expect(screen.getByRole('separator', { name: 'Resize side panel' })).toBeInTheDocument()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('closes the overlay from its own Close button and hands the focus to the toggle', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    const panel = (show: boolean) => (
      <AppFrame sidebar={<p>sidebar</p>} right={show ? <p>panel</p> : undefined} onRightDismiss={onRightDismiss}>
        <button type="button" data-right-toggle="" aria-label="Side panel">
          ◨
        </button>
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(panel(true))
    const toggle = screen.getByRole('button', { name: 'Side panel' })
    await user.click(screen.getByRole('button', { name: 'Close the side panel' }))
    expect(onRightDismiss).toHaveBeenCalledTimes(1)
    rerender(panel(false))
    await vi.waitFor(() => expect(document.activeElement, 'the Close hands on').toBe(toggle))
  })

  // Ruling R14: a permission or question card arriving for the session on
  // screen dismisses any overlay, which would stand in its way.
  it('dismisses the narrow overlay when a request card arrives', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    const panel = (count: number) => (
      <AppFrame
        sidebar={<p>sidebar</p>}
        requests={{ session: 's1', count }}
        right={<p>panel</p>}
        onRightDismiss={onRightDismiss}
      >
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(panel(0))
    rerender(panel(1))
    expect(onRightDismiss).toHaveBeenCalledTimes(1)
    rerender(panel(1))
    rerender(panel(0))
    expect(onRightDismiss, 'only an arrival dismisses').toHaveBeenCalledTimes(1)
  })

  // Ruling R14 (clarified): the wide overlay, laid over the conversation
  // in a window that cannot hold the columns, dismisses for a card too.
  it('dismisses the wide overlay when a request card arrives', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 })
    try {
      const onRightDismiss = vi.fn()
      const panel = (count: number) => (
        <AppFrame
          sidebar={<p>sidebar</p>}
          requests={{ session: 's1', count }}
          right={<p>panel</p>}
          onRightDismiss={onRightDismiss}
        >
          <p>conversation</p>
        </AppFrame>
      )
      const { rerender } = render(panel(0))
      // 1000 px cannot hold 280 + 400 + 320 and the two rules, and the
      // window is above the drawer breakpoint.
      expect(screen.getByTestId('app-frame').dataset.rightOverlay).toBe('true')
      rerender(panel(1))
      expect(onRightDismiss).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('leaves the columns beside an arriving card', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    try {
      const onRightDismiss = vi.fn()
      const panel = (count: number) => (
        <AppFrame
          sidebar={<p>sidebar</p>}
          requests={{ session: 's1', count }}
          right={<p>panel</p>}
          onRightDismiss={onRightDismiss}
        >
          <p>conversation</p>
        </AppFrame>
      )
      const { rerender } = render(panel(0))
      rerender(panel(1))
      expect(onRightDismiss, 'a card beside the columns dismisses nothing').not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  // The InteractionDock's rule: a session opened with a card already
  // waiting is not an arrival, so its panel is not saved as closed.
  it('leaves the panel alone when a switch lands on a session that waits', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    const panel = (session: string, count: number) => (
      <AppFrame
        sidebar={<p>sidebar</p>}
        requests={{ session, count }}
        right={<p>panel</p>}
        onRightDismiss={onRightDismiss}
      >
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(panel('s1', 0))
    rerender(panel('s2', 1))
    expect(onRightDismiss, 'a waiting card in another session is not an arrival').not.toHaveBeenCalled()
    rerender(panel('s2', 2))
    expect(onRightDismiss).toHaveBeenCalledTimes(1)
  })

  // Ruling R17: a card that dismisses the overlay takes the focus the
  // panel held, so the keyboard goes to the request, not the header.
  it('hands the focus from the dismissed overlay to the card that arrived', async () => {
    setMediaQueryMatches(narrowQuery, true)
    function Shell({ count }: { count: number }) {
      const [open, setPanelOpen] = useState(true)
      const dismissal = useRef<RightDismissReason>(null)
      const [layouts] = useState(() => {
        const store = createRightLayouts(memoryStorage())
        store.update('s1', (layout) => setOpen(layout, true))
        return store
      })
      const [services] = useState(() => rightServices())
      return (
        <AppFrame
          sidebar={<p>sidebar</p>}
          requests={{ session: 's1', count }}
          onRightDismiss={(reason) => {
            dismissal.current = reason ?? null
            setPanelOpen(false)
          }}
          right={
            open ? (
              <RightColumn
                sessionId="s1"
                layouts={layouts}
                services={services}
                focusPending={false}
                onFocused={vi.fn()}
                onCollapse={() => {
                  dismissal.current = null
                  setPanelOpen(false)
                }}
                dismissal={dismissal}
              />
            ) : undefined
          }
        >
          <button type="button" data-right-toggle="" aria-label="Side panel">
            ◨
          </button>
          {count > 0 ? (
            <div data-interactions="">
              <section tabIndex={-1} aria-label="Allow Edit to write?">
                card
              </section>
            </div>
          ) : null}
        </AppFrame>
      )
    }
    const { rerender } = render(<Shell count={0} />)
    const tab = await screen.findByRole('tab', { name: 'New tab' }, { timeout: 5000 })
    tab.focus()
    rerender(<Shell count={1} />)
    const card = document.querySelector<HTMLElement>('[data-interactions] section')
    await vi.waitFor(() =>
      expect(document.activeElement, 'the card takes the focus the panel held').toBe(card),
    )
  })

  // Ruling R17: only a card arrival sends the focus into the card. A card
  // that was already standing when the person collapses the panel is not
  // the thing that closed it.
  it('keeps the focus on the toggle when a waiting card did not close the panel', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    function Shell() {
      const [open, setPanelOpen] = useState(true)
      const dismissal = useRef<RightDismissReason>(null)
      const [layouts] = useState(() => {
        const store = createRightLayouts(memoryStorage())
        store.update('s1', (layout) => setOpen(layout, true))
        return store
      })
      const [services] = useState(() => rightServices())
      return (
        <AppFrame
          sidebar={<p>sidebar</p>}
          requests={{ session: 's1', count: 1 }}
          onRightDismiss={(reason) => {
            dismissal.current = reason ?? null
            setPanelOpen(false)
          }}
          right={
            open ? (
              <RightColumn
                sessionId="s1"
                layouts={layouts}
                services={services}
                focusPending={false}
                onFocused={vi.fn()}
                onCollapse={() => {
                  dismissal.current = null
                  setPanelOpen(false)
                }}
                dismissal={dismissal}
              />
            ) : undefined
          }
        >
          <button type="button" data-right-toggle="" aria-label="Side panel">
            ◨
          </button>
          <div data-interactions="">
            <section tabIndex={-1} aria-label="Allow Edit to write?">
              card
            </section>
          </div>
        </AppFrame>
      )
    }
    render(<Shell />)
    const collapse = await screen.findByRole('button', { name: 'Collapse the side panel' })
    collapse.focus()
    await user.click(collapse)
    await vi.waitFor(() =>
      expect(document.activeElement, 'the toggle takes the focus, not the card').toBe(
        screen.getByRole('button', { name: 'Side panel' }),
      ),
    )
  })

  it('keeps the focus on the toggle when Escape closes the overlay beside a waiting card', async () => {
    setMediaQueryMatches(narrowQuery, true)
    function Shell() {
      const [open, setPanelOpen] = useState(true)
      const dismissal = useRef<RightDismissReason>(null)
      const [layouts] = useState(() => {
        const store = createRightLayouts(memoryStorage())
        store.update('s1', (layout) => setOpen(layout, true))
        return store
      })
      const [services] = useState(() => rightServices())
      return (
        <AppFrame
          sidebar={<p>sidebar</p>}
          requests={{ session: 's1', count: 1 }}
          onRightDismiss={(reason) => {
            dismissal.current = reason ?? null
            setPanelOpen(false)
          }}
          right={
            open ? (
              <RightColumn
                sessionId="s1"
                layouts={layouts}
                services={services}
                focusPending={false}
                onFocused={vi.fn()}
                onCollapse={() => {
                  dismissal.current = null
                  setPanelOpen(false)
                }}
                dismissal={dismissal}
              />
            ) : undefined
          }
        >
          <button type="button" data-right-toggle="" aria-label="Side panel">
            ◨
          </button>
          <div data-interactions="">
            <section tabIndex={-1} aria-label="Allow Edit to write?">
              card
            </section>
          </div>
        </AppFrame>
      )
    }
    render(<Shell />)
    const tab = await screen.findByRole('tab', { name: 'New tab' }, { timeout: 5000 })
    tab.focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    await vi.waitFor(() =>
      expect(document.activeElement, 'the toggle takes the focus, not the card').toBe(
        screen.getByRole('button', { name: 'Side panel' }),
      ),
    )
  })

  // Ruling R17: opening an overlay starts the keyboard on the tab in use,
  // not on whatever control happens to come first.
  it('starts the overlay focus on the selected tab', () => {
    setMediaQueryMatches(narrowQuery, true)
    render(
      <AppFrame
        sidebar={<p>sidebar</p>}
        right={
          <>
            <button type="button">Menu</button>
            <button type="button" role="tab" aria-selected="true">
              Files
            </button>
          </>
        }
        onRightDismiss={vi.fn()}
      >
        <p>conversation</p>
      </AppFrame>,
    )
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Files' }))
  })

  it('closes the overlay when the drawer opens over it', async () => {
    const user = userEvent.setup()
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    const panel = (show: boolean) => (
      <AppFrame sidebar={<p>sidebar</p>} right={show ? <p>panel</p> : undefined} onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>
    )
    const { rerender } = render(panel(true))
    await user.click(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(onRightDismiss).toHaveBeenCalledTimes(1)

    rerender(panel(false))
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeInTheDocument()
  })

  // StrictMode runs every effect twice; a handler that is not taken off
  // would answer one Escape twice.
  it('keeps one Escape handler under StrictMode', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    render(
      <StrictMode>
        <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} onRightDismiss={onRightDismiss}>
          <p>conversation</p>
        </AppFrame>
      </StrictMode>,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onRightDismiss).toHaveBeenCalledTimes(1)
  })

  it('keeps the resizer’s hover and focus ink above 3:1 in both themes', () => {
    const light = new Map([...vars(design, 'light'), ...vars(app, 'light')])
    const dark = new Map([...vars(design, 'dark'), ...vars(app, 'dark')])
    const hairline = rule(frameCss, '.rightResizer', 'background')
    const resting = rule(frameCss, '.rightResizer::before', 'background')
    const grip = rule(frameCss, '.rightResizer:hover', 'background')
    const outline = rule(frameCss, '.rightResizer:focus-visible', 'outline')
    expect(hairline, 'the pane hairline stays').toBe('var(--dsw-alias-border-l2)')
    expect(resting, 'the resting grip reads as a handle').toBe('var(--dsw-alias-label-tertiary)')
    expect(grip).toBe('var(--dsw-alias-label-tertiary)')
    const ring = /var\(--[\w-]+\)/.exec(outline ?? '')?.[0] ?? ''
    expect(ring).not.toBe('')
    for (const [theme, sheet] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const surface = rgbOf('var(--dsw-alias-bg-base)', sheet)
      expect(contrast(rgbOf(resting ?? '', sheet), surface), `${theme} grip`).toBeGreaterThanOrEqual(3)
      expect(contrast(rgbOf(grip ?? '', sheet), surface), `${theme} hover grip`).toBeGreaterThanOrEqual(3)
      expect(contrast(rgbOf(ring, sheet), surface), `${theme} focus ring`).toBeGreaterThanOrEqual(3)

      // Ruling R14: the overlay's Close control reads on the head row it
      // sits in.
      expect(rule(frameCss, '.rightClose', 'color')).toBe('var(--dsw-alias-label-secondary)')
      expect(rule(frameCss, '.rightHead', 'background')).toBe('var(--dsw-alias-bg-layer-1)')
      const head = rgbOf('var(--dsw-alias-bg-layer-1)', sheet)
      expect(
        contrast(rgbOf(rule(frameCss, '.rightClose', 'color') ?? '', sheet), head),
        `${theme} close ink`,
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('draws the sidebar foot open and as a rail', async () => {
    render(
      <AppFrame sidebar={<nav aria-label="Sessions" />} foot={<button type="button">Foot</button>} storage={memoryStorage()}>
        <p>content</p>
      </AppFrame>,
    )
    expect(screen.getByRole('button', { name: 'Foot' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Foot' }), 'the rail keeps the foot').toBeInTheDocument()
    expect(screen.getByTestId('sidebar-panel').querySelector('[data-rail="true"]')).not.toBeNull()
  })
})
